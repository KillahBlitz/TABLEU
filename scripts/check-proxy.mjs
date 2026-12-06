import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const base = 'http://tableu-frontend-smoke:8080';
const origin = process.env.APP_ORIGIN;
assert.ok(origin, 'APP_ORIGIN is required for the disposable smoke backend.');
const cookies = new Map();
const cookieHeader = () => [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
const request = async (url, init = {}) => {
  const headers = new Headers(init.headers);
  headers.set('Origin', origin);
  if (cookies.size) headers.set('Cookie', cookieHeader());
  const response = await fetch(base + url, { ...init, headers, signal: AbortSignal.timeout(10000) });
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(';', 1)[0];
    const separator = pair.indexOf('=');
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (value) cookies.set(name, value); else cookies.delete(name);
  }
  return response;
};
assert.deepEqual(await (await request('/api/health/ready')).json(), { status: 'ok' });
assert.match(await (await request('/kanban')).text(), /id="root"/);
assert.equal((await request('/api/auth/me')).status, 401);
const login = await request('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'jacobo.monroy@tableu.io', password: process.env.DEFAULT_ADMIN_PASSWORD })
});
assert.equal(login.status, 200);
const identity = await login.json();
assert.equal(identity.user.role, 'superAdmin');
assert.equal(identity.token, undefined);
assert.ok(cookies.has('tableu_access'));
const workspaces = await (await request('/api/workspaces')).json();
const workspaceId = workspaces[0]._id;
const headers = { 'X-Workspace-Id': workspaceId };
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
const socket = io(base, { auth: { workspaceId }, extraHeaders: { Cookie: cookieHeader(), Origin: origin },
  transports: ['websocket'], reconnection: false, timeout: 5000 });
try {
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
} finally {
  socket.disconnect();
}
console.log('PASS Nginx: SPA, API, login, adjuntos de 2 MiB y WebSocket.');
