import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ObjectId } from 'mongodb';
import { io } from 'socket.io-client';

// Reuses the disposable database/server owned by test_deployment.js; never touches a real environment.
export async function testSaas({ request, db, token: rootCookies, workspace, base, adminPassword, testJwtSecret }) {
  const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const cookie = (jar, key) => jar.split('; ').find(value => value.startsWith(key + '='))?.slice(key.length + 1);
  const api = async (url, { method = 'GET', body, auth = rootCookies, space, status = 200, origin = base } = {}) => {
    const response = await request('/api' + url, { method, headers: { Origin: origin, Cookie: auth, 'Content-Type': 'application/json', ...(space ? { 'X-Workspace-Id': space } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, status, `${method} ${url}: ${JSON.stringify(data)}`);
    return { data, cookies: cookies(response), response };
  };
  const signIn = async (email, password = adminPassword) => api('/auth/login', { method: 'POST', auth: '', body: { email, password } });
  const register = (path, email, fields = {}, status = 201) => api(path, { method: 'POST', auth: '', status, body: { name: 'SaaS Test', email, password: adminPassword, ...fields } });

  const principal = String(workspace._id);
  await api('/auth/login', { method: 'POST', auth: '', status: 403, origin: 'https://attacker.invalid', body: { email: 'jacobo.monroy@tableu.io', password: adminPassword } });
  await register('/auth/register', 'no-invite@example.test', { role: 'superAdmin' }, 400);
  const owner = await register('/auth/register-owner', 'owner@example.test', { role: 'superAdmin', isAdmin: true });
  assert.equal(owner.data.user.role, 'owner');
  assert.equal(owner.data.token, undefined);
  await api('/platform/coupons', { auth: owner.cookies, status: 403 });
  await api('/workspaces', { method: 'POST', auth: owner.cookies, status: 403, body: { name: 'Unpaid bypass', accessType: 'free' } });
  const catalog = (await api('/billing/catalog', { auth: '' })).data;
  assert.equal(catalog.available, false);
  await api('/billing/checkout', { method: 'POST', auth: owner.cookies, status: 503, body: { name: 'Not paid', plan: 'monthly', requestId: crypto.randomUUID() } });

  const ownSpace = (await api('/platform/workspaces', { method: 'POST', status: 201, body: { name: 'Owner free trial', ownerEmail: owner.data.user.email, reason: 'Prueba aislada de SaaS' } })).data;
  const ownerSpaceId = String(ownSpace.workspace?._id || ownSpace._id);
  assert.match(ownerSpaceId, /^[a-f0-9]{24}$/);
  const rootId = (await api('/auth/me')).data.user._id;
  assert.ok(!(await api('/workspaces')).data.some(space => space._id === ownerSpaceId), 'Gifting a customer space does not add it to SuperAdmin workspaces');
  const platformSpace = (await api('/platform/workspaces')).data.find(space => space._id === ownerSpaceId);
  assert.ok(platformSpace, 'Administrative metadata remains visible');
  for (const response of [ownSpace, platformSpace]) for (const field of ['members', 'admins', 'memberSettings', 'createdBy']) assert.equal(response[field], undefined);
  const customerStory = (await api('/stories', { auth: owner.cookies, space: ownerSpaceId, method: 'POST', status: 201, body: { title: 'Confidential customer task' } })).data;
  for (const endpoint of ['/stories', `/stories/${customerStory._id}`, '/epics', '/sprints', '/sitemap', '/roles', '/kpis/summary', '/attendance', '/users?all=true']) {
    await api(endpoint, { space: ownerSpaceId, status: 403 });
  }
  for (const endpoint of ['members', 'invitations']) await api(`/workspaces/${ownerSpaceId}/${endpoint}`, { status: 403 });
  await api(`/workspaces/${ownerSpaceId}/invitations`, { method: 'POST', body: {}, status: 403 });
  await api(`/workspaces/${ownerSpaceId}`, { method: 'PATCH', body: { name: 'Claimed', members: [rootId] }, status: 403 });
  await api(`/workspaces/${ownerSpaceId}`, { method: 'DELETE', status: 403 });
  const form = new FormData(); form.append('files', new Blob(['Private customer file'], { type: 'text/plain' }), 'private.txt');
  const uploadResponse = await request(`/api/stories/${customerStory._id}/attachments`, { method: 'POST', headers: { Origin: base, Cookie: owner.cookies, 'X-Workspace-Id': ownerSpaceId }, body: form });
  assert.equal(uploadResponse.status, 200);
  const attachment = (await uploadResponse.json()).attachments[0];
  for (const endpoint of [`/api/stories/${customerStory._id}/attachments/${attachment._id}/file`, `/api/uploads/${attachment.filename}`, `/uploads/${attachment.filename}`]) {
    assert.equal((await request(endpoint, { headers: { Cookie: rootCookies, 'X-Workspace-Id': ownerSpaceId } })).status, 403);
  }
  const connectRoot = async allowed => {
    const socket = io(base, { auth: { workspaceId: ownerSpaceId }, extraHeaders: { Cookie: rootCookies, Origin: base }, transports: ['websocket'], reconnection: false, timeout: 3000 });
    const connected = await new Promise(resolve => { socket.once('connect', () => resolve(true)); socket.once('connect_error', () => resolve(false)); });
    assert.equal(connected, allowed);
    return socket;
  };
  (await connectRoot(false)).disconnect();
  const rootInvite = (await api(`/workspaces/${ownerSpaceId}/invitations`, { method: 'POST', auth: owner.cookies, status: 201, body: {} })).data;
  await api('/workspaces/join', { method: 'POST', body: { invitationCode: rootInvite.code } });
  assert.equal((await api('/workspaces')).data.find(space => space._id === ownerSpaceId).effectiveRole, 'member');
  await api('/stories', { space: ownerSpaceId });
  await api('/kpis/summary', { space: ownerSpaceId, status: 403 });
  await api('/epics', { space: ownerSpaceId, method: 'POST', body: { title: 'Unauthorized edit' }, status: 403 });
  const invitedSocket = await connectRoot(true);
  try {
    const denied = new Promise(resolve => invitedSocket.once('sitemap:error', resolve));
    invitedSocket.emit('sitemap:node:upsert', { id: 'unauthorized', type: 'note', content: 'Not an admin' });
    assert.equal((await denied).code, 'UNAUTHORIZED');
    await api(`/workspaces/${ownerSpaceId}/members/${rootId}`, { method: 'PATCH', auth: owner.cookies, body: { role: 'admin' } });
    await api('/kpis/summary', { space: ownerSpaceId });
    await api(`/workspaces/${ownerSpaceId}/members/${rootId}`, { method: 'DELETE', auth: owner.cookies });
    await api('/stories', { space: ownerSpaceId, status: 403 });
    (await connectRoot(false)).disconnect();
  } finally { invitedSocket.disconnect(); }
  const suspendedCustomer = (await api(`/platform/workspaces/${ownerSpaceId}`, { method: 'PATCH', body: { action: 'suspend', reason: 'Administrative test without content access' } })).data;
  assert.equal(suspendedCustomer.members, undefined);
  await api('/stories', { auth: owner.cookies, space: ownerSpaceId, status: 403 });
  await api(`/platform/workspaces/${ownerSpaceId}`, { method: 'PATCH', body: { action: 'reactivate', reason: 'Resume customer access' } });
  await api('/stories', { space: ownerSpaceId, status: 403 });
  const personalSpace = (await api('/platform/workspaces', { method: 'POST', status: 201, body: { name: 'SuperAdmin own workspace', reason: 'Internal team' } })).data;
  assert.equal((await api('/workspaces')).data.find(space => space._id === personalSpace._id).effectiveRole, 'owner');
  await api('/stories', { space: personalSpace._id });
  const deleteTarget = (await api('/platform/workspaces', { method: 'POST', status: 201, body: { name: 'Delete gift', ownerEmail: owner.data.user.email, reason: 'Administrative deletion fixture' } })).data;
  await api(`/platform/workspaces/${deleteTarget._id}`, { method: 'PATCH', auth: owner.cookies, status: 403, body: { action: 'delete', reason: 'Not platform admin' } });
  await api(`/platform/workspaces/${deleteTarget._id}`, { method: 'PATCH', body: { action: 'delete', reason: 'Requested administrative deletion' } });
  assert.equal(await db.collection('workspaces').findOne({ _id: new ObjectId(deleteTarget._id) }), null);
  assert.equal(await db.collection('platformaudits').countDocuments({ action: 'workspace.delete', targetId: new ObjectId(deleteTarget._id) }), 1);
  const invite = (await api(`/workspaces/${ownerSpaceId}/invitations`, { method: 'POST', auth: owner.cookies, status: 201, body: { maxUses: 1, expiresInDays: 7 } })).data;
  assert.match(invite.code, /^[A-Z0-9]{12}$/);
  const inviteList = (await api(`/workspaces/${ownerSpaceId}/invitations`, { auth: owner.cookies })).data.invitations;
  assert.equal(inviteList[0].codeHash, undefined);
  const member = await register('/auth/register', 'member-saas@example.test', { invitationCode: invite.code, role: 'owner', workspaceId: principal });
  assert.equal(member.data.user.role, 'member');
  assert.equal((await api('/workspaces', { auth: member.cookies })).data[0]._id, ownerSpaceId);
  await register('/auth/register', 'exhausted@example.test', { invitationCode: invite.code }, 400);
  await api('/platform/workspaces', { auth: member.cookies, status: 403 });
  await api('/billing/subscriptions', { auth: member.cookies, status: 403 });
  await api('/stories', { auth: member.cookies, space: principal, status: 403 });
  await api('/kpis/summary', { auth: member.cookies, space: ownerSpaceId, status: 403 });
  await api(`/workspaces/${ownerSpaceId}/members/${member.data.user._id}`, { method: 'PATCH', auth: owner.cookies, body: { role: 'admin' } });
  await api('/kpis/summary', { auth: member.cookies, space: ownerSpaceId });
  await api(`/users/${member.data.user._id}/role`, { method: 'PUT', auth: member.cookies, space: ownerSpaceId, status: 403, body: { role: 'superAdmin' } });
  await api(`/workspaces/${ownerSpaceId}/invitations`, { method: 'POST', auth: member.cookies, status: 403, body: {} });
  const secondSpace = (await api('/workspaces', { method: 'POST', status: 201, body: { name: 'Second team', members: [owner.data.user._id, member.data.user._id] } })).data;
  await api('/kpis/summary', { auth: member.cookies, space: secondSpace._id, status: 403 });
  await api('/kpis/summary', { auth: owner.cookies, space: secondSpace._id, status: 403 });
  await api(`/workspaces/${secondSpace._id}/members/${member.data.user._id}`, { method: 'PATCH', auth: owner.cookies, status: 403, body: { role: 'admin' } });
  await api(`/users/${member.data.user._id}/role`, { method: 'PUT', auth: owner.cookies, space: ownerSpaceId, body: { jobRole: 'DESIGN', requiredHours: 20 } });
  const inOwn = (await api('/users', { auth: owner.cookies, space: ownerSpaceId })).data.find(user => user._id === member.data.user._id);
  const inOther = (await api('/users', { space: secondSpace._id })).data.find(user => user._id === member.data.user._id);
  assert.equal(inOwn.jobRole, 'DESIGN'); assert.notEqual(inOther.jobRole, 'DESIGN');
  assert.equal(inOwn.requiredHours, 20); assert.notEqual(inOther.requiredHours, 20);
  await api(`/users/${member.data.user._id}/role`, { method: 'PUT', status: 400, body: { role: 'owner', requiredHours: -10 } });
  assert.equal((await api('/auth/me', { auth: member.cookies })).data.user.role, 'member');

  // Signed claims still cannot override the database role or bind a session to another user.
  const access = cookie(member.cookies, 'tableu_access');
  const claims = jwt.decode(access);
  const malicious = jwt.sign({ ...claims, role: 'superAdmin' }, testJwtSecret, { algorithm: 'HS256' });
  await api('/platform/coupons', { auth: `tableu_access=${malicious}`, status: 403 });
  const wrongUser = jwt.sign({ ...claims, sub: owner.data.user._id }, testJwtSecret, { algorithm: 'HS256' });
  await api('/auth/me', { auth: `tableu_access=${wrongUser}`, status: 401 });
  const wrongIssuer = jwt.sign({ ...claims, iss: 'attacker' }, testJwtSecret, { algorithm: 'HS256' });
  await api('/auth/me', { auth: `tableu_access=${wrongIssuer}`, status: 401 });
  await api('/auth/me', { auth: `tableu_access=${access.slice(0, -5)}xxxxx`, status: 401 });
  const resetSession = await signIn(member.data.user.email);
  const refreshValue = cookie(resetSession.cookies, 'tableu_refresh');
  const sid = refreshValue.split('.')[0];
  await api('/auth/refresh', { method: 'POST', status: 401, auth: `tableu_refresh=${sid}.${'0'.repeat(64)}`, body: {} });
  await api('/auth/me', { auth: resetSession.cookies });
  const rotated = await api('/auth/refresh', { method: 'POST', auth: resetSession.cookies, body: {} });
  assert.notEqual(cookie(rotated.cookies, 'tableu_refresh'), refreshValue);
  await api('/auth/refresh', { method: 'POST', auth: resetSession.cookies, body: {}, status: 401 });
  await api('/auth/me', { auth: rotated.cookies });
  await api('/auth/logout', { method: 'POST', auth: resetSession.cookies, body: {} });
  await api('/auth/me', { auth: rotated.cookies, status: 401 });
  const replay = await signIn(member.data.user.email);
  const afterRotation = await api('/auth/refresh', { method: 'POST', auth: replay.cookies, body: {} });
  await db.collection('authsessions').updateOne({ _id: new ObjectId(cookie(replay.cookies, 'tableu_refresh').split('.')[0]) }, { $set: { rotatedAt: new Date(Date.now() - 6000) } });
  await api('/auth/refresh', { method: 'POST', auth: replay.cookies, body: {}, status: 401 });
  await api('/auth/me', { auth: afterRotation.cookies, status: 401 });

  // SMTP is intentionally unconfigured: no recovery secret reaches the HTTP response or database.
  const unknown = (await api('/auth/forgot-password', { method: 'POST', auth: '', body: { email: 'missing@example.test' } })).data;
  const known = (await api('/auth/forgot-password', { method: 'POST', auth: '', body: { email: member.data.user.email } })).data;
  assert.deepEqual(unknown, known);
  assert.equal(await db.collection('passwordresets').countDocuments(), 0);
  const recovery = randomBytes(32).toString('hex');
  await db.collection('passwordresets').insertOne({ userId: new ObjectId(member.data.user._id), tokenHash: createHash('sha256').update(recovery).digest('hex'), expiresAt: new Date(Date.now() + 60000) });
  const beforeReset = await signIn(member.data.user.email);
  await api('/auth/reset-password', { method: 'POST', auth: '', body: { token: recovery, password: 'Updated-Test-Password-123!' } });
  await api('/auth/me', { auth: beforeReset.cookies, status: 401 });
  await api('/auth/refresh', { method: 'POST', auth: beforeReset.cookies, body: {}, status: 401 });
  await api('/auth/reset-password', { method: 'POST', auth: '', status: 400, body: { token: recovery, password: adminPassword } });
  const resetLogin = await signIn(member.data.user.email, 'Updated-Test-Password-123!');
  await api(`/workspaces/${ownerSpaceId}/members/${member.data.user._id}`, { method: 'PATCH', auth: owner.cookies, body: { role: 'member' } });
  await api('/kpis/summary', { auth: resetLogin.cookies, space: ownerSpaceId, status: 403 });
  await api('/auth/become-owner', { method: 'POST', auth: resetLogin.cookies, body: {} });
  await api('/kpis/summary', { auth: resetLogin.cookies, space: ownerSpaceId, status: 403 });
  assert.equal((await api('/auth/me', { auth: resetLogin.cookies })).data.user.role, 'owner');

  // Invitation retries by the same person consume one slot, even when requests race.
  const reusable = (await api(`/workspaces/${principal}/invitations`, { method: 'POST', status: 201, body: { maxUses: 5 } })).data;
  await Promise.all([1, 2].map(() => api('/workspaces/join', { method: 'POST', auth: owner.cookies, body: { invitationCode: reusable.code } })));
  const storedInvite = await db.collection('invitations').findOne({ _id: new ObjectId(reusable.invitation._id) });
  assert.equal(storedInvite.uses, 1);
  const revoked = (await api(`/workspaces/${principal}/invitations`, { method: 'POST', status: 201, body: {} })).data;
  await api(`/workspaces/${principal}/invitations/${revoked.invitation._id}`, { method: 'DELETE' });
  await register('/auth/register', 'revoked@example.test', { invitationCode: revoked.code }, 400);
  await api('/platform/coupons', { auth: '', status: 401 });
  console.log('PASS SaaS: cookies, JWT ligado a sesión, roles por espacio, invitaciones, CSRF, rotación/logout, recuperación y pagos deshabilitados sin credenciales.');
}
