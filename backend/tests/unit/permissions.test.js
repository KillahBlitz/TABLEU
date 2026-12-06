import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessWorkspace, effectiveWorkspaceRole, workspaceAvailable, workspaceFilter } from '../../src/middlewares/workspaceMiddleware.js';
import { requireAdmin, requireSuperAdmin } from '../../src/middlewares/roleMiddleware.js';

const workspace = { _id: 'area-a', ownerId: 'owner-a', members: ['admin-a', 'member', 'owner-b'], admins: ['admin-a'], deleting: false, status: 'active', accessType: 'free' };
test('owners and admins derive privileges from each workspace rather than their global account role', () => {
  assert.equal(effectiveWorkspaceRole({ _id: 'owner-a', role: 'owner' }, workspace), 'owner');
  assert.equal(effectiveWorkspaceRole({ _id: 'owner-b', role: 'owner' }, workspace), 'member');
  assert.equal(effectiveWorkspaceRole({ _id: 'admin-a', role: 'member' }, workspace), 'admin');
  assert.equal(effectiveWorkspaceRole({ _id: 'outsider', role: 'admin' }, workspace), null);
  assert.equal(effectiveWorkspaceRole({ _id: 'member', role: 'admin' }, workspace), 'member');
});
test('workspace access requires membership and valid entitlement, including for superAdmin', () => {
  const member = { _id: 'member', role: 'member' };
  assert.equal(canAccessWorkspace(member, workspace), true);
  for (const blocked of [{ ...workspace, status: 'suspended' }, { ...workspace, accessType: 'subscription' }]) {
    assert.equal(canAccessWorkspace(member, blocked), false);
    assert.equal(canAccessWorkspace({ _id: 'root', role: 'superAdmin' }, blocked), false);
    assert.equal(canAccessWorkspace({ _id: 'member', role: 'superAdmin' }, blocked), false);
  }
  assert.equal(canAccessWorkspace({ _id: 'root', role: 'superAdmin' }, { ...workspace, deleting: true }), false);
  assert.equal(canAccessWorkspace({ ...member, disabled: true }, workspace), false);
  assert.equal(workspaceAvailable({ ...workspace, accessType: 'subscription', trialUntil: new Date(2000) }, 1000), true);
  assert.equal(workspaceAvailable({ ...workspace, accessType: 'subscription', paidUntil: new Date(1000) }, 1000), false);
});
test('platform role and gifting a workspace do not confer content or membership privileges', () => {
  const root = { _id: 'root', role: 'superAdmin' };
  assert.equal(effectiveWorkspaceRole(root, { ...workspace, createdBy: 'root' }), null);
  assert.equal(canAccessWorkspace(root, workspace), false);
  assert.equal(effectiveWorkspaceRole(root, { ...workspace, members: ['root'] }), 'member');
  assert.equal(effectiveWorkspaceRole(root, { ...workspace, members: ['root'], admins: ['root'] }), 'admin');
  assert.equal(effectiveWorkspaceRole(root, { ...workspace, ownerId: 'root' }), 'owner');
});
test('the caller cannot override the workspace filter', () => {
  assert.deepEqual(workspaceFilter({ workspace: { _id: 'allowed' } }, { workspaceId: 'foreign', status: 'todo' }), { workspaceId: 'allowed', status: 'todo' });
  assert.throws(() => workspaceFilter({}), /Área de trabajo requerida/);
});
test('administrator guards require a selected workspace; only superAdmin receives platform privileges', () => {
  for (const [_id, role, allowed] of [['admin-a', 'member', true], ['owner-a', 'owner', true], ['owner-b', 'owner', false], ['member', 'admin', false], ['root', 'superAdmin', false], ['admin-a', 'superAdmin', true]]) {
    let passed = false, status;
    const res = { status(value) { status = value; return this; }, json() {} };
    requireAdmin({ user: { _id, role }, workspace }, res, () => { passed = true; });
    assert.equal(passed, allowed);
    if (!passed) assert.equal(status, 403);
    passed = false;
    requireSuperAdmin({ user: { _id, role } }, res, () => { passed = true; });
    assert.equal(passed, role === 'superAdmin');
  }
});
