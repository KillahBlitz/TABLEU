import { uploadDir } from './config/storage.js';
import { configureWorkspaceSockets } from './workspaceSockets.js';
import { migrateWorkspaces } from './config/workspaceMigration.js';
import { protect } from './middlewares/authMiddleware.js';
import { requireWorkspace } from './middlewares/workspaceMiddleware.js';
import { getUploadFile } from './controllers/uploadController.js';
import workspaceRoutes from './routes/workspaceRoutes.js';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { connectDB } from './config/db.js';
import { seedInitialAdmins, seedInitialRoles } from './config/seeder.js';
import { setIO } from './socket.js';
import mongoose from 'mongoose';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import roleRoutes from './routes/roleRoutes.js';
import epicRoutes from './routes/epicRoutes.js';
import sprintRoutes from './routes/sprintRoutes.js';
import storyRoutes from './routes/storyRoutes.js';
import kpiRoutes from './routes/kpiRoutes.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import sitemapRoutes from './routes/sitemapRoutes.js';

dotenv.config();

const app = express();
const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 5e6
});

setIO(io);

configureWorkspaceSockets(io);

app.use(cors());
app.use(express.json());

app.get('/uploads/:filename', protect, requireWorkspace, getUploadFile);
app.get('/api/uploads/:filename', protect, requireWorkspace, getUploadFile);
app.use('/api/workspaces', workspaceRoutes);

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/roles', roleRoutes);
app.use('/api/epics', protect, requireWorkspace, epicRoutes);
app.use('/api/sprints', protect, requireWorkspace, sprintRoutes);
app.use('/api/stories', protect, requireWorkspace, storyRoutes);
app.use('/api/kpis', protect, requireWorkspace, kpiRoutes);
app.use('/api/attendance', protect, requireWorkspace, attendanceRoutes);
app.use('/api/sitemap', protect, requireWorkspace, sitemapRoutes);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'TABLEU API', timestamp: new Date() });
});

app.get('/api/health/live', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ status: 'ok' });
});

app.get('/api/health/ready', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ status: 'unavailable', reason: 'mongodb_disconnected' });
    }
    await mongoose.connection.db.collection('users').findOne({}, {
      projection: { _id: 1 }, timeoutMS: 3000
    });
    await access(uploadDir, constants.W_OK);
    return res.json({ status: 'ok' });
  } catch (error) {
    const reason = error.code === 18 ? 'mongodb_authentication' :
      error.code === 13 ? 'mongodb_permissions' :
      ['EACCES', 'EROFS', 'ENOENT'].includes(error.code) ? 'uploads_unavailable' : 'mongodb_unavailable';
    return res.status(503).json({ status: 'unavailable', reason });
  }
});

app.use((error, _req, res, _next) => {
  if (res.headersSent) return _next(error);
  res.status(error.name === 'CastError' ? 400 : 500).json({ message: 'No se pudo completar la solicitud.' });
});

const PORT = process.env.PORT || 5001;

const startServer = async () => {
  if (process.env.NODE_ENV === 'production') {
    if (!/^mongodb(?:\+srv)?:\/\//.test(process.env.MONGO_URI || '')) {
      console.error('Configura MONGO_URI para el entorno de despliegue.');
      process.exit(1);
    }
    if ((process.env.JWT_SECRET || '').length < 32 || process.env.JWT_SECRET === 'tableu_super_secret_jwt_key_2026') {
      console.error('Configura JWT_SECRET con una cadena aleatoria de al menos 32 caracteres.');
      process.exit(1);
    }
  }
  await connectDB();
  await seedInitialRoles();
  await seedInitialAdmins();
  await migrateWorkspaces();
  httpServer.listen(PORT, () => {
    console.log(`TABLEU Server running on port ${PORT}`);
  });
};

startServer().catch((error) => {
  console.error('TABLEU startup failed:', error.name, 'code:', error.code ?? 'unavailable');
  process.exit(1);
});

process.once('SIGTERM', () => {
  setTimeout(() => process.exit(1), 10000).unref();
  io.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
});

export default app;
