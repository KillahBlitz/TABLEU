import { randomBytes } from 'node:crypto';
import Invitation from '../models/Invitation.js';
import { hashToken } from '../services/authSession.js';
import { effectiveWorkspaceRole, workspaceAvailable, canAccessWorkspace, workspaceUsers, workspaceUserView } from '../middlewares/workspaceMiddleware.js';
import mongoose from 'mongoose';
import Workspace from '../models/Workspace.js';
import User from '../models/User.js';
import { getIO } from '../socket.js';
import Subscription from '../models/Subscription.js';
import { billingService } from '../services/billingService.js';
import { BillingError } from '../services/billingPricing.js';
import { purgeWorkspace, workspaceVisible } from '../services/workspaceLifecycle.js';

export const workspaceRoom = id => `workspace:${id}`;

export const disconnectWorkspace = id => {
  const room = workspaceRoom(id);
  getIO()?.to(room).emit('workspace:changed');
  getIO()?.in(room).disconnectSockets(true);
};

const validateInput = async body => {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 80) throw new Error('El nombre debe tener entre 1 y 80 caracteres.');
  const ids = body.members ?? [];
  if (!Array.isArray(ids) || ids.length > 1000 || ids.some(id => !mongoose.isObjectIdOrHexString(id))) throw new Error('Selecciona usuarios válidos.');
  const members = [...new Set(ids)];
  if (await User.countDocuments({ _id: { $in: members } }) !== members.length) throw new Error('Alguno de los usuarios ya no existe.');
  return { name, members };
};
const summary = (user, workspace) => {
  const role = effectiveWorkspaceRole(user, workspace);
  const result = { _id: workspace._id, name: workspace.name, ownerId: workspace.ownerId, createdBy: workspace.createdBy,
    status: workspace.status, accessType: workspace.accessType, trialUntil: workspace.trialUntil, paidUntil: workspace.paidUntil,
    createdAt: workspace.createdAt, updatedAt: workspace.updatedAt, effectiveRole: role,
    available: canAccessWorkspace(user, workspace), accessReason: workspace.status !== 'active' ? workspace.status : 'subscription' };
  if (['superAdmin', 'owner'].includes(role)) Object.assign(result, { members: workspace.members, admins: workspace.admins });
  return result;
};
export const getWorkspaces = async (req, res, next) => {
  try {
    const filter = req.user.role === 'superAdmin' ? {} : { $or: [{ members: req.user._id }, { ownerId: req.user._id }], deleting: false };
    const spaces = await Workspace.find(filter).sort({ createdAt: 1, _id: 1 });
    res.set('Cache-Control', 'no-store').json(spaces.filter(workspaceVisible).map(space => summary(req.user, space)));
  } catch (error) { next(error); }
};
export const createWorkspace = async (req, res, next) => {
  let data;
  try { data = await validateInput(req.body); }
  catch (error) { return res.status(400).json({ message: error.message }); }
  try {
    const workspace = await Workspace.create({ ...data, createdBy: req.user._id, accessType: 'free', status: 'active' });
    res.status(201).json(summary(req.user, workspace));
  } catch (error) { next(error); }
};
export const requireWorkspaceManager = async (req, res, next) => {
  try {
    const workspace = await Workspace.findOne({ _id: req.params.id, deleting: false });
    const role = effectiveWorkspaceRole(req.user, workspace);
    if (!workspace || !['owner', 'superAdmin'].includes(role)) return res.status(403).json({ message: 'Solo el Owner de este espacio o superAdmin puede administrarlo.' });
    req.managedWorkspace = workspace;
    next();
  } catch (error) { next(error); }
};
export const updateWorkspace = async (req, res, next) => {
  try {
    const workspace = req.managedWorkspace;
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 80) return res.status(400).json({ message: 'El nombre debe tener entre 1 y 80 caracteres.' });
    const patch = { name };
    if (req.body.members !== undefined) {
      if (req.user.role !== 'superAdmin') return res.status(403).json({ message: 'Invita a los miembros mediante un código.' });
      patch.members = (await validateInput(req.body)).members;
      patch.admins = workspace.admins.filter(id => patch.members.includes(String(id)));
    }
    const updated = await Workspace.findByIdAndUpdate(workspace._id, { $set: patch }, { new: true, runValidators: true });
    disconnectWorkspace(workspace._id);
    res.json(summary(req.user, updated));
  } catch (error) { if (error.name === 'Error') return res.status(400).json({ message: error.message }); next(error); }
};

export const deleteWorkspace = async (req, res, next) => {
  try {
    const existing = await Workspace.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Espacio no encontrado.' });
    if (req.user.role !== 'superAdmin' && String(existing.ownerId) !== String(req.user._id)) return res.status(403).json({ message: 'Solo el propietario puede eliminar este espacio.' });
    // Stop new access and renewal attempts before cancelling all associated mandates.
    await Workspace.updateOne({ _id: existing._id }, { $set: { deleting: true } });
    disconnectWorkspace(existing._id);
    const subscriptions = await Subscription.find({ workspaceId: existing._id, removedAt: null }).sort({ createdAt: -1 });
    let pending = false;
    for (const subscription of subscriptions) {
      const result = await billingService().remove(subscription._id, 'workspace');
      if (!result.removedAt) pending = true;
    }
    if (!pending) await purgeWorkspace(existing._id);
    res.status(pending ? 202 : 200).json({ pending, message: pending
      ? 'El espacio se está eliminando. La cancelación de sus cobros seguirá comprobándose automáticamente.'
      : 'Espacio eliminado. Se conserva el historial de pagos.' });
  } catch (error) {
    if (error instanceof BillingError) return res.status(error.status).json({ message: error.message, code: error.code });
    next(error);
  }
};

