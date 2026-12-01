import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { io } from 'socket.io-client';

// Never load backend/.env or run these tests against the application's database.
const uri = process.env.TEST_MONGO_URI;
assert.ok(/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(uri || ''),
  'TEST_MONGO_URI debe apuntar al MongoDB temporal local, con puerto y sin base de aplicación.');
const database = 'tableu_test_deploy_' + randomBytes(8).toString('hex');
const adminPassword = randomBytes(24).toString('hex');
const cwd = fileURLToPath(new URL('.', import.meta.url));
const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
let child;
let base;
let output = '';
const uploads = new Set();

async function start(overrides = {}) {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  output = '';
  child = spawn(process.execPath, ['src/server.js'], {
    cwd,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), MONGO_URI: uri,
      MONGO_DB: database, JWT_SECRET: randomBytes(32).toString('hex'),
      DEFAULT_ADMIN_PASSWORD: adminPassword, ...overrides },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error('El backend terminó durante el arranque: ' + output);
    try {
      const response = await fetch(base + '/api/health/live', { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('El backend no inició a tiempo: ' + output);
}

async function stop() {
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 12000);
    try { await exited; } finally { clearTimeout(timer); }
  }
}
const request = (path, init = {}) => fetch(base + path, { ...init, signal: AbortSignal.timeout(10000) });
const login = password => request('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'jacobo.monroy@tableu.io', password })
});

try {
  await client.connect();
  await start();
  const ready = await request('/api/health/ready');
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { status: 'ok' });
  assert.equal(await client.db(database).collection('users').countDocuments({ role: 'admin' }), 3);
  assert.equal((await request('/api/auth/me')).status, 401);
  assert.equal((await login('incorrect-password')).status, 401);
  const signedIn = await login(adminPassword);
  assert.equal(signedIn.status, 200);
  const { token } = await signedIn.json();
  const headers = { Authorization: `Bearer ${token}` };
  assert.equal((await request('/api/auth/me', { headers })).status, 200);
  assert.equal((await request('/api/users', { headers })).status, 200);

  const developer = await request('/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Deployment test', email: `${database}@example.test`, password: randomBytes(16).toString('hex') })
  });
  assert.equal(developer.status, 201);
  const dev = await developer.json();
  assert.equal(dev.user.role, 'developer');
  const denied = await request('/api/sitemap/upload', { method: 'POST', headers: { Authorization: `Bearer ${dev.token}` } });
  assert.equal(denied.status, 403);

  const contents = 'tableu-attachment-' + randomBytes(16).toString('hex');
  const form = new FormData();
  form.append('files', new Blob([contents], { type: 'image/png' }), 'deployment-test.png');
  const uploaded = await request('/api/sitemap/upload', { method: 'POST', headers, body: form });
  assert.equal(uploaded.status, 200);
  const { file } = await uploaded.json();
  assert.ok(file.filename && !file.filename.includes('/'));
  uploads.add(file.filename);
  for (const prefix of ['/api/uploads/', '/uploads/']) {
    assert.equal(await (await request(prefix + file.filename)).text(), contents);
  }
  const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false, timeout: 5000 });
  try {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
  } finally { socket.disconnect(); }

  await stop();
  // A later deployment must not reset existing administrators or remove uploads.
  await start({ DEFAULT_ADMIN_PASSWORD: 'different-bootstrap-password' });
  assert.equal((await login(adminPassword)).status, 200);
  assert.equal((await login('different-bootstrap-password')).status, 401);
  assert.equal(await (await request('/api/uploads/' + file.filename)).text(), contents);
  await stop();
  await assert.rejects(() => start({ JWT_SECRET: '' }), /terminó durante el arranque/);
  assert.match(output, /Configura JWT_SECRET/);
  console.log('PASS salud, administradores iniciales, autenticación, permisos, adjuntos, WebSocket y conservación tras reinicio.');
} finally {
  await stop();
  for (const filename of uploads) await unlink(new URL('uploads/' + filename, import.meta.url)).catch(() => {});
  await client.db(database).dropDatabase();
  await client.close();
}
