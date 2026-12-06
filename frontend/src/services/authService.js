import api from "./api";
export const authService = {
  login: (credentials) => api.post("/auth/login", credentials),
  register: (data) => api.post("/auth/register", data),
  registerOwner: (data) => api.post("/auth/register-owner", data),
  becomeOwner: () => api.post("/auth/become-owner", {}),
  getMe: () => api.get("/auth/me"),
  logout: () => api.post("/auth/logout", {}),
  forgotPassword: (email) => api.post("/auth/forgot-password", { email }),
  resetPassword: (data) => api.post("/auth/reset-password", data),
  getUsers: (all = false) => api.get(all ? "/users?all=true" : "/users"),
  deleteUser: (id) => api.delete(`/users/${id}`),
  updateUserRole: (id, roleData) => api.put(`/users/${id}/role`, roleData),
};
