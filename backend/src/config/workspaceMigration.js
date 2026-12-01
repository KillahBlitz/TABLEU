import { uploadDir } from './storage.js';
import mongoose from 'mongoose';
import { readdir } from 'node:fs/promises';
import Workspace from '../models/Workspace.js';
import User from '../models/User.js';
import Story from '../models/Story.js';
import Epic from '../models/Epic.js';
import Sprint from '../models/Sprint.js';
import Sitemap from '../models/Sitemap.js';
import Attendance from '../models/Attendance.js';
import Upload from '../models/Upload.js';

export const migrateWorkspaces = async () => {
  const migrations = mongoose.connection.collection('migrations');
  const key = 'workspaces-v1';
  const migration = await migrations.findOne({ _id: key });
  if (migration?.completedAt) return;
  const admin = await User.findOne({ email: 'jacobo.monroy@tableu.io' });
  // Persist the target ID first so an interrupted startup safely resumes the same migration.
  await migrations.updateOne({ _id: key }, { $setOnInsert: { workspaceId: new mongoose.Types.ObjectId() } }, { upsert: true });
  const { workspaceId } = await migrations.findOne({ _id: key });
  const members = await User.find({ role: { $ne: 'superAdmin' } }).distinct('_id');
  await Workspace.updateOne({ _id: workspaceId }, { $setOnInsert: { name: 'Principal', members, createdBy: admin._id, deleting: false } }, { upsert: true });
  for (const Model of [Story, Epic, Sprint, Sitemap, Attendance]) {
    await Model.updateMany({ workspaceId: null }, { $set: { workspaceId } });
  }
  // Preserve tasks and transfer their references to Jacobo before removing the two old bootstrap accounts.
  const former = await User.find({ email: { $in: ['christopher.figueroa@tableu.io', 'lizbeth.loza@tableu.io'] } }).distinct('_id');
  for (const [Model, fields] of [[Story, ['createdBy', 'assignedTo']], [Epic, ['createdBy']], [Sprint, ['createdBy']], [Sitemap, ['updatedBy']], [Attendance, ['markedBy']]]) {
    for (const field of fields) await Model.updateMany({ [field]: { $in: former } }, { $set: { [field]: admin._id } });
  }
  await Attendance.deleteMany({ userId: { $in: former } });
  await Workspace.updateMany({}, { $pull: { members: { $in: former } } });
  await User.deleteMany({ _id: { $in: former } });
  const files = await readdir(uploadDir, { withFileTypes: true });
  for (const file of files.filter(entry => entry.isFile() && !entry.name.startsWith('.'))) {
    await Upload.updateOne({ filename: file.name }, { $setOnInsert: { workspaceId } }, { upsert: true });
  }
  for (const [Model, index] of [[Sitemap, 'key_1'], [Attendance, 'userId_1_date_1']]) {
    await Model.collection.dropIndex(index).catch(error => {
      if (![26, 27].includes(error.code)) throw error;
    });
    await Model.createIndexes();
  }
  await migrations.updateOne({ _id: key }, { $set: { completedAt: new Date() } });
};
