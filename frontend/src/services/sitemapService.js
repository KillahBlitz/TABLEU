import api from './api';

export const getSitemap = async (workspaceId) => {
  return await api.get('/sitemap', { workspaceId });
};

export const updateSitemap = async (data, workspaceId) => {
  return await api.put('/sitemap', data, { workspaceId });
};

export const uploadSitemapImage = async (file, workspaceId) => {
  const formData = new FormData();
  const filename = file.name || `image_${Date.now()}.png`;
  formData.append('files', file, filename);
  return await api.upload('/sitemap/upload', formData, { workspaceId });
};

export const clearSitemap = async (workspaceId) => {
  return await api.delete('/sitemap/clear', { workspaceId });
};
