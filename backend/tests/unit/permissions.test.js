import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessWorkspace, workspaceFilter } from '../../src/middlewares/workspaceMiddleware.js';
import { requireAdmin, requireSuperAdmin } from '../../src/middlewares/roleMiddleware.js';

test('admins and developers require assignment; superAdmin can access every active area', () => {
  const area = { _id: 'area-a', members: ['assigned'], deleting: false };
  for (const role of ['admin', 'developer']) {
    assert.equal(canAccessWorkspace({ _id: 'assigned', role }, area), true);
    assert.equal(canAccessWorkspace({ _id: 'outsider', role }, area), false);
  }
  assert.equal(canAccessWorkspace({ _id: 'root', role: 'superAdmin' }, area), true);
  assert.equal(canAccessWorkspace(null, area), false);
  assert.equal(canAccessWorkspace({ _id: 'root', role: 'superAdmin' }, { ...area, deleting: true }), false);
});

test('the caller cannot override the workspace filter', () => {
  assert.deepEqual(workspaceFilter({ workspace: { _id: 'allowed' } }, { workspaceId: 'foreign', status: 'todo' }), { workspaceId: 'allowed', status: 'todo' });
  assert.throws(() => workspaceFilter({}), /Área de trabajo requerida/);
});

test('workspace administration is reserved to superAdmin; app administration accepts both admin roles', () => {
  for (const [guard, allowed] of [[requireAdmin, ['admin', 'superAdmin']], [requireSuperAdmin, ['superAdmin']]]) {
    for (const role of ['developer', 'admin', 'superAdmin', undefined]) {
      let passed = false, status;
      const res = { status(value) { status = value; return this; }, json() {} };
      guard({ user: role ? { role } : null }, res, () => { passed = true; });
      assert.equal(passed, allowed.includes(role));
      if (!passed) assert.equal(status, 403);
    }
  }
});
