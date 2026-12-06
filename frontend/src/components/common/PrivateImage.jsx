import React, { useEffect, useState } from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { UPLOAD_BASE, workspaceHeaders, refreshSession } from '../../services/api';

export const usePrivateImage = source => {
  const { activeWorkspace } = useWorkspace();
  const workspaceId = activeWorkspace?._id;
  const [loaded, setLoaded] = useState(null);
  const local = source?.startsWith('data:') || source?.startsWith('blob:');
  useEffect(() => {
    if (!source || local) return;
    const controller = new AbortController();
    let objectUrl;
    const url = new URL(source, UPLOAD_BASE || window.location.origin);
    const apiOrigin = new URL(UPLOAD_BASE || window.location.origin).origin;
    // Never send the user's credentials to external images.
    const headers = url.origin === apiOrigin ? workspaceHeaders(workspaceId) : {};
    const load = () => fetch(url, { headers, credentials: url.origin === apiOrigin ? 'include' : 'omit', signal: controller.signal });
    load().then(async response => {
      if (response.status === 401 && url.origin === apiOrigin) { await refreshSession(); response = await load(); }
      if (!response.ok) throw new Error('Imagen no disponible');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setLoaded({ source, workspaceId, url: objectUrl });
    }).catch(error => {
      if (error.name !== 'AbortError') setLoaded({ source, workspaceId, error: true });
    });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [source, local, workspaceId]);
  if (local) return { url: source };
  return loaded?.source === source && loaded?.workspaceId === workspaceId ? loaded : {};
};

export const PrivateImage = ({ src, alt, ...props }) => {
  const { url, error } = usePrivateImage(src);
  if (error) return <span className={props.className} role="img" aria-label={alt}>Imagen no disponible</span>;
  return url ? <img {...props} src={url} alt={alt} /> : <span className={props.className} aria-label="Cargando imagen…" />;
};
