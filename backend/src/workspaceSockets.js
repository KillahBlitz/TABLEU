import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from './models/User.js';
import Workspace from './models/Workspace.js';
import Sitemap from './models/Sitemap.js';
import { canAccessWorkspace } from './middlewares/workspaceMiddleware.js';
import { workspaceRoom } from './controllers/workspaceController.js';

export const configureWorkspaceSockets = io => {
  io.use(async (socket, next) => {
    try {
      const { token, workspaceId } = socket.handshake.auth || {};
      if (!mongoose.isObjectIdOrHexString(workspaceId)) throw new Error('Área de trabajo requerida');
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'tableu_super_secret_jwt_key_2026');
      const user = await User.findById(decoded.id);
      const workspace = await Workspace.findById(workspaceId);
      if (!canAccessWorkspace(user, workspace)) throw new Error('Sin acceso');
      socket.user = user;
      socket.workspace = workspace;
      next();
    } catch (_) { next(new Error('No tienes acceso a esta área de trabajo.')); }
  });

  io.on('connection', (socket) => {
    const room = workspaceRoom(socket.workspace._id);
    socket.join(room);
    socket.join(`user:${socket.user._id}`);
    const filter = { workspaceId: socket.workspace._id, key: 'main' };

    socket.use(async ([event, data], next) => {
      try {
        const decoded = jwt.verify(socket.handshake.auth.token, process.env.JWT_SECRET || 'tableu_super_secret_jwt_key_2026');
        const user = await User.findById(decoded.id);
        const workspace = await Workspace.findById(socket.workspace._id);
        if (!canAccessWorkspace(user, workspace)) {
          socket.emit('workspace:changed');
          socket.disconnect(true);
          return;
        }
        if (event !== 'sitemap:clear' && (!data || typeof data !== 'object')) return;
        socket.user = user;
        if (event !== 'sitemap:cursor' && !['superAdmin', 'admin'].includes(user.role)) {
          socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
          return;
        }
        next();
      } catch (_) { socket.disconnect(true); }
    });

    const isAdmin = () => ['superAdmin', 'admin'].includes(socket.user?.role);

    socket.on('sitemap:cursor', (data) => {
      socket.to(room).emit('sitemap:cursor', { ...data, socketId: socket.id });
    });

    socket.on('sitemap:node:upsert', async (node) => {
      if (!isAdmin()) {
        socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
        return;
      }
      try {
        const updated = await Sitemap.findOneAndUpdate(
          { ...filter, 'nodes.id': node.id },
          { $set: { 'nodes.$': node } },
          { new: true }
        );
        if (!updated) {
          await Sitemap.findOneAndUpdate(filter, { $push: { nodes: node } }, { upsert: true });
        }
        socket.to(room).emit('sitemap:node:upsert', node);
      } catch (err) { console.error('node:upsert', err.message); }
    });

    socket.on('sitemap:node:delete', async ({ id }) => {
      if (!isAdmin()) {
        socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
        return;
      }
      try {
        await Sitemap.findOneAndUpdate(
          filter,
          { $pull: { nodes: { id }, edges: { $or: [{ fromNodeId: id }, { toNodeId: id }] } } },
          { upsert: true }
        );
        socket.to(room).emit('sitemap:node:delete', { id });
      } catch (err) { console.error('node:delete', err.message); }
    });

    socket.on('sitemap:edge:upsert', async (edge) => {
      if (!isAdmin()) {
        socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
        return;
      }
      try {
        const updated = await Sitemap.findOneAndUpdate(
          { ...filter, 'edges.id': edge.id },
          { $set: { 'edges.$': edge } },
          { new: true }
        );
        if (!updated) {
          await Sitemap.findOneAndUpdate(filter, { $push: { edges: edge } }, { upsert: true });
        }
        socket.to(room).emit('sitemap:edge:upsert', edge);
      } catch (err) { console.error('edge:upsert', err.message); }
    });

    socket.on('sitemap:edge:delete', async ({ id }) => {
      if (!isAdmin()) {
        socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
        return;
      }
      try {
        await Sitemap.findOneAndUpdate(filter, { $pull: { edges: { id } } }, { upsert: true });
        socket.to(room).emit('sitemap:edge:delete', { id });
      } catch (err) { console.error('edge:delete', err.message); }
    });

    socket.on('sitemap:library:upsert', async (item) => {
      if (!isAdmin()) {
        socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
        return;
      }
      try {
        const updated = await Sitemap.findOneAndUpdate(
          { ...filter, 'library.id': item.id },
          { $set: { 'library.$': item } },
          { new: true }
        );
        if (!updated) {
          await Sitemap.findOneAndUpdate(filter, { $push: { library: item } }, { upsert: true });
        }
        socket.to(room).emit('sitemap:library:upsert', item);
      } catch (err) { console.error('library:upsert', err.message); }
    });

    socket.on('sitemap:library:delete', async ({ id }) => {
      if (!isAdmin()) {
        socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
        return;
      }
      try {
        await Sitemap.findOneAndUpdate(filter, { $pull: { library: { id } } }, { upsert: true });
        socket.to(room).emit('sitemap:library:delete', { id });
      } catch (err) { console.error('library:delete', err.message); }
    });

    socket.on('sitemap:clear', async () => {
      if (!isAdmin()) {
        socket.emit('sitemap:error', { code: 'UNAUTHORIZED', message: 'Admin role required' });
        return;
      }
      try {
        await Sitemap.findOneAndUpdate(
          filter,
          { $set: { nodes: [], edges: [] } },
          { upsert: true }
        );
        socket.to(room).emit('sitemap:updated', { nodes: [], edges: [] });
      } catch (err) { console.error('sitemap:clear', err.message); }
    });

    socket.on('sitemap:viewport', async (viewport) => {
      try {
        await Sitemap.findOneAndUpdate(filter, { $set: { viewport } }, { upsert: true });
      } catch (_) {}
    });

    socket.on('disconnect', () => {
      io.to(room).emit('sitemap:cursor:leave', { socketId: socket.id });
    });
  });

};
