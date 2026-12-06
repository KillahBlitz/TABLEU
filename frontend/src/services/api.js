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

const responseError = (response, data) => {
  const unavailable = [502, 503, 504].includes(response.status);
  const error = new Error(
    data.message ||
      (unavailable
        ? "TABLEU no está disponible temporalmente. Inténtalo de nuevo en unos momentos."
        : response.status === 401
          ? "Tu sesión terminó. Inicia sesión nuevamente."
          : "No se pudo completar la solicitud."),
  );
  error.status = response.status;
  error.data = data;
  return error;
};

// Bound identity checks, including reading the response body. Other operations
// retain their existing limits (uploads and checkout can take longer).
const fetchJson = async (endpoint, config, timeoutMs = 0) => {
  const controller = new AbortController();
  const cancel = () => controller.abort(config.signal.reason);
  if (config.signal?.aborted) cancel();
  else config.signal?.addEventListener("abort", cancel, { once: true });
  let timedOut = false;
  const timer = timeoutMs > 0 ? setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs) : null;
  try {
    controller.signal.throwIfAborted();
    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...config,
      signal: controller.signal,
    });
    let data;
    try {
      data = await response.json();
    } catch (error) {
      // Gateways can return HTML. Cancellation must still reject the request.
      if (!(error instanceof SyntaxError)) throw error;
      data = {};
    }
    controller.signal.throwIfAborted();
    return { response, data };
  } catch (error) {
    if (timedOut) {
      const timeout = new Error("TABLEU está tardando demasiado en responder. Inténtalo de nuevo.");
      timeout.code = "REQUEST_TIMEOUT";
      throw timeout;
    }
    if (!controller.signal.aborted && error instanceof TypeError) {
      const connection = new Error("No se pudo conectar con TABLEU. Revisa tu conexión e inténtalo de nuevo.");
      connection.code = "NETWORK_ERROR";
      throw connection;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    config.signal?.removeEventListener("abort", cancel);
  }
};

// The browser keeps access/refresh cookies HttpOnly; JavaScript never stores JWTs.
export const refreshSession = () => {
  if (!refreshPromise) {
    refreshPromise = fetchJson("/auth/refresh", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }, 10000)
      .then(({ response, data }) => {
        if (!response.ok) throw responseError(response, data);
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
  delete config.timeoutMs;
  let { response, data } = await fetchJson(endpoint, config, options.timeoutMs);
  const sessionEndpoint =
    /^\/auth\/(login|register|register-owner|refresh|logout|forgot-password|reset-password)(?:\?|$)/.test(
      endpoint,
    );
  if (response.status === 401 && !options.skipRefresh && !sessionEndpoint) {
    let refreshed = false;
    try {
      await refreshSession();
      refreshed = true;
    } catch (error) {
      // A gateway/network failure says nothing about whether the session is valid.
      if (error.status !== 401) throw error;
    }
    config.signal?.throwIfAborted();
    if (refreshed)
      ({ response, data } = await fetchJson(endpoint, config, options.timeoutMs));
  }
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
    throw responseError(response, data);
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
