import { UserManagerModal } from '../users/UserManagerModal';
import React, { useState } from 'react';
import { Layers, Settings2, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { WorkspaceManager } from './WorkspaceManager';
import '../../styles/workspaces.css';

export const WorkspaceSwitcher = () => {
  const { isSuperAdmin } = useAuth();
  const { workspaces, activeWorkspace, selectWorkspace, loading } = useWorkspace();
  const [teamOpen, setTeamOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  return <>
    <section className="workspace-bar" aria-label="Área de trabajo">
      <div className="workspace-picker">
        <Layers size={18} aria-hidden="true" />
        <label htmlFor="workspace-select">Área de trabajo</label>
        <select id="workspace-select" value={activeWorkspace?._id || ''} disabled={loading}
          onChange={event => selectWorkspace(event.target.value)}>
          {!activeWorkspace && <option value="">{loading ? 'Cargando…' : 'Sin áreas disponibles'}</option>}
          {workspaces.filter(workspace => !workspace.deleting).map(workspace => <option key={workspace._id} value={workspace._id}>{workspace.name}</option>)}
        </select>
      </div>
      {isSuperAdmin && <div className="workspace-actions"><button className="btn btn-secondary btn-sm" onClick={() => setTeamOpen(true)}>Usuarios y roles</button><button className="btn btn-secondary btn-sm" onClick={() => setManaging(true)}>
        {workspaces.length ? <Settings2 size={16} /> : <Plus size={16} />}
        Administrar áreas
      </button></div>}
    </section>
    {isSuperAdmin && teamOpen && <UserManagerModal isOpen onClose={() => setTeamOpen(false)} />}
    {isSuperAdmin && managing && <WorkspaceManager onClose={() => setManaging(false)} />}
  </>;
};
