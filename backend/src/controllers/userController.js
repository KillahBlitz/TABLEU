import Workspace from '../models/Workspace.js';
import { requireWorkspace, workspaceUsers } from '../middlewares/workspaceMiddleware.js';
import { getIO } from '../socket.js';
import User from '../models/User.js';
import Story from '../models/Story.js';

export const getUsers = async (req, res) => {
  try {
    if (req.user.role !== 'superAdmin' || (req.get('X-Workspace-Id') && req.query.all !== 'true')) {
      await requireWorkspace(req, res, error => { if (error) throw error; });
      if (!req.workspace) return;
    }
    const users = await User.find(req.workspace ? workspaceUsers(req) : {}).select('-password').sort({ name: 1 });
    return res.json(users);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

export const deleteUser = async (req, res) => {
  try {
    const userToDelete = await User.findOne(req.workspace ? { ...workspaceUsers(req), _id: req.params.id } : { _id: req.params.id });

    if (!userToDelete) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (['superAdmin', 'admin'].includes(userToDelete.role)) {
      return res.status(400).json({ message: 'Cannot delete administrator accounts' });
    }

    await Story.updateMany({ assignedTo: userToDelete._id }, { assignedTo: null });
    await Workspace.updateMany({}, { $pull: { members: userToDelete._id } });
    await User.findByIdAndDelete(req.params.id);
    getIO()?.in(`user:${userToDelete._id}`).disconnectSockets(true);

    return res.json({ message: 'Developer account deleted successfully' });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

export const updateUserRole = async (req, res) => {
  try {
    const { jobRole, role, requiredHours } = req.body;
    const user = await User.findOne(req.workspace ? { ...workspaceUsers(req), _id: req.params.id } : { _id: req.params.id });

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (req.user.role !== 'superAdmin' && (user.role === 'superAdmin' || (role !== undefined && (user.role !== 'developer' || role === 'superAdmin')))) {
      return res.status(403).json({ message: 'Solo superAdmin puede administrar cuentas de administradores.' });
    }
    if (jobRole !== undefined) {
      user.jobRole = jobRole;
    }

    if (role !== undefined && user.email === 'jacobo.monroy@tableu.io' && role !== 'superAdmin') {
      return res.status(400).json({ message: 'La cuenta principal debe conservar el rol superAdmin.' });
    }
    if (role !== undefined) {
      user.role = role;
    }

    if (requiredHours !== undefined) {
      user.requiredHours = Math.max(0, Number(requiredHours) || 0);
    }

    await user.save();
    getIO()?.in(`user:${user._id}`).disconnectSockets(true);

    const updatedUser = await User.findById(user._id).select('-password');
    return res.json(updatedUser);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};
