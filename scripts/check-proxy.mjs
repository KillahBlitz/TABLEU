import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const base = 'http://tableu-frontend-smoke:8080';
const request = (url, init = {}) => fetch(base + url, { ...init, signal: AbortSignal.timeout(10000) });
assert.deepEqual(await (await request('/api/health/ready')).json(), { status: 'ok' });
assert.match(await (await request('/kanban')).text(), /id="root"/);
assert.equal((await request('/api/auth/me')).status, 401);
const login = await request('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'jacobo.monroy@tableu.io', password: process.env.DEFAULT_ADMIN_PASSWORD })
});
assert.equal(login.status, 200);
const { token } = await login.json();
const workspaces = await (await request('/api/workspaces', { headers: { Authorization: `Bearer ${token}` } })).json();
const workspaceId = workspaces[0]._id;
const headers = { Authorization: `Bearer ${token}`, 'X-Workspace-Id': workspaceId };
// A file above Nginx's default 1 MiB catches upload proxy regressions.
const content = 'x'.repeat(2 * 1024 * 1024);
const form = new FormData();
form.append('files', new Blob([content], { type: 'image/png' }), 'smoke.png');
const upload = await request('/api/sitemap/upload', {
  method: 'POST', headers, body: form
});
assert.equal(upload.status, 200);
const { file } = await upload.json();
for (const prefix of ['/api/uploads/', '/uploads/']) {
  assert.equal(await (await request(prefix + file.filename, { headers })).text(), content);
}
const socket = io(base, { auth: { token, workspaceId }, transports: ['websocket'], reconnection: false, timeout: 5000 });
try {
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
} finally {
  socket.disconnect();
}
console.log('PASS Nginx: SPA, API, login, adjuntos de 2 MiB y WebSocket.');
