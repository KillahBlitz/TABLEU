import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

// Called by test_deployment.js, using its disposable database and uploads directory.
export async function testWorkspaces({ request, db, token, workspace, dev, file, contents, base, rootUser, adminPassword }) {
  const principal = String(workspace._id);
  const headers = (auth = token, area = principal) => ({ Authorization: `Bearer ${auth}`, 'X-Workspace-Id': area, 'Content-Type': 'application/json' });
  const call = async (url, { method = 'GET', body, auth = token, area = principal, status = 200 } = {}) => {
    const response = await request('/api' + url, { method, headers: headers(auth, area), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${url}: ${JSON.stringify(result)}`);
    return result;
  };
  const register = async email => call('/auth/register', { method: 'POST', status: 201, body: { name: email, email, password: adminPassword, role: 'superAdmin' } });
  const admin = await register('area-admin@example.test');
  assert.equal(admin.user.role, 'developer', 'Public registration cannot choose privileged roles');
  await call(`/users/${admin.user._id}/role`, { method: 'PUT', body: { role: 'admin' } });
  const outsider = await register('outsider@example.test');
  assert.deepEqual(await call('/workspaces', { auth: outsider.token }), []);
  const a = await call('/workspaces', { method: 'POST', status: 201, body: { name: 'Area A', members: [dev.user._id, admin.user._id] } });
  const b = await call('/workspaces', { method: 'POST', status: 201, body: { name: 'Area B', members: [] } });
  assert.deepEqual((await call('/workspaces', { auth: admin.token })).map(w => w._id), [a._id]);
  assert.deepEqual((await call('/workspaces', { auth: dev.token })).map(w => w._id), [a._id]);
  for (const auth of [admin.token, dev.token]) {
    await call('/workspaces', { method: 'POST', auth, status: 403, body: { name: 'Forbidden', members: [] } });
    await call(`/workspaces/${a._id}`, { method: 'PUT', auth, status: 403, body: { name: 'Forbidden', members: [] } });
    await call(`/workspaces/${a._id}`, { method: 'DELETE', auth, status: 403 });
    for (const endpoint of ['/stories', '/epics', '/sprints', '/sitemap', '/kpis/summary', '/attendance', '/users?all=true']) {
      await call(endpoint, { auth, area: b._id, status: 403 });
    }
  }
  await call('/stories', { area: '', status: 400 });
  await call(`/users/${admin.user._id}/role`, { method: 'PUT', auth: admin.token, area: a._id, status: 403, body: { role: 'superAdmin' } });
  await call(`/users/${dev.user._id}/role`, { method: 'PUT', auth: admin.token, area: a._id, status: 403, body: { role: 'superAdmin' } });
  await call(`/users/${outsider.user._id}/role`, { method: 'PUT', auth: admin.token, area: a._id, status: 404, body: { role: 'admin' } });
  await call(`/users/${rootUser._id}/role`, { method: 'PUT', status: 400, body: { role: 'admin' } });
  const team = await call('/users?all=true', { auth: admin.token, area: a._id });
  assert.ok(!team.some(user => user._id === outsider.user._id));
  const epic = await call('/epics', { method: 'POST', auth: admin.token, area: a._id, status: 201, body: { title: 'Epic A' } });
  const sprint = await call('/sprints', { method: 'POST', auth: admin.token, area: a._id, status: 201, body: { name: 'Sprint A', startDate: '2026-12-01', endDate: '2026-12-15' } });
  const story = await call('/stories', { method: 'POST', auth: admin.token, area: a._id, status: 201, body: { title: 'Story A', epicId: epic._id, sprintId: sprint._id, assignedTo: dev.user._id, workspaceId: b._id } });
  assert.equal(story.workspaceId, a._id, 'Client cannot replace the authorized workspace');
  assert.equal((await call('/stories', { auth: dev.token, area: a._id })).length, 1);
  assert.deepEqual(await call('/stories', { area: b._id }), []);
  assert.equal((await call('/kpis/summary', { auth: admin.token, area: a._id })).totalStories, 1);
  assert.equal((await call('/kpis/summary', { area: b._id })).totalStories, 0);
  for (const method of ['GET', 'PUT', 'DELETE']) {
    await call(`/stories/${story._id}`, { method, area: b._id, status: 404, ...(method === 'PUT' ? { body: { title: 'Invalid' } } : {}) });
  }
  for (const [endpoint, id] of [['epics', epic._id], ['sprints', sprint._id]]) {
    await call(`/${endpoint}/${id}`, { method: 'PUT', area: b._id, status: 404, body: { title: 'Invalid' } });
    await call(`/${endpoint}/${id}`, { method: 'DELETE', area: b._id, status: 404 });
  }
  for (const reference of [{ epicId: epic._id }, { sprintId: sprint._id }, { assignedTo: dev.user._id }]) {
    await call('/stories', { method: 'POST', area: b._id, status: 400, body: { title: 'Foreign reference', ...reference } });
  }
  await call(`/stories/${story._id}/status`, { method: 'PUT', auth: dev.token, area: a._id, body: { status: 'in_progress' } });
  await call('/sitemap', { method: 'PUT', auth: admin.token, area: a._id, body: { nodes: [{ id: 'screen-a', type: 'note', content: 'Private A' }] } });
  assert.deepEqual((await call('/sitemap', { area: b._id })).nodes, []);
  await call('/sitemap', { method: 'PUT', auth: dev.token, area: a._id, status: 403, body: { nodes: [] } });
  const date = '2026-12-01';
  await call('/attendance', { method: 'POST', auth: admin.token, area: a._id, body: { userId: dev.user._id, date, status: 'present' } });
  await call('/attendance', { method: 'POST', area: b._id, status: 400, body: { userId: dev.user._id, date, status: 'absent' } });
  await call('/attendance', { method: 'POST', area: b._id, body: { userId: rootUser._id, date, status: 'absent' } });
  await call('/attendance/bulk', { method: 'POST', area: a._id, body: { records: [{ userId: rootUser._id, date, status: 'present' }] } });
  assert.equal((await call(`/attendance?date=${date}`, { area: b._id })).find(record => record.userId === rootUser._id).status, 'absent');
  for (const prefix of ['/api/uploads/', '/uploads/', '/api/sitemap/image/']) {
    assert.equal((await request(prefix + file.filename)).status, 401);
    assert.equal((await request(prefix + file.filename, { headers: headers(token, a._id) })).status, 404);
    assert.equal(await (await request(prefix + file.filename, { headers: headers() })).text(), contents);
  }
  const form = new FormData(); form.append('files', new Blob(['attachment A'], { type: 'text/plain' }), 'a.txt');
  const attachmentResponse = await request(`/api/stories/${story._id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${dev.token}`, 'X-Workspace-Id': a._id }, body: form });
  assert.equal(attachmentResponse.status, 200);
  const attachment = (await attachmentResponse.json()).attachments[0];
  const attachmentPath = `/api/stories/${story._id}/attachments/${attachment._id}/file`;
  assert.equal((await request(attachmentPath)).status, 401);
  assert.equal((await request(attachmentPath, { headers: headers(token, b._id) })).status, 404);
  assert.equal(await (await request(attachmentPath, { headers: headers(dev.token, a._id) })).text(), 'attachment A');

  const sockets = [];
  const connect = async (auth, area, allowed = true) => {
    const socket = io(base, { auth: { token: auth, workspaceId: area }, transports: ['websocket'], reconnection: false, timeout: 3000 });
    sockets.push(socket);
    const result = await new Promise(resolve => { socket.once('connect', () => resolve(true)); socket.once('connect_error', () => resolve(false)); });
    assert.equal(result, allowed, 'Socket must enforce area membership');
    return socket;
  };
  try {
    await connect(undefined, a._id, false);
    await connect(admin.token, b._id, false);
    const adminSocket = await connect(admin.token, a._id);
    const devSocket = await connect(dev.token, a._id);
    const otherSocket = await connect(token, b._id);
    let leaked = false;
    otherSocket.on('sitemap:node:upsert', () => { leaked = true; });
    const received = new Promise(resolve => devSocket.once('sitemap:node:upsert', resolve));
    adminSocket.emit('sitemap:node:upsert', { id: 'live-a', type: 'note', content: 'A only' });
    assert.equal((await Promise.race([received, new Promise((_, reject) => setTimeout(() => reject(new Error('Socket event missing')), 3000))])).content, 'A only');
    const forbidden = new Promise(resolve => devSocket.once('sitemap:error', resolve));
    devSocket.emit('sitemap:node:upsert', { id: 'forbidden', type: 'note' });
    assert.equal((await forbidden).code, 'UNAUTHORIZED');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(leaked, false);
    assert.deepEqual((await call('/sitemap', { area: b._id })).nodes, []);
    const disconnected = new Promise(resolve => devSocket.once('disconnect', resolve));
    await call(`/workspaces/${a._id}`, { method: 'PUT', body: { name: 'Area A', members: [admin.user._id] } });
    await disconnected;
    await call('/stories', { auth: dev.token, area: a._id, status: 403 });
    await connect(dev.token, a._id, false);
    await call(`/workspaces/${a._id}`, { method: 'PUT', body: { name: 'Area A', members: [admin.user._id, dev.user._id] } });
    const reconnectedAdmin = await connect(admin.token, a._id);
    const demoted = new Promise(resolve => reconnectedAdmin.once('disconnect', resolve));
    await call(`/users/${admin.user._id}/role`, { method: 'PUT', body: { role: 'developer' } });
    await demoted;
    await call('/epics', { method: 'POST', auth: admin.token, area: a._id, status: 403, body: { title: 'Forbidden' } });
  } finally { sockets.forEach(socket => socket.disconnect()); }

  await call(`/workspaces/${a._id}`, { method: 'DELETE' });
  for (const collection of ['stories', 'epics', 'sprints', 'sitemaps', 'attendances', 'uploads']) {
    assert.equal(await db.collection(collection).countDocuments({ workspaceId: new (workspace._id.constructor)(a._id) }), 0, collection);
  }
  await call('/stories', { area: a._id, status: 403 });
  assert.equal(await (await request('/api/uploads/' + file.filename, { headers: headers() })).text(), contents);
  assert.equal((await call('/stories', { area: principal })).length, 1, 'Existing data survives deleting another area');
  assert.equal((await call('/workspaces')).length, 2);
  console.log('PASS migración, superAdmin/admin/developer, aislamiento, referencias, adjuntos, sockets, revocación y eliminación de áreas.');
}
