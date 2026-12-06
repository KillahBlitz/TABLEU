import { effectiveWorkspaceRole } from './workspaceMiddleware.js';

export const isWorkspaceAdmin = req => req.user?.role === 'superAdmin' || ['owner', 'admin'].includes(effectiveWorkspaceRole(req.user, req.workspace));
export const requireAdmin = (req, res, next) => isWorkspaceAdmin(req) ? next()
  : res.status(403).json({ message: 'Necesitas permisos de administrador en este espacio.' });
export const requireRole = (...roles) => (req, res, next) => req.user && roles.includes(req.user.role)
  ? next() : res.status(403).json({ message: 'No tienes permisos para esta acción.' });
export const requireSuperAdmin = requireRole('superAdmin');
