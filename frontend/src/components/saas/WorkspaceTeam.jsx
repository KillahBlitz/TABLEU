import React, { useCallback, useEffect, useState } from "react";
import {
  Copy,
  Link2,
  Plus,
  ShieldCheck,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import api from "../../services/api";
import { formatDate } from "../../services/billingService";
import { useDialog } from "../../hooks/useDialog";
import { RoleBadge } from "../common/RoleBadge";

export const WorkspaceTeam = ({ workspace, onClose, onSaved }) => {
  const [name, setName] = useState(workspace.name);
  const [users, setUsers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [maxUses, setMaxUses] = useState(10);
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [newCode, setNewCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dialogProps = useDialog(onClose, busy);
  const base = `/workspaces/${workspace._id}`;
  const load = useCallback(async () => {
    const [team, invites] = await Promise.all([
      api.get(`${base}/members`),
      api.get(`${base}/invitations`),
    ]);
    setUsers(team.users);
    setInvitations(invites.invitations);
  }, [base]);
  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);
  const act = async (operation) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
      await load();
      await onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const saveName = (event) => {
    event.preventDefault();
    act(async () => {
      await api.patch(base, { name: name.trim() });
      setNotice("Nombre actualizado.");
    });
  };
  const invite = (event) => {
    event.preventDefault();
    act(async () => {
      const data = await api.post(`${base}/invitations`, {
        maxUses: Number(maxUses),
        expiresInDays: Number(expiresInDays),
      });
      setNewCode(data.code);
      setNotice(
        "Invitación creada. Copia el código antes de cerrar esta ventana.",
      );
    });
  };
  const copy = async (value) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Copiado al portapapeles.");
    } catch {
      setNotice("Selecciona el código y cópialo manualmente.");
    }
  };
  const ownerId = workspace.ownerId?._id || workspace.ownerId;
  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <section
        className="modal-content saas-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="team-title"
        onClick={(event) => event.stopPropagation()}
        {...dialogProps}
      >
        <header className="modal-header">
          <div>
            <span className="eyebrow">ADMINISTRAR ESPACIO</span>
            <h2 id="team-title">{workspace.name}</h2>
          </div>
          <button
            className="btn-icon"
            aria-label="Cerrar"
            onClick={onClose}
            disabled={busy}
          >
            <X size={20} />
          </button>
        </header>
        <div className="saas-dialog-body">
          <form className="inline-edit" onSubmit={saveName}>
            <label>
              Nombre del espacio
              <input
                className="input-field"
                value={name}
                onChange={(event) => setName(event.target.value)}
                minLength={2}
                maxLength={80}
                required
              />
            </label>
            <button className="btn btn-secondary btn-sm" disabled={busy}>
              Guardar
            </button>
          </form>
          <div className="dialog-section">
            <h3>
              <UsersRound size={18} /> Equipo
            </h3>
            <p className="saas-muted">
              Un administrador puede gestionar el trabajo y consultar métricas
              de este espacio. Solo el Owner y Super Admin pueden cambiar estos
              permisos.
            </p>
            <div className="member-table">
              {users.map((member) => {
                const role = member.effectiveRole || "member";
                const protectedMember =
                  ["owner", "superAdmin"].includes(role) ||
                  String(member._id) === String(ownerId);
                return (
                  <div className="member-row" key={member._id}>
                    <div>
                      <strong>{member.name}</strong>
                      <small>{member.email}</small>
                    </div>
                    {protectedMember ? (
                      <RoleBadge role={role} />
                    ) : (
                      <>
                        <select
                          aria-label={`Permisos de ${member.name}`}
                          value={role === "admin" ? "admin" : "member"}
                          disabled={busy}
                          onChange={(event) =>
                            act(() =>
                              api.patch(`${base}/members/${member._id}`, {
                                role: event.target.value,
                              }),
                            )
                          }
                        >
                          <option value="member">Miembro</option>
                          <option value="admin">Administrador</option>
                        </select>
                        <button
                          className="btn-icon danger-text"
                          title="Retirar del espacio"
                          aria-label={`Retirar a ${member.name}`}
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                `¿Retirar a ${member.name} de este espacio? Perderá el acceso a su contenido.`,
                              )
                            )
                              act(() =>
                                api.delete(`${base}/members/${member._id}`),
                              );
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
              {!users.length && (
                <p className="saas-muted">No hay miembros para mostrar.</p>
              )}
            </div>
          </div>
          <div className="dialog-section">
            <h3>
              <Link2 size={18} /> Invitar miembros
            </h3>
            <p className="saas-muted">
              Los miembros invitados no generan cargos adicionales. El código
              permite registrarse en este espacio.
            </p>
            <form className="invite-settings" onSubmit={invite}>
              <label>
                Vigencia (días)
                <input
                  type="number"
                  min="1"
                  max="30"
                  value={expiresInDays}
                  onChange={(event) => setExpiresInDays(event.target.value)}
                  required
                />
              </label>
              <label>
                Máximo de usos
                <input
                  type="number"
                  min="1"
                  max="1000"
                  value={maxUses}
                  onChange={(event) => setMaxUses(event.target.value)}
                  required
                />
              </label>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy || workspace.available === false}
              >
                <Plus size={16} /> Crear invitación
              </button>
            </form>
            {newCode && (
              <div className="invitation-result">
                <span>Comparte este código con tu equipo</span>
                <code>{newCode}</code>
                <div>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => copy(newCode)}
                  >
                    <Copy size={14} /> Copiar código
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      copy(
                        `${window.location.origin}/login?mode=join&invite=${encodeURIComponent(newCode)}`,
                      )
                    }
                  >
                    <Link2 size={14} /> Copiar enlace
                  </button>
                </div>
              </div>
            )}
            <div className="invitation-list">
              {invitations.map((invitation) => (
                <div key={invitation._id}>
                  <ShieldCheck size={16} />
                  <span>
                    {invitation.active ? "Activa" : "Revocada"}
                    <small>
                      {invitation.uses || 0} / {invitation.maxUses} usos · vence{" "}
                      {formatDate(invitation.expiresAt)}
                    </small>
                  </span>
                  {invitation.active && (
                    <button
                      className="text-link danger-text"
                      disabled={busy}
                      onClick={() =>
                        act(() =>
                          api.delete(`${base}/invitations/${invitation._id}`),
                        )
                      }
                    >
                      Revocar
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="notice-banner success" role="status">
              {notice}
            </p>
          )}
        </div>
      </section>
    </div>
  );
};
