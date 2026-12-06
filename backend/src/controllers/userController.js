import Workspace from '../models/Workspace.js';
import { requireWorkspace, workspaceUsers, workspaceUserView, setWorkspaceUserSettings } from '../middlewares/workspaceMiddleware.js';
import { getIO } from '../socket.js';
import User from '../models/User.js';
import Story from '../models/Story.js';
import AuthSession from '../models/AuthSession.js';

export const getUsers = async (req, res, next) => {
  try {
    if (req.user.role !== 'superAdmin' || (req.get('X-Workspace-Id') && req.query.all !== 'true')) {
      await requireWorkspace(req, res, error => { if (error) throw error; });
      if (!req.workspace) return;
    }
    const users = await User.find(req.workspace ? workspaceUsers(req) : {}).select('-password').sort({ name: 1 });
    return res.json(req.workspace ? users.map(user => workspaceUserView(req, user)) : users);
  } catch (error) { next(error); }
};
export const deleteUser = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado.' });
    if (user.role === 'superAdmin' || await Workspace.exists({ ownerId: user._id })) return res.status(409).json({ message: 'No se puede eliminar una cuenta de plataforma o que posee espacios.' });
    await AuthSession.updateMany({ userId: user._id }, { $set: { revokedAt: new Date() } });
    await Story.updateMany({ assignedTo: user._id }, { assignedTo: null });
    await Workspace.updateMany({}, { $pull: { members: user._id, admins: user._id, memberSettings: { userId: user._id } } });
    await User.deleteOne({ _id: user._id });
    getIO()?.in(`user:${user._id}`).disconnectSockets(true);
    res.json({ message: 'Cuenta eliminada.' });
  } catch (error) { next(error); }
};
export const updateUserRole = async (req, res, next) => {
  try {
    const { jobRole, role, requiredHours } = req.body;
    const user = await User.findOne(req.workspace ? { ...workspaceUsers(req), _id: req.params.id } : { _id: req.params.id });
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado.' });
    const settings = {};
    if (jobRole !== undefined) {
      if (typeof jobRole !== 'string' || !/^[A-Za-z0-9_-]{1,60}$/.test(jobRole)) return res.status(400).json({ message: 'Función de trabajo no válida.' });
      settings.jobRole = jobRole;
    }
    if (requiredHours !== undefined) {
      if (typeof requiredHours !== 'number' || !Number.isFinite(requiredHours) || requiredHours < 0 || requiredHours > 168) return res.status(400).json({ message: 'Las horas deben estar entre 0 y 168.' });
      settings.requiredHours = requiredHours;
    }
    if (role !== undefined) {
      if (req.user.role !== 'superAdmin') return res.status(403).json({ message: 'Los roles de plataforma solo los administra superAdmin; el Owner asigna admins desde su espacio.' });
      if (!['superAdmin', 'owner', 'member'].includes(role)) return res.status(400).json({ message: 'Rol de plataforma no válido.' });
      if (user.email === 'jacobo.monroy@tableu.io' && role !== 'superAdmin') return res.status(400).json({ message: 'La cuenta principal debe conservar el rol superAdmin.' });
      if (role === 'member' && await Workspace.exists({ ownerId: user._id })) return res.status(409).json({ message: 'La cuenta conserva espacios de su propiedad.' });
      if (user.role !== role) {
        await User.updateOne({ _id: user._id }, { $set: { role }, $inc: { tokenVersion: 1 } });
        await AuthSession.updateMany({ userId: user._id }, { $set: { revokedAt: new Date() } });
        user.role = role;
      }
    }
    if (Object.keys(settings).length) {
      if (req.workspace) await setWorkspaceUserSettings(req, user._id, settings);
      else if (req.user.role === 'superAdmin') await User.updateOne({ _id: user._id }, { $set: settings });
    }
    getIO()?.in(`user:${user._id}`).disconnectSockets(true);
    res.json({ ...user.toJSON(), ...settings });
  } catch (error) { next(error); }
};
