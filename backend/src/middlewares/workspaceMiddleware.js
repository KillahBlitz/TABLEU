import mongoose from 'mongoose';
import Workspace from '../models/Workspace.js';
import User from '../models/User.js';
import Epic from '../models/Epic.js';
import Sprint from '../models/Sprint.js';

const includesUser = (ids, user) => (ids || []).some(id => String(id) === String(user._id));
export const effectiveWorkspaceRole = (user, workspace) => {
  if (!user || !workspace || user.disabled) return null;
  if (user.role === 'superAdmin') return 'superAdmin';
  if (String(workspace.ownerId || '') === String(user._id)) return 'owner';
  if (!includesUser(workspace.members, user)) return null;
  return includesUser(workspace.admins, user) ? 'admin' : 'member';
};
export const workspaceAvailable = (workspace, now = Date.now()) => Boolean(workspace && !workspace.deleting &&
  (workspace.status || 'active') === 'active' && ((workspace.accessType || 'free') === 'free' ||
    new Date(workspace.paidUntil || 0).getTime() > now || new Date(workspace.trialUntil || 0).getTime() > now));
export const canAccessWorkspace = (user, workspace) => Boolean(user && workspace && !workspace.deleting &&
  effectiveWorkspaceRole(user, workspace) && (user.role === 'superAdmin' || workspaceAvailable(workspace)));
export const workspaceFilter = (req, filter = {}) => {
  if (!req.workspace?._id) throw new Error('Área de trabajo requerida');
  return { ...filter, workspaceId: req.workspace._id };
};
export const workspaceUsers = req => ({ $or: [
  { _id: { $in: [...(req.workspace.members || []), req.workspace.ownerId].filter(Boolean) } },
  { _id: req.workspace.createdBy, role: 'superAdmin' }
] });
export const workspaceUserView = (req, user) => {
  const result = typeof user.toJSON === 'function' ? user.toJSON() : { ...user };
  const settings = req.workspace?.memberSettings?.find(item => String(item.userId) === String(user._id));
  if (settings?.jobRole !== undefined) result.jobRole = settings.jobRole;
  if (settings?.requiredHours !== undefined) result.requiredHours = settings.requiredHours;
  result.effectiveRole = effectiveWorkspaceRole(user, req.workspace);
  return result;
};
export const setWorkspaceUserSettings = async (req, userId, patch) => {
  const id = new mongoose.Types.ObjectId(String(userId));
  await Workspace.updateOne({ _id: req.workspace._id }, [{ $set: { memberSettings: {
    $let: { vars: { entries: { $ifNull: ['$memberSettings', []] } }, in: {
      $cond: [
        { $in: [id, { $map: { input: '$$entries', as: 'entry', in: '$$entry.userId' } }] },
        { $map: { input: '$$entries', as: 'entry', in: { $cond: [{ $eq: ['$$entry.userId', id] }, { $mergeObjects: ['$$entry', { $literal: patch }] }, '$$entry'] } } },
        { $concatArrays: ['$$entries', { $literal: [{ userId: id, ...patch }] }] }
      ]
    } }
  } } }]);
};
export const requireWorkspace = async (req, res, next) => {
  try {
    const id = req.get('X-Workspace-Id');
    if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: 'Selecciona un espacio de trabajo.', code: 'WORKSPACE_REQUIRED' });
    const workspace = await Workspace.findById(id);
    if (!canAccessWorkspace(req.user, workspace)) {
      const member = effectiveWorkspaceRole(req.user, workspace);
      return res.status(403).json({ message: member ? 'El espacio no está disponible. Contacta a su Owner.' : 'No tienes acceso a este espacio.', code: member ? 'WORKSPACE_UNAVAILABLE' : 'WORKSPACE_ACCESS_DENIED' });
    }
    req.workspace = workspace;
    req.workspaceRole = effectiveWorkspaceRole(req.user, workspace);
    res.set('Cache-Control', 'no-store');
    next();
  } catch (error) { next(error); }
};
export const validateStoryReferences = async (req, res, next) => {
  try {
    for (const [field, Model] of [['epicId', Epic], ['sprintId', Sprint], ['assignedTo', User]]) {
      const raw = req.body[field];
      if (raw === undefined || raw === null || raw === '') continue;
      const id = typeof raw === 'object' ? raw._id : raw;
      if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: `${field} no válido.` });
      const filter = Model === User ? { ...workspaceUsers(req), _id: id } : workspaceFilter(req, { _id: id });
      if (!await Model.exists(filter)) return res.status(400).json({ message: `${field} no pertenece a este espacio.` });
    }
    next();
  } catch (error) { next(error); }
};
