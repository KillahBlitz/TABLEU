import mongoose from 'mongoose';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';

const rateSchema = new mongoose.Schema({ _id: String, count: Number, expiresAt: { type: Date, expires: 0 } });
const RateBucket = mongoose.model('RateBucket', rateSchema);
export const clientIp = req => {
  const forwarded = req.get('cf-connecting-ip');
  return process.env.TRUST_CLOUDFLARE === 'true' && isIP(forwarded || '') ? forwarded : req.ip;
};
export const allowedOrigin = origin => {
  if (!origin) return false;
  if (process.env.APP_ORIGIN) return origin === new URL(process.env.APP_ORIGIN).origin;
  return process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
};
export const requireSameOrigin = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path === '/api/billing/webhook') return next();
  if (!allowedOrigin(req.get('Origin'))) return res.status(403).json({ message: 'Origen no permitido.' });
  next();
};
export const securityHeaders = (_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store' });
  next();
};
export const rateLimit = (name, limit, windowMs, identity = req => req.ip) => async (req, res, next) => {
  try {
    const period = Math.floor(Date.now() / windowMs);
    const hash = createHash('sha256').update(String(identity(req))).digest('hex');
    const key = `${name}:${period}:${hash}`;
    let bucket;
    try {
      bucket = await RateBucket.findOneAndUpdate({ _id: key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((period + 1) * windowMs) } }, { upsert: true, new: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      bucket = await RateBucket.findOneAndUpdate({ _id: key }, { $inc: { count: 1 } }, { new: true });
    }
    if (bucket.count > limit) {
      res.set('Retry-After', String(Math.ceil(((period + 1) * windowMs - Date.now()) / 1000)));
      return res.status(429).json({ message: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.' });
    }
    next();
  } catch (error) { next(error); }
};
