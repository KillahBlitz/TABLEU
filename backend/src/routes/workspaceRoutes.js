import express from 'express';
import mongoose from 'mongoose';
import { protect } from '../middlewares/authMiddleware.js';
import { requireSuperAdmin } from '../middlewares/roleMiddleware.js';
import { rateLimit, clientIp } from '../middlewares/requestSecurity.js';
import { getWorkspaces, createWorkspace, updateWorkspace, deleteWorkspace, requireWorkspaceManager,
  listMembers, changeMember, listInvitations, createInvitation, revokeInvitation, joinWorkspace } from '../controllers/workspaceController.js';

const router = express.Router();
router.use(protect);
router.param('id', (req, res, next, id) => mongoose.isObjectIdOrHexString(id)
  ? next() : res.status(400).json({ message: 'Espacio no válido.' }));
router.get('/', getWorkspaces);
router.post('/', requireSuperAdmin, createWorkspace);
router.post('/join', rateLimit('join', 30, 3600000, clientIp), joinWorkspace);
router.put('/:id', requireWorkspaceManager, updateWorkspace);
router.patch('/:id', requireWorkspaceManager, updateWorkspace);
router.delete('/:id', requireSuperAdmin, deleteWorkspace);
router.get('/:id/members', requireWorkspaceManager, listMembers);
router.patch('/:id/members/:userId', requireWorkspaceManager, changeMember);
router.delete('/:id/members/:userId', requireWorkspaceManager, changeMember);
router.get('/:id/invitations', requireWorkspaceManager, listInvitations);
router.post('/:id/invitations', requireWorkspaceManager, createInvitation);
router.delete('/:id/invitations/:invitationId', requireWorkspaceManager, revokeInvitation);
export default router;
