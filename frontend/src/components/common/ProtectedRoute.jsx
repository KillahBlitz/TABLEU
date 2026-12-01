import { useWorkspace } from '../../context/WorkspaceContext';
import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ShieldAlert } from 'lucide-react';

export const ProtectedRoute = ({ children, adminOnly = false }) => {
  const { user, loading, isAdmin, isSuperAdmin } = useAuth();
  const workspace = useWorkspace();

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: 'var(--text-secondary)' }}>
        Loading TABLEU...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (adminOnly && !isAdmin) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '60vh', gap: '16px', textAlign: 'center' }}>
        <ShieldAlert size={48} color="var(--accent-blocked)" />
        <h2 style={{ fontSize: '1.4rem', fontWeight: '700' }}>Acceso Restringido</h2>
        <p style={{ color: 'var(--text-secondary)', maxWidth: '400px' }}>
          Este módulo requiere privilegios de Administrador. Tu cuenta actual tiene rol de Desarrollador.
        </p>
      </div>
    );
  }

  if (workspace.loading) return <div className="workspace-empty" role="status">Cargando áreas de trabajo…</div>;
  if (workspace.error) return <div className="workspace-empty"><p role="alert">{workspace.error}</p><button className="btn btn-secondary" onClick={() => workspace.refresh().catch(() => {})}>Reintentar</button></div>;
  if (!workspace.activeWorkspace) return <div className="workspace-empty">
    <ShieldAlert size={40} color="var(--accent-todo)" />
    <h2>{isSuperAdmin ? 'Crea tu primera área de trabajo' : 'Aún no tienes áreas asignadas'}</h2>
    <p>{isSuperAdmin ? 'Usa “Administrar áreas” para crear un tablero e invitar a tu equipo.' : 'Super Admin debe darte acceso a un área. Aparecerá aquí cuando te la asigne.'}</p>
  </div>;
  return children;
};
