import path from 'node:path';
import { uploadDir } from '../config/storage.js';
import mongoose from 'mongoose';
import { unlink } from 'node:fs/promises';
import Workspace from '../models/Workspace.js';
import User from '../models/User.js';
import Story from '../models/Story.js';
import Epic from '../models/Epic.js';
import Sprint from '../models/Sprint.js';
import Sitemap from '../models/Sitemap.js';
import Attendance from '../models/Attendance.js';
import Upload from '../models/Upload.js';
import { getIO } from '../socket.js';

export const workspaceRoom = id => `workspace:${id}`;

export const disconnectWorkspace = id => {
  const room = workspaceRoom(id);
  getIO()?.to(room).emit('workspace:changed');
  getIO()?.in(room).disconnectSockets(true);
};

const validateInput = async body => {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 80) throw new Error('El nombre debe tener entre 1 y 80 caracteres.');
  if (!Array.isArray(body.members) || body.members.some(id => !mongoose.isObjectIdOrHexString(id))) {
    throw new Error('Selecciona usuarios válidos.');
  }
  const members = [...new Set(body.members)];
  if (await User.countDocuments({ _id: { $in: members }, role: { $in: ['admin', 'developer'] } }) !== members.length) {
    throw new Error('Alguno de los usuarios ya no existe o cambió de rol.');
  }
  return { name, members };
};

export const getWorkspaces = async (req, res, next) => {
  try {
    const filter = req.user.role === 'superAdmin' ? {} : { members: req.user._id, deleting: false };
    res.set('Cache-Control', 'no-store').json(await Workspace.find(filter).sort({ createdAt: 1, _id: 1 }));
  } catch (error) { next(error); }
};

export const createWorkspace = async (req, res, next) => {
  let data;
  try { data = await validateInput(req.body); }
  catch (error) { return res.status(400).json({ message: error.message }); }
  try {
    res.status(201).json(await Workspace.create({ ...data, createdBy: req.user._id }));
  } catch (error) { next(error); }
};

export const updateWorkspace = async (req, res, next) => {
  let data;
  try { data = await validateInput(req.body); }
  catch (error) { return res.status(400).json({ message: error.message }); }
  try {
    const workspace = await Workspace.findOneAndUpdate({ _id: req.params.id, deleting: false }, data, { new: true, runValidators: true });
    if (!workspace) return res.status(404).json({ message: 'Área de trabajo no encontrada.' });
    disconnectWorkspace(workspace._id);
    res.json(workspace);
  } catch (error) { next(error); }
};

export const deleteWorkspace = async (req, res, next) => {
  try {
    // A failed cleanup can be retried; a deleting area immediately stops admitting requests.
    const workspace = await Workspace.findByIdAndUpdate(req.params.id, { deleting: true }, { new: true });
    if (!workspace) return res.status(404).json({ message: 'Área de trabajo no encontrada.' });
    disconnectWorkspace(workspace._id);
    const filter = { workspaceId: workspace._id };
    const uploads = await Upload.find(filter);
    for (const file of uploads) {
      await unlink(path.join(uploadDir, path.basename(file.filename))).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    for (const Model of [Story, Epic, Sprint, Sitemap, Attendance, Upload]) await Model.deleteMany(filter);
    await Workspace.deleteOne({ _id: workspace._id });
    res.json({ message: 'Área de trabajo eliminada.' });
  } catch (error) { next(error); }
};
