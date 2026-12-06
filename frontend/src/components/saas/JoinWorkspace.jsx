import React, { useState } from "react";
import { Ticket, X } from "lucide-react";
import api from "../../services/api";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useDialog } from "../../hooks/useDialog";

export const JoinWorkspace = ({ onClose }) => {
  const { refresh, selectWorkspace } = useWorkspace();
  const [invitationCode, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialogProps = useDialog(onClose, busy);
  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await api.post("/workspaces/join", {
        invitationCode: invitationCode.trim(),
      });
      await refresh();
      const id = result.workspace?._id || result._id;
      if (id) selectWorkspace(id);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <section
        className="modal-content saas-dialog compact"
        role="dialog"
        aria-modal="true"
        aria-labelledby="join-title"
        {...dialogProps}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <h2 id="join-title">Unirme a un espacio</h2>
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
          <p className="saas-muted">
            Usa el código que te compartió el Owner. Participar como miembro no
            tiene costo.
          </p>
          <form className="saas-form" onSubmit={submit}>
            <label>
              Código de invitación
              <input
                className="input-field invite-input"
                value={invitationCode}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="off"
                maxLength={100}
                required
              />
            </label>
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Uniéndote…" : "Unirme al equipo"}
              <Ticket size={16} />
            </button>
          </form>
        </div>
      </section>
    </div>
  );
};
