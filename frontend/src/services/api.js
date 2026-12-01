let activeWorkspace = '';
export const setActiveWorkspace = id => { activeWorkspace = id; };
export const getActiveWorkspace = () => activeWorkspace;
export const workspaceHeaders = (workspaceId = activeWorkspace) => ({
  ...(localStorage.getItem('tableu_token') ? { Authorization: `Bearer ${localStorage.getItem('tableu_token')}` } : {}),
  ...(workspaceId ? { 'X-Workspace-Id': workspaceId } : {})
});

export const API_BASE = import.meta.env.VITE_API_URL || '/api';

const getUploadBase = () => {
  if (API_BASE === '/api') return '';
  try {
    const url = new URL(API_BASE);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '';
  }
};

export const UPLOAD_BASE = getUploadBase();

export const request = async (endpoint, options = {}) => {
  const headers = {
    ...(options.headers || {}),
    ...workspaceHeaders(options.workspaceId)
  };

  if (!options.isFormData) {
    headers['Content-Type'] = 'application/json';
  }

  const config = {
    ...options,
    headers
  };

  if (config.body && typeof config.body === 'object' && !(config.body instanceof FormData)) {
    config.body = JSON.stringify(config.body);
  }

  delete config.isFormData;
  delete config.workspaceId;

  const response = await fetch(`${API_BASE}${endpoint}`, config);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (data.code === 'WORKSPACE_ACCESS_DENIED') window.dispatchEvent(new Event('tableu:workspace-changed'));
    const error = new Error(data.message || 'API request failed');
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
};

export default {
  get: (endpoint, options) => request(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options) => request(endpoint, { ...options, method: 'POST', body }),
  put: (endpoint, body, options) => request(endpoint, { ...options, method: 'PUT', body }),
  delete: (endpoint, options) => request(endpoint, { ...options, method: 'DELETE' }),
  upload: (endpoint, formData, options) =>
    request(endpoint, { ...options, method: 'POST', body: formData, isFormData: true })
};
