import api from './api';

export const authService = {
  login: (credentials) => api.post('/auth/login', credentials),
  register: (userData) => api.post('/auth/register', userData),
  getMe: () => api.get('/auth/me'),
  getUsers: (all = false) => api.get(all ? '/users?all=true' : '/users'),
  deleteUser: (id) => api.delete(`/users/${id}`),
  updateUserRole: (id, roleData) => api.put(`/users/${id}/role`, roleData)
};
