import { requireWorkspace } from '../middlewares/workspaceMiddleware.js';
import express from 'express';
import { getUsers, deleteUser, updateUserRole } from '../controllers/userController.js';
import { protect } from '../middlewares/authMiddleware.js';
import { requireAdmin } from '../middlewares/roleMiddleware.js';

const router = express.Router();
const accountScope = (req, res, next) => req.user.role === 'superAdmin' ? next() : requireWorkspace(req, res, next);

router.get('/', protect, getUsers);
router.put('/:id/role', protect, requireAdmin, accountScope, updateUserRole);
router.delete('/:id', protect, requireAdmin, accountScope, deleteUser);

export default router;