export const listMembers = async (req, res, next) => {
  try {
    req.workspace = req.managedWorkspace;
    const users = await User.find(workspaceUsers(req)).select('-password');
    res.json({ users: users.map(user => workspaceUserView(req, user)) });
  } catch (error) { next(error); }
};
export const changeMember = async (req, res, next) => {
  try {
    const workspace = req.managedWorkspace;
    const userId = req.params.userId;
    if (!mongoose.isObjectIdOrHexString(userId) || !workspace.members.some(id => String(id) === userId)) return res.status(404).json({ message: 'Miembro no encontrado.' });
    if (String(workspace.ownerId) === userId) return res.status(400).json({ message: 'El Owner conserva la administración de su espacio.' });
    const target = await User.findById(userId);
    if (target?.role === 'superAdmin') return res.status(400).json({ message: 'superAdmin conserva sus permisos de plataforma.' });
    if (req.method === 'DELETE') {
      await Workspace.updateOne({ _id: workspace._id }, { $pull: { members: userId, admins: userId, memberSettings: { userId } } });
    } else {
      if (!['member', 'admin'].includes(req.body.role)) return res.status(400).json({ message: 'Elige Miembro o Admin.' });
      await Workspace.updateOne({ _id: workspace._id, members: userId }, req.body.role === 'admin' ? { $addToSet: { admins: userId } } : { $pull: { admins: userId } });
    }
    disconnectWorkspace(workspace._id);
    res.json({ message: 'Permisos del espacio actualizados.' });
  } catch (error) { next(error); }
};
export const listInvitations = async (req, res, next) => {
  try { res.json({ invitations: await Invitation.find({ workspaceId: req.managedWorkspace._id }).sort({ createdAt: -1 }).limit(100) }); }
  catch (error) { next(error); }
};
export const createInvitation = async (req, res, next) => {
  try {
    if (!workspaceAvailable(req.managedWorkspace)) return res.status(409).json({ message: 'Activa el espacio antes de invitar personas.' });
    const days = req.body.expiresInDays ?? 7, maxUses = req.body.maxUses ?? 1;
    if (!Number.isInteger(days) || days < 1 || days > 30 || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000) return res.status(400).json({ message: 'Usa 1–30 días de vigencia y 1–1000 usos.' });
    const code = randomBytes(6).toString('hex').toUpperCase();
    const invitation = await Invitation.create({ workspaceId: req.managedWorkspace._id, createdBy: req.user._id, codeHash: hashToken(code), maxUses, expiresAt: new Date(Date.now() + days * 86400000) });
    const result = invitation.toObject(); delete result.codeHash;
    res.status(201).json({ invitation: result, code });
  } catch (error) { next(error); }
};
export const revokeInvitation = async (req, res, next) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.invitationId)) return res.status(400).json({ message: 'Invitación no válida.' });
    const result = await Invitation.updateOne({ _id: req.params.invitationId, workspaceId: req.managedWorkspace._id }, { $set: { active: false } });
    if (!result.matchedCount) return res.status(404).json({ message: 'Invitación no encontrada.' });
    res.json({ message: 'Invitación revocada.' });
  } catch (error) { next(error); }
};
export const joinWorkspace = async (req, res, next) => {
  let invitation;
  try {
    const code = typeof req.body.invitationCode === 'string' ? req.body.invitationCode.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{12}$/.test(code)) return res.status(400).json({ message: 'Invitación no válida.' });
    const candidate = await Invitation.findOne({ codeHash: hashToken(code), active: true, expiresAt: { $gt: new Date() } });
    const workspace = candidate && await Workspace.findById(candidate.workspaceId);
    if (!workspaceAvailable(workspace)) return res.status(400).json({ message: 'Invitación no disponible.' });
    if (effectiveWorkspaceRole(req.user, workspace)) return res.json(summary(req.user, workspace));
    invitation = await Invitation.findOneAndUpdate({ _id: candidate._id, active: true, expiresAt: { $gt: new Date() }, $expr: { $lt: ['$uses', '$maxUses'] } }, { $inc: { uses: 1 } }, { new: true });
    if (!invitation) return res.status(400).json({ message: 'Invitación sin usos disponibles.' });
    const result = await Workspace.updateOne({ _id: workspace._id, status: 'active', deleting: false, members: { $ne: req.user._id } }, { $addToSet: { members: req.user._id } });
    if (!result.modifiedCount) {
      await Invitation.updateOne({ _id: invitation._id }, { $inc: { uses: -1 } });
      invitation = null;
    }
    const updated = await Workspace.findById(workspace._id);
    if (!effectiveWorkspaceRole(req.user, updated)) throw new Error('El espacio ya no está disponible.');
    res.json(summary(req.user, updated));
  } catch (error) {
    if (invitation) await Invitation.updateOne({ _id: invitation._id }, { $inc: { uses: -1 } });
    next(error);
  }
};
