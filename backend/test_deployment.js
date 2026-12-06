import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { testWorkspaces } from './test_workspaces.js';
import { testSaas } from './test_saas.js';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { io } from 'socket.io-client';

// Never load backend/.env or run these tests against the application's database.
const uri = process.env.TEST_MONGO_URI;
assert.ok(/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(uri || ''),
  'TEST_MONGO_URI debe apuntar al MongoDB temporal local, con puerto y sin base de aplicación.');
const database = 'tableu_test_deploy_' + randomBytes(8).toString('hex');
const adminPassword = randomBytes(24).toString('hex');
const testJwtSecret = randomBytes(32).toString('hex');
const cwd = fileURLToPath(new URL('.', import.meta.url));
const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
let child;
let base;
let output = '';
const uploads = new Set();
const uploadDir = await mkdtemp(path.join(tmpdir(), 'tableu-test-uploads-'));
const db = client.db(database);
const legacyUser = new mongoose.Types.ObjectId();
const removedUser = new mongoose.Types.ObjectId();
const legacyStory = new mongoose.Types.ObjectId();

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
      MONGO_DB: database, JWT_SECRET: testJwtSecret, APP_ORIGIN: `http://127.0.0.1:${port}`, MP_ENABLED: 'false', SMTP_HOST: '',
      DEFAULT_ADMIN_PASSWORD: adminPassword, UPLOAD_DIR: uploadDir, ...overrides },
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
const request = (path, init = {}) => fetch(base + path, { ...init, headers: { Origin: base, ...init.headers }, signal: AbortSignal.timeout(10000) });
const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
const login = password => request('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'jacobo.monroy@tableu.io', password })
});

try {
  await client.connect();
  const password = await bcrypt.hash(adminPassword, 10);
  await db.collection('users').insertMany([
    { _id: legacyUser, email: 'legacy@example.test', name: 'Existing developer', password, role: 'developer' },
    { _id: removedUser, email: 'christopher.figueroa@tableu.io', name: 'Christopher', password, role: 'admin' },
    { email: 'lizbeth.loza@tableu.io', name: 'Lizbeth', password, role: 'admin' }
  ]);
  await db.collection('stories').insertOne({ _id: legacyStory, title: 'Existing story', status: 'backlog', createdBy: removedUser, assignedTo: removedUser });
  await db.collection('sitemaps').insertOne({ key: 'main', nodes: [{ id: 'legacy', type: 'note', content: 'Existing map' }], edges: [], library: [] });
  await db.collection('sitemaps').createIndex({ key: 1 }, { unique: true });
  await db.collection('attendances').createIndex({ userId: 1, date: 1 }, { unique: true });
  await start();
  const ready = await request('/api/health/ready');
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { status: 'ok' });
  assert.equal(await client.db(database).collection('users').countDocuments({ role: 'superAdmin' }), 1);
  assert.equal((await request('/api/auth/me')).status, 401);
  assert.equal((await login('incorrect-password')).status, 401);
  const signedIn = await login(adminPassword);
  assert.equal(signedIn.status, 200);
  const { user: rootUser, token: leakedToken } = await signedIn.json();
  assert.equal(leakedToken, undefined);
  for (const cookie of signedIn.headers.getSetCookie()) { assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/); assert.match(cookie, /SameSite=Lax/); }
  const token = cookies(signedIn);
  assert.equal(rootUser.role, 'superAdmin');
  const workspace = await db.collection('workspaces').findOne({ name: 'Principal' });
  // Give this fixture explicit ownership; platform privileges alone grant no content access.
  await db.collection('workspaces').updateOne({ _id: workspace._id }, { $set: { ownerId: new (workspace._id.constructor)(rootUser._id) } });
  const headers = { Cookie: token, 'X-Workspace-Id': String(workspace._id) };
  assert.equal(await db.collection('users').countDocuments({ email: { $in: ['christopher.figueroa@tableu.io', 'lizbeth.loza@tableu.io'] } }), 0);
  const migratedStory = await db.collection('stories').findOne({ _id: legacyStory });
  assert.equal(String(migratedStory.workspaceId), String(workspace._id));
  assert.equal(String(migratedStory.createdBy), rootUser._id);
  assert.ok(workspace.members.some(id => String(id) === String(legacyUser)));
  assert.equal((await db.collection('sitemaps').findOne({ key: 'main' })).nodes[0].content, 'Existing map');
  assert.equal((await request('/api/auth/me', { headers })).status, 200);
  assert.equal((await request('/api/users', { headers })).status, 200);

  const inviteResponse = await request(`/api/workspaces/${workspace._id}/invitations`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });
  const invite = await inviteResponse.json();
  assert.equal(inviteResponse.status, 201, JSON.stringify(invite));
  const developer = await request('/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Deployment test', email: `${database}@example.test`, password: randomBytes(16).toString('hex'), invitationCode: invite.code })
  });
  assert.equal(developer.status, 201);
  const dev = await developer.json();
  dev.cookies = cookies(developer);
  assert.equal(dev.user.role, 'member');
  const denied = await request('/api/sitemap/upload', { method: 'POST', headers: { Cookie: dev.cookies, 'X-Workspace-Id': String(workspace._id) } });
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
    assert.equal(await (await request(prefix + file.filename, { headers })).text(), contents);
  }
  const socket = io(base, { auth: { workspaceId: String(workspace._id) }, extraHeaders: { Cookie: token, Origin: base }, transports: ['websocket'], reconnection: false, timeout: 5000 });
  try {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
  } finally { socket.disconnect(); }

  await testWorkspaces({ request, db, token, workspace, dev, file, contents, base, rootUser, adminPassword });
  await testSaas({ request, db, token, workspace, base, adminPassword, testJwtSecret });
  await stop();
  // Simulate the previous release's role: startup must upgrade it without resetting its password.
  await db.collection('users').updateOne({ email: 'jacobo.monroy@tableu.io' }, { $set: { role: 'admin' } });
  // A later deployment must not reset existing administrators or remove uploads.
  await start({ DEFAULT_ADMIN_PASSWORD: 'different-bootstrap-password' });
  assert.equal((await login(adminPassword)).status, 200);
  assert.equal((await login('different-bootstrap-password')).status, 401);
  const restartResponse = await login(adminPassword);
  const restartLogin = await restartResponse.json();
  assert.equal(restartLogin.user.role, 'superAdmin');
  const restartedHeaders = { ...headers, Cookie: cookies(restartResponse) };
  assert.equal(await (await request('/api/uploads/' + file.filename, { headers: restartedHeaders })).text(), contents);
  assert.equal(await db.collection('workspaces').countDocuments({ name: 'Principal' }), 1);
  assert.equal(await db.collection('users').countDocuments({ email: 'christopher.figueroa@tableu.io' }), 0);
  await stop();
  await assert.rejects(() => start({ JWT_SECRET: '' }), /terminó durante el arranque/);
  assert.match(output, /Configura JWT_SECRET/);
  console.log('PASS salud, administradores iniciales, autenticación, permisos, adjuntos, WebSocket y conservación tras reinicio.');
} finally {
  await stop();
  await rm(uploadDir, { recursive: true, force: true });
  await client.db(database).dropDatabase();
  await client.close();
}
