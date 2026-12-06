import { requireWorkspace } from '../middlewares/workspaceMiddleware.js';
import express from 'express';
import mongoose from 'mongoose';
import { getUsers, deleteUser, updateUserRole } from '../controllers/userController.js';
import { protect } from '../middlewares/authMiddleware.js';
import { requireAdmin, requireSuperAdmin } from '../middlewares/roleMiddleware.js';
const router = express.Router();
const accountAdmin = (req, res, next) => req.user.role === 'superAdmin' && !req.get('X-Workspace-Id')
  ? requireSuperAdmin(req, res, next)
  : requireWorkspace(req, res, error => error ? next(error) : requireAdmin(req, res, next));
router.param('id', (req, res, next, id) => mongoose.isObjectIdOrHexString(id) ? next() : res.status(400).json({ message: 'Usuario no válido.' }));
router.get('/', protect, getUsers);
router.put('/:id/role', protect, accountAdmin, updateUserRole);
router.delete('/:id', protect, requireSuperAdmin, deleteUser);
export default router;
