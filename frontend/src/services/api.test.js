import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { request, setActiveWorkspace } from './api';
const response = (data = {}, status = 200) => new Response(JSON.stringify(data), { status });
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => 'forged-client-token' });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => response()));
  setActiveWorkspace('area-a');
});
afterEach(() => { vi.unstubAllGlobals(); setActiveWorkspace(''); });
it('uses HttpOnly cookie credentials and never copies a token from localStorage', async () => {
  await request('/stories');
  expect(fetch).toHaveBeenCalledWith('/api/stories', expect.objectContaining({ credentials: 'include', headers: expect.objectContaining({ 'X-Workspace-Id': 'area-a' }) }));
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
});
it('an operation started in another area preserves its explicit workspace', async () => {
  setActiveWorkspace('area-b');
  await request('/sitemap', { method: 'PUT', workspaceId: 'area-a', body: { nodes: [] } });
  expect(fetch.mock.calls[0][1].headers['X-Workspace-Id']).toBe('area-a');
  expect(fetch.mock.calls[0][1].body).toBe('{"nodes":[]}');
});
it.each(['WORKSPACE_ACCESS_DENIED','WORKSPACE_UNAVAILABLE'])('refreshes workspaces after %s', async code => {
  fetch.mockImplementation(async () => response({ code, message: 'Sin acceso' }, 403));
  await expect(request('/stories')).rejects.toMatchObject({ status: 403, message: 'Sin acceso' });
  expect(window.dispatchEvent.mock.calls[0][0].type).toBe('tableu:workspace-changed');
});
it('lets the browser set the multipart boundary', async () => {
  const body = new FormData(); body.append('files', new Blob(['content']), 'test.txt');
  await request('/sitemap/upload', { method: 'POST', body, isFormData: true });
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Content-Type');
  expect(fetch.mock.calls[0][1].body).toBe(body);
});
it('shares one refresh between parallel failures and keeps the original workspace', async () => {
  let finishRefresh;
  const attempts = {};
  fetch.mockImplementation(async url => {
    if (url === '/api/auth/refresh') return new Promise(resolve => { finishRefresh = () => resolve(response()); });
    attempts[url] = (attempts[url] || 0) + 1;
    return response({}, attempts[url] === 1 ? 401 : 200);
  });
  const first = request('/stories');
  const second = request('/epics');
  await vi.waitFor(() => expect(finishRefresh).toBeTypeOf('function'));
  setActiveWorkspace('area-b');
  finishRefresh();
  await Promise.all([first,second]);
  expect(fetch.mock.calls.filter(([url]) => url === '/api/auth/refresh')).toHaveLength(1);
  for (const [url,config] of fetch.mock.calls) if (url !== '/api/auth/refresh') expect(config.headers['X-Workspace-Id']).toBe('area-a');
});
it('does not retry wrong login credentials or loop when refresh is denied', async () => {
  fetch.mockImplementation(async () => response({ message: 'Sesión no válida' }, 401));
  await expect(request('/auth/login', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockClear();
  await expect(request('/stories')).rejects.toMatchObject({ status: 401 });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/stories','/api/auth/refresh']);
  expect(window.dispatchEvent).toHaveBeenCalledTimes(1);
});
