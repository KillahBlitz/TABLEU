import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import AuthSession from '../models/AuthSession.js';
import User from '../models/User.js';
import PasswordReset from '../models/PasswordReset.js';
import Invitation from '../models/Invitation.js';
export const ensureAuthIndexes = () => Promise.all([User.init(), AuthSession.init(), PasswordReset.init(), Invitation.init()]);

const ACCESS_SECONDS = 15 * 60;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
export const hashToken = value => createHash('sha256').update(value).digest('hex');
export const readCookie = (header, name) => {
  const parts = String(header || '').split(';').map(part => part.trim());
  const value = parts.find(part => part.startsWith(name + '='));
  if (!value) return '';
  try { return decodeURIComponent(value.slice(name.length + 1)); } catch { return ''; }
};
export const jwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || secret === 'tableu_super_secret_jwt_key_2026') throw new Error('JWT_SECRET no configurado');
  return secret;
};
const cookieOptions = path => ({ httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path });
export const clearSessionCookies = res => {
  res.clearCookie('tableu_access', cookieOptions('/'));
  res.clearCookie('tableu_refresh', cookieOptions('/api/auth'));
};
export const setSessionCookies = (res, user, session, refreshToken) => {
  const access = jwt.sign({ sid: String(session._id), ver: user.tokenVersion || 0, type: 'access' }, jwtSecret(), {
    algorithm: 'HS256', expiresIn: ACCESS_SECONDS, subject: String(user._id), issuer: 'tableu', audience: 'tableu-web', jwtid: randomBytes(16).toString('hex')
  });
  res.cookie('tableu_access', access, { ...cookieOptions('/'), maxAge: ACCESS_SECONDS * 1000 });
  res.cookie('tableu_refresh', refreshToken, { ...cookieOptions('/api/auth'), maxAge: Math.max(0, session.expiresAt.getTime() - Date.now()) });
  res.set('Cache-Control', 'no-store');
};
export const startSession = async (res, user) => {
  const id = new mongoose.Types.ObjectId();
  const token = `${id}.${randomBytes(32).toString('hex')}`;
  const session = await AuthSession.create({ _id: id, userId: user._id, tokenVersion: user.tokenVersion || 0,
    refreshHash: hashToken(token), expiresAt: new Date(Date.now() + SESSION_MS) });
  setSessionCookies(res, user, session, token);
};
export const verifySessionToken = async token => {
  const claims = jwt.verify(token, jwtSecret(), { algorithms: ['HS256'], issuer: 'tableu', audience: 'tableu-web' });
  if (claims.type !== 'access' || !mongoose.isObjectIdOrHexString(claims.sub) || !mongoose.isObjectIdOrHexString(claims.sid)) throw new Error('Sesión no válida');
  const session = await AuthSession.findOne({ _id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { $gt: new Date() } });
  const user = session && await User.findById(claims.sub).select('-password +tokenVersion');
  if (!user || user.disabled || (user.tokenVersion || 0) !== claims.ver || session.tokenVersion !== claims.ver) throw new Error('Sesión revocada');
  return { user, session, claims };
};
export const requestAccessToken = req => readCookie(req.headers.cookie, 'tableu_access');
export const rotateSession = async (res, token) => {
  if (!/^[a-f0-9]{24}\.[a-f0-9]{64}$/.test(token || '')) throw new Error('Sesión no válida');
  const id = token.split('.')[0];
  const oldHash = hashToken(token);
  const nextToken = `${id}.${randomBytes(32).toString('hex')}`;
  const session = await AuthSession.findOneAndUpdate({ _id: id, refreshHash: oldHash, revokedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { refreshHash: hashToken(nextToken), previousRefreshHash: oldHash, rotatedAt: new Date() } }, { new: true });
  if (!session) {
    // A simultaneous refresh in another browser tab is not evidence of theft.
    const previous = await AuthSession.findById(id);
    if (previous?.previousRefreshHash === oldHash && Date.now() - previous.rotatedAt?.getTime() >= 5000) {
      await AuthSession.updateOne({ _id: id }, { $set: { revokedAt: new Date() } });
    }
    throw new Error('Sesión no válida');
  }
  const user = await User.findById(session.userId).select('-password +tokenVersion');
  if (!user || user.disabled || (user.tokenVersion || 0) !== session.tokenVersion) throw new Error('Sesión revocada');
  setSessionCookies(res, user, session, nextToken);
  return user;
};
