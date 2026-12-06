import React, { useState } from "react";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import { RoleBadge } from "./RoleBadge";
import { Brand } from "./Brand";
import {
  Kanban,
  ListTodo,
  BarChart3,
  LogOut,
  Layers,
  ClipboardCheck,
  Network,
  ShieldCheck,
  LifeBuoy,
} from "lucide-react";

export const Navbar = () => {
  const { user, logout, isOwner, isSuperAdmin } = useAuth();
  const { isWorkspaceAdmin, effectiveRole, activeWorkspace } = useWorkspace();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const handleLogout = async () => {
    setBusy(true);
    setError("");
    try {
      await logout();
      navigate("/");
    } catch {
      setError("No se pudo cerrar la sesión. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  };
  const initials =
    user?.name
      ?.split(" ")
      .map((name) => name[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "U";
  const links = isSuperAdmin && !activeWorkspace ? [] : [
    ["/kanban", Kanban, "Tablero"],
    ["/backlog", ListTodo, "Backlog"],
    ["/sitemaps", Network, "Mapas"],
  ];
  if (isWorkspaceAdmin)
    links.push(
      ["/kpis", BarChart3, "Métricas"],
      ["/attendance", ClipboardCheck, "Asistencias"],
    );
  if (isOwner || isSuperAdmin)
    links.push(["/espacios", Layers, "Mis espacios"]);
  if (isSuperAdmin) links.push(["/plataforma", ShieldCheck, "Plataforma"]);
  links.push(["/soporte", LifeBuoy, "Soporte"]);
  return (
    <header className="navbar saas-navbar">
      <div className="navbar-main">
        <Brand to="/" compact />
        <nav className="nav-links" aria-label="TABLEU">
          {links.map(([path, Icon, label]) => (
            <NavLink
              key={path}
              to={path}
              className={({ isActive }) =>
                `nav-tab ${isActive ? "active" : ""}`
              }
            >
              <Icon size={16} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="nav-user-section">
        <div className="user-profile-badge">
          <div
            className="user-avatar"
            style={{ backgroundColor: user?.avatarColor || "#00E5FF" }}
          >
            {initials}
          </div>
          <span className="user-name">{user?.name}</span>
          <RoleBadge
            role={
              ["/espacios", "/plataforma"].includes(location.pathname)
                ? user?.role
                : effectiveRole
            }
          />
        </div>
        <button
          onClick={handleLogout}
          className="btn-icon"
          aria-label="Cerrar sesión"
          disabled={busy}
        >
          <LogOut size={18} />
        </button>
      </div>
      {error && (
        <p className="navbar-error" role="alert">
          {error}
        </p>
      )}
    </header>
  );
};
