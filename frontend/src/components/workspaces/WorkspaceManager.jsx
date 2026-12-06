import { RoleBadge } from '../common/RoleBadge';
import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, Trash2, Users, Layers } from 'lucide-react';
import api from '../../services/api';
import { useWorkspace } from '../../context/WorkspaceContext';

export const WorkspaceManager = ({ onClose }) => {
  const { workspaces, activeWorkspace, refresh, selectWorkspace } = useWorkspace();
  const initial = activeWorkspace || workspaces[0];
  const [editing, setEditing] = useState(initial?._id || '');
  const [name, setName] = useState(initial?.name || '');
  const [members, setMembers] = useState(initial?.members || []);
  const [team, setTeam] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef(null);

  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.focus();
    let alive = true;
    api.get('/users?all=true').then(users => {
      if (alive) { setTeam(users.filter(user => user.role !== 'superAdmin')); setLoading(false); }
    }).catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; previousFocus?.focus(); };
  }, []);

  const edit = workspace => {
    setEditing(workspace?._id || '');
    setName(workspace?.name || '');
    setMembers(workspace?.members || []);
    setError(''); setNotice('');
  };

  const save = async event => {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const body = { name: name.trim(), members: members.filter(id => team.some(user => user._id === id)) };
      const saved = editing ? await api.put(`/workspaces/${editing}`, body) : await api.post('/workspaces', body);
      await refresh();
      edit(saved);
      selectWorkspace(saved._id);
      setNotice('Área guardada. Los usuarios seleccionados ya tienen acceso.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!window.confirm(`¿Eliminar el área “${name}”? Se eliminarán sus historias, sprints, épicas, asistencias, mapas y archivos. Esta acción no se puede deshacer.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api.delete(`/workspaces/${editing}`);
      const remaining = await refresh();
      edit(remaining?.[0]);
      setNotice('Área eliminada.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const handleKeyDown = event => {
    if (event.key === 'Escape' && !busy) onClose();
    if (event.key !== 'Tab') return;
    const items = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]')];
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };

  return <div className="modal-backdrop" onClick={() => !busy && onClose()}>
    <div className="modal-content workspace-manager" role="dialog" aria-modal="true" aria-labelledby="workspace-dialog-title"
      ref={dialog} tabIndex={-1} onKeyDown={handleKeyDown} onClick={event => event.stopPropagation()}>
      <div className="modal-header">
        <h2 className="modal-title" id="workspace-dialog-title"><Layers size={20} /> Áreas de trabajo</h2>
        <button className="btn-icon" aria-label="Cerrar" disabled={busy} onClick={onClose}><X size={20} /></button>
      </div>
      <p className="workspace-help">Cada área tiene su propio tablero, backlog, sprints y mapas. Super Admin tiene acceso a todas; administradores y miembros solo a las que les asignes.</p>
      <div className="workspace-manager-grid">
        <aside className="workspace-list" aria-label="Áreas existentes">
          <button className={`workspace-list-item ${!editing ? 'selected' : ''}`} disabled={busy} onClick={() => edit(null)}><Plus size={16} /> Crear área</button>
          {workspaces.map(workspace => <button key={workspace._id} disabled={busy}
            className={`workspace-list-item ${editing === workspace._id ? 'selected' : ''}`} onClick={() => edit(workspace)}>
            {workspace.name}{workspace.deleting && ' (eliminación pendiente)'}
          </button>)}
        </aside>
        <form onSubmit={save} className="workspace-form">
          <label htmlFor="workspace-name">Nombre del área</label>
          <input id="workspace-name" value={name} onChange={event => setName(event.target.value)} maxLength={80} required disabled={busy} placeholder="Ej. Plataforma de clientes" />
          <fieldset disabled={busy || loading}>
            <legend><Users size={16} /> Usuarios con acceso</legend>
            <p className="workspace-help">Selecciona quién puede ver y trabajar en este tablero.</p>
            <div className="workspace-members">
              {loading ? <p>Cargando usuarios…</p> : !team.length ? <p>No hay administradores ni miembros registrados todavía.</p> : team.map(user =>
                <label className="workspace-member" key={user._id}>
                  <input type="checkbox" checked={members.includes(user._id)} onChange={event => setMembers(previous => event.target.checked ? [...previous, user._id] : previous.filter(id => id !== user._id))} />
                  <span><strong>{user.name} <RoleBadge role={user.effectiveRole || user.role} /></strong><small>{user.email}</small></span>
                </label>)}
            </div>
          </fieldset>
          {error && <p className="auth-error" role="alert">{error}</p>}
          {notice && <p className="workspace-success" role="status">{notice}</p>}
          <div className="workspace-actions">
            {editing && <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={remove}><Trash2 size={14} /> Eliminar área</button>}
            <button className="btn btn-primary btn-sm" disabled={busy || loading || !name.trim()}>{busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear área'}</button>
          </div>
        </form>
      </div>
    </div>
  </div>;
};
