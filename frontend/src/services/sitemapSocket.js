import { getActiveWorkspace } from './api';
import { io } from 'socket.io-client';

let _socket = null;
const _queue = [];

export const connectSitemapSocket = () => {
  if (_socket?.auth.workspaceId === getActiveWorkspace()) return _socket;
  disconnectSitemapSocket();

  const token = localStorage.getItem('tableu_token');

  _socket = io(window.location.origin, {
    auth: { token, workspaceId: getActiveWorkspace() },
    transports: ['websocket', 'polling'],
    reconnectionDelay: 1000,
    reconnectionAttempts: 10
  });

  _socket.on('workspace:changed', () => window.dispatchEvent(new Event('tableu:workspace-changed')));
  _socket.on('disconnect', reason => {
    if (reason === 'io server disconnect') window.dispatchEvent(new Event('tableu:workspace-changed'));
  });
  _socket.on('connect', () => {
    while (_queue.length) {
      const { event, data } = _queue.shift();
      _socket.emit(event, data);
    }
  });

  return _socket;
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
