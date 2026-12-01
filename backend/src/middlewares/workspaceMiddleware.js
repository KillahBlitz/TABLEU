import mongoose from 'mongoose';
import Workspace from '../models/Workspace.js';
import User from '../models/User.js';
import Epic from '../models/Epic.js';
import Sprint from '../models/Sprint.js';

export const canAccessWorkspace = (user, workspace) => Boolean(user && workspace && !workspace.deleting &&
  (user.role === 'superAdmin' || workspace.members.some(id => String(id) === String(user._id))));

export const workspaceFilter = (req, filter = {}) => {
  if (!req.workspace?._id) throw new Error('Área de trabajo requerida');
  return { ...filter, workspaceId: req.workspace._id };
};

export const workspaceUsers = req => ({ $or: [{ role: 'superAdmin' }, { _id: { $in: req.workspace.members } }] });

export const requireWorkspace = async (req, res, next) => {
  try {
    const id = req.get('X-Workspace-Id');
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: 'Selecciona un área de trabajo.', code: 'WORKSPACE_REQUIRED' });
    }
    const workspace = await Workspace.findById(id);
    if (!canAccessWorkspace(req.user, workspace)) {
      return res.status(403).json({ message: 'No tienes acceso a esta área de trabajo.', code: 'WORKSPACE_ACCESS_DENIED' });
    }
    req.workspace = workspace;
    res.set('Cache-Control', 'no-store');
    next();
  } catch (error) { next(error); }
};

// Related documents must belong to the selected area, even when their IDs are known.
export const validateStoryReferences = async (req, res, next) => {
  try {
    for (const [field, Model] of [['epicId', Epic], ['sprintId', Sprint], ['assignedTo', User]]) {
      const raw = req.body[field];
      if (raw === undefined || raw === null || raw === '') continue;
      const id = typeof raw === 'object' ? raw._id : raw;
      if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: `${field} no válido.` });
      const filter = Model === User ? { ...workspaceUsers(req), _id: id } : workspaceFilter(req, { _id: id });
      if (!await Model.exists(filter)) return res.status(400).json({ message: `${field} no pertenece a esta área.` });
    }
    next();
  } catch (error) { next(error); }
};
