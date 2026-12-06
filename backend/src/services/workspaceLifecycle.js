import path from 'node:path';
import { unlink } from 'node:fs/promises';
import { uploadDir } from '../config/storage.js';
import Workspace from '../models/Workspace.js';
import Story from '../models/Story.js';
import Epic from '../models/Epic.js';
import Sprint from '../models/Sprint.js';
import Sitemap from '../models/Sitemap.js';
import Attendance from '../models/Attendance.js';
import Upload from '../models/Upload.js';
import Invitation from '../models/Invitation.js';
import Role from '../models/Role.js';
import { getIO } from '../socket.js';

// Pending purchases belong in billing, including legacy workspaces created before payment.
export const workspaceVisible = workspace => Boolean(workspace && !workspace.deleting &&
  workspace.status !== 'pending' && (workspace.accessType === 'free' || workspace.paidUntil || workspace.trialUntil));

export async function purgeWorkspace(id) {
  const workspace = await Workspace.findByIdAndUpdate(id, { deleting: true }, { new: true });
  if (!workspace) return;
  getIO()?.to(`workspace:${id}`).emit('workspace:changed');
  getIO()?.in(`workspace:${id}`).disconnectSockets(true);
  const filter = { workspaceId: workspace._id };
  for (const file of await Upload.find(filter)) {
    await unlink(path.join(uploadDir, path.basename(file.filename))).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  for (const Model of [Story, Epic, Sprint, Sitemap, Attendance, Upload, Invitation, Role]) await Model.deleteMany(filter);
  await Workspace.deleteOne({ _id: workspace._id });
}
