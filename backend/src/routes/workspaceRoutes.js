import express from 'express';
import mongoose from 'mongoose';
import { protect } from '../middlewares/authMiddleware.js';
import { requireSuperAdmin } from '../middlewares/roleMiddleware.js';
import { getWorkspaces, createWorkspace, updateWorkspace, deleteWorkspace } from '../controllers/workspaceController.js';

const router = express.Router();
router.use(protect);
router.param('id', (req, res, next, id) => mongoose.isObjectIdOrHexString(id)
  ? next() : res.status(400).json({ message: 'Área de trabajo no válida.' }));
router.get('/', getWorkspaces);
router.post('/', requireSuperAdmin, createWorkspace);
router.put('/:id', requireSuperAdmin, updateWorkspace);
router.delete('/:id', requireSuperAdmin, deleteWorkspace);
export default router;
