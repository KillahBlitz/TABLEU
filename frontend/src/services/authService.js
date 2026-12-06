import api from "./api";
export const authService = {
  login: (credentials) => api.post("/auth/login", credentials),
  register: (data) => api.post("/auth/register", data),
  registerOwner: (data) => api.post("/auth/register-owner", data),
  becomeOwner: () => api.post("/auth/become-owner", {}),
  getMe: (options = {}) => api.get("/auth/me", { ...options, timeoutMs: 10000 }),
  logout: () => api.post("/auth/logout", {}),
  forgotPassword: (email) => api.post("/auth/forgot-password", { email }),
  resetPassword: (data) => api.post("/auth/reset-password", data),
  getUsers: (all = false) => api.get("/users", all ? { workspaceId: "" } : undefined),
  deleteUser: (id) => api.delete(`/users/${id}`),
  updateUserRole: (id, roleData, platform = false) => api.put(`/users/${id}/role`, roleData, platform ? { workspaceId: "" } : undefined),
};
