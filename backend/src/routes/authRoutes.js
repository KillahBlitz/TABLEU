import express from 'express';
import { register, registerOwner, login, getMe, refresh, logout, becomeOwner, forgotPassword, resetPassword } from '../controllers/authController.js';
import { protect } from '../middlewares/authMiddleware.js';
import { rateLimit, clientIp } from '../middlewares/requestSecurity.js';

const router = express.Router();
const accountKey = req => String(req.body?.email || '').trim().toLowerCase();
router.post('/register', rateLimit('register', 15, 3600000, clientIp), register);
router.post('/register-owner', rateLimit('register', 15, 3600000, clientIp), registerOwner);
router.post('/login', rateLimit('login-ip', 100, 900000, clientIp), rateLimit('login-account', 20, 900000, accountKey), login);
router.post('/refresh', rateLimit('refresh', 200, 900000, clientIp), refresh);
router.post('/logout', logout);
router.post('/become-owner', protect, becomeOwner);
router.post('/forgot-password', rateLimit('reset-ip', 20, 3600000, clientIp), rateLimit('reset-account', 5, 3600000, accountKey), forgotPassword);
router.post('/reset-password', rateLimit('reset-finish', 20, 3600000, clientIp), resetPassword);
router.get('/me', protect, getMe);
export default router;
