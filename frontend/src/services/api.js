let activeWorkspace = "";
let refreshPromise = null;
export const setActiveWorkspace = (id) => {
  activeWorkspace = id;
};
export const getActiveWorkspace = () => activeWorkspace;
export const workspaceHeaders = (workspaceId = activeWorkspace) =>
  workspaceId ? { "X-Workspace-Id": workspaceId } : {};
export const API_BASE = import.meta.env.VITE_API_URL || "/api";

const getUploadBase = () => {
  if (API_BASE === "/api") return "";
  try {
    return new URL(API_BASE).origin;
  } catch {
    return "";
  }
};
export const UPLOAD_BASE = getUploadBase();

// The browser keeps access/refresh cookies HttpOnly; JavaScript never stores JWTs.
export const refreshSession = () => {
  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
      .then((response) => {
        if (!response.ok)
          throw new Error("Tu sesión terminó. Inicia sesión nuevamente.");
        return response;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
};

export const request = async (endpoint, options = {}) => {
  // Capture the selected workspace before a refresh or another async operation.
  const headers = {
    ...workspaceHeaders(options.workspaceId),
    ...(options.headers || {}),
  };
  if (!options.isFormData) headers["Content-Type"] = "application/json";
  const config = { ...options, headers, credentials: "include" };
  if (
    config.body &&
    typeof config.body === "object" &&
    !(config.body instanceof FormData)
  )
    config.body = JSON.stringify(config.body);
  delete config.isFormData;
  delete config.workspaceId;
  delete config.skipRefresh;
  let response = await fetch(`${API_BASE}${endpoint}`, config);
  const sessionEndpoint =
    /^\/auth\/(login|register|register-owner|refresh|logout|forgot-password|reset-password)(?:\?|$)/.test(
      endpoint,
    );
  if (response.status === 401 && !options.skipRefresh && !sessionEndpoint) {
    try {
      await refreshSession();
      response = await fetch(`${API_BASE}${endpoint}`, config);
    } catch {
      // The original 401 below expires the local session once.
    }
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (
      [
        "WORKSPACE_UNAVAILABLE",
        "WORKSPACE_ACCESS_DENIED",
        "WORKSPACE_INACTIVE",
        "SUBSCRIPTION_REQUIRED",
        "WORKSPACE_SUSPENDED",
      ].includes(data.code)
    ) {
      window.dispatchEvent(new Event("tableu:workspace-changed"));
    }
    if (response.status === 401 && !sessionEndpoint)
      window.dispatchEvent(new Event("tableu:session-ended"));
    const error = new Error(
      data.message || "No se pudo completar la solicitud.",
    );
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};

export default {
  get: (endpoint, options) => request(endpoint, { ...options, method: "GET" }),
  post: (endpoint, body, options) =>
    request(endpoint, { ...options, method: "POST", body }),
  put: (endpoint, body, options) =>
    request(endpoint, { ...options, method: "PUT", body }),
  patch: (endpoint, body, options) =>
    request(endpoint, { ...options, method: "PATCH", body }),
  delete: (endpoint, options) =>
    request(endpoint, { ...options, method: "DELETE" }),
  upload: (endpoint, formData, options) =>
    request(endpoint, {
      ...options,
      method: "POST",
      body: formData,
      isFormData: true,
    }),
};
