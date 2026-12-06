import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import api, { setActiveWorkspace } from '../services/api';
import { workspacePermissions } from '../services/workspaceAccess';
import { disconnectSitemapSocket } from '../services/sitemapSocket';

const WorkspaceContext = createContext(null);

export const WorkspaceProvider = ({ children }) => {
  const { user } = useAuth();
  const userId = user?._id || user?.id;
  const [workspaces, setWorkspaces] = useState([]);
  const [activeId, setActiveId] = useState('');
  const [loadedFor, setLoadedFor] = useState(null);
  const [error, setError] = useState('');
  const selected = useRef('');
  const generation = useRef(0);

  const selectWorkspace = useCallback(id => {
    if (selected.current !== id) disconnectSitemapSocket();
    selected.current = id;
    setActiveWorkspace(id);
    setActiveId(id);
    if (userId) localStorage.setItem(`tableu_workspace_${userId}`, id);
  }, [userId]);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const current = generation.current;
    try {
      const data = await api.get('/workspaces');
      if (current !== generation.current) return;
      setWorkspaces(data);
      const preferred = selected.current || localStorage.getItem(`tableu_workspace_${userId}`);
      const available = data.filter(workspace => !workspace.deleting);
      const firstReady = available.find(workspace => workspace.available !== false) || available[0];
      selectWorkspace(available.some(workspace => workspace._id === preferred) ? preferred : firstReady?._id || '');
      setError('');
      setLoadedFor(userId);
      return data;
    } catch (err) {
      if (current === generation.current) {
        setError(err.message);
        setLoadedFor(userId);
      }
      throw err;
    }
  }, [userId, selectWorkspace]);

  useEffect(() => {
    generation.current++;
    setWorkspaces([]);
    selected.current = '';
    setActiveWorkspace('');
    setActiveId('');
    setLoadedFor(null);
    setError('');
    const reload = () => { refresh().catch(() => {}); };
    reload();
    const timer = setInterval(reload, 30000);
    window.addEventListener('focus', reload);
    window.addEventListener('tableu:workspace-changed', reload);
    return () => {
      generation.current++;
      clearInterval(timer);
      window.removeEventListener('focus', reload);
      window.removeEventListener('tableu:workspace-changed', reload);
      disconnectSitemapSocket();
      setActiveWorkspace('');
    };
  }, [refresh]);

  const activeWorkspace = loadedFor === userId ? workspaces.find(workspace => workspace._id === activeId && !workspace.deleting) : null;
  const { effectiveRole, isWorkspaceAdmin, canManageWorkspace } = workspacePermissions(user, activeWorkspace);
  return <WorkspaceContext.Provider value={{ workspaces, activeWorkspace, selectWorkspace, refresh, error, effectiveRole, isWorkspaceAdmin, isAdmin: isWorkspaceAdmin, canManageWorkspace, loading: Boolean(userId && loadedFor !== userId) }}>
    {children}
  </WorkspaceContext.Provider>;
};

export const useWorkspace = () => useContext(WorkspaceContext);
