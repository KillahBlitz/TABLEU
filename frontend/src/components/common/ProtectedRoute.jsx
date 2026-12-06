import React from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import { workspaceAccessMessage } from "../../services/workspaceAccess";
import { ShieldAlert } from "lucide-react";
import { SessionUnavailable } from "./SessionUnavailable";

export const ProtectedRoute = ({
  children,
  adminOnly = false,
  ownerOnly = false,
  superOnly = false,
  requireWorkspace = true,
}) => {
  const { user, loading, sessionError, retrySession, isSuperAdmin, isOwner } = useAuth();
  const workspace = useWorkspace();
  if (loading)
    return (
      <div className="workspace-empty" role="status">
        Cargando TABLEU…
      </div>
    );
  if (sessionError)
    return (
      <div className="workspace-empty">
        <SessionUnavailable message={sessionError} onRetry={retrySession} />
      </div>
    );
  if (!user) return <Navigate to="/login" replace />;
  if ((superOnly && !isSuperAdmin) || (ownerOnly && !isOwner && !isSuperAdmin))
    return <Restricted />;
  if (!requireWorkspace) return children;
  if (workspace.loading)
    return (
      <div className="workspace-empty" role="status">
        Cargando espacios…
      </div>
    );
  if (workspace.error)
    return (
      <div className="workspace-empty">
        <p role="alert">{workspace.error}</p>
        <button
          className="btn btn-secondary"
          onClick={() => workspace.refresh().catch(() => {})}
        >
          Reintentar
        </button>
      </div>
    );
  if (!workspace.activeWorkspace)
    return (
      <div className="workspace-empty">
        <ShieldAlert size={40} color="var(--accent-todo)" />
        <h2>
          {isSuperAdmin || isOwner
            ? "Tu próximo equipo necesita un espacio."
            : "Todavía no tienes un espacio disponible."}
        </h2>
        <p>
          {isSuperAdmin
            ? "Crea un espacio gratuito o administra los espacios de la plataforma."
            : isOwner
              ? "Adquiere un espacio para invitar a tu equipo y comenzar a trabajar."
              : "Pide al Owner de tu equipo que revise tu acceso al espacio."}
        </p>
        {(isOwner || isSuperAdmin) && (
          <Link
            className="btn btn-primary"
            to={isSuperAdmin ? "/plataforma" : "/espacios"}
          >
            {isSuperAdmin ? "Ir a Plataforma" : "Ir a Mis espacios"}
          </Link>
        )}
      </div>
    );
  if (workspace.activeWorkspace.available === false && !isSuperAdmin)
    return (
      <div className="workspace-empty">
        <ShieldAlert size={40} />
        <h2>Este espacio no está disponible.</h2>
        <p>{workspaceAccessMessage(workspace.activeWorkspace.accessReason)}</p>
        {isOwner && (
          <Link className="btn btn-primary" to="/espacios">
            Revisar Mis espacios
          </Link>
        )}
      </div>
    );
  if (adminOnly && !workspace.isWorkspaceAdmin) return <Restricted />;
  return children;
};
const Restricted = () => (
  <div className="workspace-empty">
    <ShieldAlert size={40} color="var(--accent-blocked)" />
    <h2>Acceso restringido</h2>
    <p>Tu cuenta no tiene permisos para acceder a esta sección del espacio.</p>
    <Link className="btn btn-secondary" to="/kanban">
      Volver al tablero
    </Link>
  </div>
);
