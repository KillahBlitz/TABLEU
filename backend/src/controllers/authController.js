import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import Workspace from '../models/Workspace.js';
import Invitation from '../models/Invitation.js';
import PasswordReset from '../models/PasswordReset.js';
import AuthSession from '../models/AuthSession.js';
import { workspaceAvailable } from '../middlewares/workspaceMiddleware.js';
import { startSession, hashToken, readCookie, rotateSession, clearSessionCookies, verifySessionToken } from '../services/authSession.js';
import { mailConfigured, sendPasswordReset } from '../services/mail.js';
import { getIO } from '../socket.js';

export const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
export const validPassword = value => typeof value === 'string' && value.length >= 12 && Buffer.byteLength(value, 'utf8') <= 72;
const validEmail = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validName = value => typeof value === 'string' && value.trim().length >= 2 && value.trim().length <= 80;
const passwordMessage = 'Usa una contraseña de al menos 12 caracteres y máximo 72 bytes.';
const dummyHash = '$2b$10$4TeuT4RLbC/KHQGvgNYB5.NV6wxLg6mR1sv1IW2r5AkF1FKr2aP6m';
const identity = user => ({ _id: user._id, name: user.name, email: user.email, role: user.role, avatarColor: user.avatarColor });

const createAccount = owner => async (req, res, next) => {
  let user, invitation, attached = false;
  try {
    const email = normalizeEmail(req.body.email);
    if (!validEmail(email) || !validName(req.body.name)) return res.status(400).json({ message: 'Escribe un nombre y correo válidos.' });
    if (!validPassword(req.body.password)) return res.status(400).json({ message: passwordMessage });
    if (await User.exists({ email })) return res.status(409).json({ message: 'Ya existe una cuenta con ese correo. Inicia sesión.' });
    if (!owner) {
      const code = typeof req.body.invitationCode === 'string' ? req.body.invitationCode.trim().toUpperCase() : '';
      if (!/^[A-Z0-9]{12}$/.test(code)) return res.status(400).json({ message: 'Necesitas un código de invitación válido.' });
      invitation = await Invitation.findOneAndUpdate({ codeHash: hashToken(code), active: true, expiresAt: { $gt: new Date() },
        $expr: { $lt: ['$uses', '$maxUses'] } }, { $inc: { uses: 1 } }, { new: true });
      if (!invitation) return res.status(400).json({ message: 'La invitación venció, fue revocada o ya no tiene usos.' });
      const workspace = await Workspace.findById(invitation.workspaceId);
      if (!workspaceAvailable(workspace)) throw Object.assign(new Error('El espacio de esta invitación no está disponible.'), { status: 400 });
    }
    user = await User.create({ name: req.body.name.trim(), email, password: req.body.password, role: owner ? 'owner' : 'member' });
    if (invitation) {
      const result = await Workspace.updateOne({ _id: invitation.workspaceId, deleting: false, status: 'active' }, { $addToSet: { members: user._id } });
      if (!result.matchedCount) throw Object.assign(new Error('El espacio ya no está disponible.'), { status: 400 });
      attached = true;
    }
    await startSession(res, user);
    return res.status(201).json({ user: identity(user) });
  } catch (error) {
    if (user) {
      if (attached) await Workspace.updateOne({ _id: invitation.workspaceId }, { $pull: { members: user._id } });
      await User.deleteOne({ _id: user._id });
    }
    if (invitation) await Invitation.updateOne({ _id: invitation._id, uses: { $gt: 0 } }, { $inc: { uses: -1 } });
    if (error.code === 11000) return res.status(409).json({ message: 'Ya existe una cuenta con ese correo.' });
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};
export const register = createAccount(false);
export const registerOwner = createAccount(true);

export const login = async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!validEmail(email) || typeof req.body.password !== 'string' || Buffer.byteLength(req.body.password) > 72) return res.status(401).json({ message: 'Correo o contraseña incorrectos.' });
    const user = await User.findOne({ email }).select('+tokenVersion');
    const matches = await bcrypt.compare(req.body.password, user?.password || dummyHash);
    if (!matches || !user || user.disabled) return res.status(401).json({ message: 'Correo o contraseña incorrectos.' });
    await startSession(res, user);
    return res.json({ user: identity(user) });
  } catch (error) { next(error); }
};
export const getMe = (req, res) => res.json({ user: identity(req.user) });
export const refresh = async (req, res) => {
  try {
    const user = await rotateSession(res, readCookie(req.headers.cookie, 'tableu_refresh'));
    res.json({ user: identity(user) });
  } catch {
    // Leave the shared cookies intact: another tab may have just rotated them.
    res.status(401).json({ message: 'Tu sesión venció. Inicia sesión nuevamente.' });
  }
};
export const logout = async (req, res, next) => {
  try {
    const token = readCookie(req.headers.cookie, 'tableu_refresh');
    let sessionId;
    try { sessionId = (await verifySessionToken(readCookie(req.headers.cookie, 'tableu_access'))).session._id; } catch {}
    if (!sessionId && /^[a-f0-9]{24}\.[a-f0-9]{64}$/.test(token)) {
      const digest = hashToken(token);
      const session = await AuthSession.findOne({ _id: token.split('.')[0], $or: [{ refreshHash: digest }, { previousRefreshHash: digest }] });
      sessionId = session?._id;
    }
    if (sessionId) {
      await AuthSession.updateOne({ _id: sessionId }, { $set: { revokedAt: new Date() } });
      getIO()?.in(`session:${sessionId}`).disconnectSockets(true);
    }
    clearSessionCookies(res);
    res.json({ message: 'Sesión cerrada.' });
  } catch (error) { next(error); }
};
export const becomeOwner = async (req, res, next) => {
  try {
    if (req.user.role !== 'superAdmin') {
      await User.updateOne({ _id: req.user._id }, { $set: { role: 'owner' } });
      req.user.role = 'owner';
    }
    res.json({ user: identity(req.user) });
  } catch (error) { next(error); }
};
export const forgotPassword = async (req, res, next) => {
  const response = { message: 'Si existe una cuenta con ese correo, recibirás instrucciones para restablecer tu contraseña.' };
  try {
    const email = normalizeEmail(req.body.email);
    if (!validEmail(email) || !mailConfigured()) return res.json(response);
    const user = await User.findOne({ email, disabled: { $ne: true } });
    if (user) {
      const token = randomBytes(32).toString('hex');
      const tokenHash = hashToken(token);
      await PasswordReset.findOneAndUpdate({ userId: user._id }, { $set: { tokenHash, expiresAt: new Date(Date.now() + 20 * 60000) } }, { upsert: true });
      void sendPasswordReset(email, token).catch(async () => {
        await PasswordReset.deleteOne({ userId: user._id, tokenHash }).catch(() => {});
        console.error('No se pudo enviar recuperación de contraseña: revisa la configuración SMTP.');
      });
    }
    res.json(response);
  } catch (error) { next(error); }
};
export const resetPassword = async (req, res, next) => {
  try {
    if (!validPassword(req.body.password)) return res.status(400).json({ message: passwordMessage });
    const token = typeof req.body.token === 'string' ? req.body.token : '';
    if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ message: 'El enlace no es válido o venció.' });
    const reset = await PasswordReset.findOneAndDelete({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } });
    if (!reset) return res.status(400).json({ message: 'El enlace no es válido o venció.' });
    const password = await bcrypt.hash(req.body.password, 12);
    await User.updateOne({ _id: reset.userId }, { $set: { password }, $inc: { tokenVersion: 1 } });
    await AuthSession.updateMany({ userId: reset.userId }, { $set: { revokedAt: new Date() } });
    getIO()?.in(`user:${reset.userId}`).disconnectSockets(true);
    clearSessionCookies(res);
    res.json({ message: 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.' });
  } catch (error) { next(error); }
};
