import { requestAccessToken, verifySessionToken } from '../services/authSession.js';

export const protect = async (req, res, next) => {
  try {
    const { user, session } = await verifySessionToken(requestAccessToken(req));
    req.user = user;
    req.authSession = session;
    res.set('Cache-Control', 'no-store');
    next();
  } catch {
    res.status(401).json({ message: 'Inicia sesión para continuar.' });
  }
};
