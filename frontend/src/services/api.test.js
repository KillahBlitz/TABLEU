import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { request, setActiveWorkspace } from './api';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => 'test-token' });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
  setActiveWorkspace('area-a');
});
afterEach(() => { vi.unstubAllGlobals(); setActiveWorkspace(''); });

it('sends the session and the selected workspace with API requests', async () => {
  await request('/stories');
  expect(fetch).toHaveBeenCalledWith('/api/stories', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-token', 'X-Workspace-Id': 'area-a' }) }));
});

it('an operation started in another area keeps its explicit workspace after switching', async () => {
  setActiveWorkspace('area-b');
  await request('/sitemap', { method: 'PUT', workspaceId: 'area-a', body: { nodes: [] } });
  expect(fetch.mock.calls[0][1].headers['X-Workspace-Id']).toBe('area-a');
  expect(fetch.mock.calls[0][1].body).toBe('{"nodes":[]}');
});

it('refreshes available workspaces when access is revoked', async () => {
  fetch.mockResolvedValue(new Response(JSON.stringify({ code: 'WORKSPACE_ACCESS_DENIED', message: 'Sin acceso' }), { status: 403 }));
  await expect(request('/stories')).rejects.toMatchObject({ status: 403, message: 'Sin acceso' });
  expect(window.dispatchEvent.mock.calls[0][0].type).toBe('tableu:workspace-changed');
});

it('lets the browser set the multipart boundary for file uploads', async () => {
  const body = new FormData(); body.append('files', new Blob(['content']), 'test.txt');
  await request('/sitemap/upload', { method: 'POST', body, isFormData: true });
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Content-Type');
  expect(fetch.mock.calls[0][1].body).toBe(body);
});
