import mongoose from 'mongoose';
import User from '../models/User.js';
import Workspace from '../models/Workspace.js';
import Role from '../models/Role.js';

export const migrateSaas = async () => {
  const migrations = mongoose.connection.collection('migrations');
  const key = 'saas-roles-v1';
  if ((await migrations.findOne({ _id: key }))?.completedAt) return;
  // Retain the snapshot across retries, before converting global admins to scoped members.
  const adminIds = await User.find({ role: 'admin' }).distinct('_id');
  await migrations.updateOne({ _id: key }, { $setOnInsert: { adminIds } }, { upsert: true });
  const snapshot = await migrations.findOne({ _id: key });
  for (const workspace of await Workspace.find({})) {
    const admins = snapshot.adminIds.filter(id => workspace.members.some(member => String(member) === String(id)));
    await Workspace.updateOne({ _id: workspace._id }, { $addToSet: { admins: { $each: admins } } });
  }
  await Workspace.updateMany({ status: { $exists: false } }, { $set: { status: 'active' } });
  await Workspace.updateMany({ accessType: { $exists: false } }, { $set: { accessType: 'free' } });
  await User.updateMany({ role: { $in: ['admin', 'developer'] } }, { $set: { role: 'member' } });
  await Role.collection.dropIndex('name_1').catch(error => { if (![26, 27].includes(error.code)) throw error; });
  await Role.createIndexes();
  await migrations.updateOne({ _id: key }, { $set: { completedAt: new Date() } });
};
