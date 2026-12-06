import { expect, it } from 'vitest';
import { workspacePermissions } from './workspaceAccess';
it('an Owner has no elevated permissions in someone else’s workspace', () => {
  expect(workspacePermissions({ role:'owner' },{ effectiveRole:'member' })).toEqual({ effectiveRole:'member',isWorkspaceAdmin:false,canManageWorkspace:false });
});
it('admins can manage work only in the workspace where they are assigned', () => {
  expect(workspacePermissions({ role:'member' },{ effectiveRole:'admin' })).toMatchObject({ isWorkspaceAdmin:true,canManageWorkspace:false });
  expect(workspacePermissions({ role:'admin' },{ effectiveRole:'member' })).toMatchObject({ isWorkspaceAdmin:false });
});
it('only workspace ownership grants membership management', () => {
  expect(workspacePermissions({ role:'owner' },{ effectiveRole:'owner' }).canManageWorkspace).toBe(true);
  expect(workspacePermissions({ role:'superAdmin' },null)).toMatchObject({ effectiveRole:'member',isWorkspaceAdmin:false,canManageWorkspace:false });
  expect(workspacePermissions({ role:'superAdmin' },{ effectiveRole:'member' }).isWorkspaceAdmin).toBe(false);
  expect(workspacePermissions({ role:'superAdmin' },{ effectiveRole:'admin' })).toMatchObject({ isWorkspaceAdmin:true,canManageWorkspace:false });
  expect(workspacePermissions({ role:'superAdmin' },{ effectiveRole:'owner' }).canManageWorkspace).toBe(true);
});
it('missing workspace permissions do not fall back to global admin or owner', () => {
  expect(workspacePermissions({ role:'owner' },null).isWorkspaceAdmin).toBe(false);
  expect(workspacePermissions({ role:'admin' },{}).isWorkspaceAdmin).toBe(false);
});
