import React, { useState } from "react";
import { JoinWorkspace } from "../saas/JoinWorkspace";
import { Link } from "react-router-dom";
import { Layers, Settings2 } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import "../../styles/workspaces.css";

export const WorkspaceSwitcher = () => {
  const { isSuperAdmin, isOwner } = useAuth();
  const { workspaces, activeWorkspace, selectWorkspace, loading } =
    useWorkspace();
  const [joining, setJoining] = useState(false);
  return (
    <>
      <section className="workspace-bar" aria-label="Espacio de trabajo">
        <div className="workspace-picker">
          <Layers size={18} aria-hidden="true" />
          <label htmlFor="workspace-select">Espacio de trabajo</label>
          <select
            id="workspace-select"
            value={activeWorkspace?._id || ""}
            disabled={loading}
            onChange={(event) => selectWorkspace(event.target.value)}
          >
            {!activeWorkspace && (
              <option value="">
                {loading ? "Cargando…" : "Sin espacios disponibles"}
              </option>
            )}
            {workspaces
              .filter((workspace) => !workspace.deleting)
              .map((workspace) => (
                <option key={workspace._id} value={workspace._id}>
                  {workspace.name}
                  {workspace.available === false ? " · acceso pendiente" : ""}
                </option>
              ))}
          </select>
        </div>
        <div className="workspace-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setJoining(true)}
          >
            Usar invitación
          </button>
          {(isSuperAdmin || isOwner) && (
            <Link
              className="btn btn-secondary btn-sm"
              to={isSuperAdmin ? "/plataforma" : "/espacios"}
            >
              <Settings2 size={16} /> Administrar espacios
            </Link>
          )}
        </div>
      </section>
      {joining && <JoinWorkspace onClose={() => setJoining(false)} />}
    </>
  );
};
