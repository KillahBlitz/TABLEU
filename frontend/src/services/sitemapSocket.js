import api, { getActiveWorkspace, refreshSession } from "./api";
import { io } from "socket.io-client";

let _socket = null;
const _queue = [];
export const connectSitemapSocket = () => {
  if (_socket?.auth.workspaceId === getActiveWorkspace()) return _socket;
  disconnectSitemapSocket();
  const workspaceId = getActiveWorkspace();
  const socket = io(window.location.origin, {
    auth: { workspaceId },
    withCredentials: true,
    transports: ["websocket", "polling"],
    reconnectionDelay: 1000,
    reconnectionAttempts: 10,
  });
  _socket = socket;
  let refreshing = false;
  let recoveryAttempted = false;
  const recover = async (renew = true) => {
    if (refreshing || recoveryAttempted || socket !== _socket) return;
    refreshing = true;
    recoveryAttempted = true;
    try {
      if (renew) await refreshSession();
      const workspaces = await api.get("/workspaces");
      if (socket !== _socket || workspaceId !== getActiveWorkspace()) return;
      const permitted = workspaces.some(
        (workspace) =>
          workspace._id === workspaceId &&
          workspace.available !== false &&
          !workspace.deleting,
      );
      if (permitted) socket.connect();
      else {
        _queue.length = 0;
        window.dispatchEvent(new Event("tableu:workspace-changed"));
      }
    } catch (error) {
      _queue.length = 0;
      if (error.status === 401)
        window.dispatchEvent(new Event("tableu:session-ended"));
      else window.dispatchEvent(new Event("tableu:workspace-changed"));
    } finally {
      refreshing = false;
    }
  };
  socket.on("session:expired", () => {
    recover();
  });
  socket.on("connect_error", (error) => {
    if (error.data?.code === "SESSION_EXPIRED") recover();
    if (error.data?.code === "WORKSPACE_ACCESS_DENIED") {
      _queue.length = 0;
      window.dispatchEvent(new Event("tableu:workspace-changed"));
    }
  });
  socket.on("workspace:changed", () =>
    window.dispatchEvent(new Event("tableu:workspace-changed")),
  );
  socket.on("disconnect", (reason) => {
    if (reason === "io server disconnect") {
      window.dispatchEvent(new Event("tableu:workspace-changed"));
      if (!refreshing) recover(false);
    }
  });
  socket.on("connect", () => {
    recoveryAttempted = false;
    while (_queue.length && socket === _socket) {
      const { event, data } = _queue.shift();
      socket.emit(event, data);
    }
  });
  return socket;
};
export const getSitemapSocket = () => _socket;
export const emitOp = (event, data, workspaceId = getActiveWorkspace()) => {
  if (workspaceId !== getActiveWorkspace()) return;
  const socket = getSitemapSocket();
  if (!socket) return;
  if (socket.connected) socket.emit(event, data);
  else _queue.push({ event, data });
};
export const disconnectSitemapSocket = () => {
  _queue.length = 0;
  if (_socket) {
    _socket.disconnect();
    _socket = null;
  }
};
