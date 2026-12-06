import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { request, setActiveWorkspace } from './api';
import { authService } from './authService';
const response = (data = {}, status = 200) => new Response(JSON.stringify(data), { status });
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => 'forged-client-token' });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => response()));
  setActiveWorkspace('area-a');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setActiveWorkspace(''); });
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

it.each([502, 503, 504])('explains gateway %s HTML without ending the session or retrying a write', async status => {
  fetch.mockResolvedValue(new Response('<html>Gateway failure</html>', { status }));
  await expect(request('/auth/register-owner', { method: 'POST', body: {} }))
    .rejects.toMatchObject({ status, message: expect.stringContaining('no está disponible temporalmente') });
  expect(window.dispatchEvent).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});

const untilAborted = signal => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});

it.each(['headers', 'body'])('bounds a stalled identity response (%s) and allows a later retry', async stage => {
  vi.useFakeTimers();
  fetch.mockImplementationOnce(async (_url, { signal }) => {
    if (stage === 'headers') return untilAborted(signal);
    return { ok: true, status: 200, json: () => untilAborted(signal) };
  });
  const failure = expect(authService.getMe()).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
  await vi.advanceTimersByTimeAsync(10000);
  await failure;
  expect(window.dispatchEvent).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  fetch.mockResolvedValueOnce(response({ user: { _id: 'owner-1' } }));
  await expect(authService.getMe()).resolves.toMatchObject({ user: { _id: 'owner-1' } });
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['gateway', 'network', 'timeout'])('does not expire identity when refresh fails due to %s', async failure => {
  vi.useFakeTimers();
  fetch.mockResolvedValueOnce(response({}, 401)).mockImplementationOnce(async (_url, { signal }) => {
    if (failure === 'gateway') return response({}, 503);
    if (failure === 'network') throw new TypeError('Failed to fetch');
    return untilAborted(signal);
  });
  const pending = expect(authService.getMe()).rejects.toMatchObject(
    failure === 'gateway' ? { status: 503 } : { code: failure === 'timeout' ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR' },
  );
  await vi.advanceTimersByTimeAsync(10000);
  await pending;
  expect(window.dispatchEvent).not.toHaveBeenCalled();
  // A failed shared refresh is cleared, so a new attempt can recover.
  fetch.mockResolvedValueOnce(response({}, 401))
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response({ user: { _id: 'owner-1' } }));
  await expect(authService.getMe()).resolves.toMatchObject({ user: { _id: 'owner-1' } });
  expect(vi.getTimerCount()).toBe(0);
});

it('honors caller cancellation without converting it to a timeout or signing out', async () => {
  const controller = new AbortController();
  fetch.mockImplementationOnce(async (_url, { signal }) => untilAborted(signal));
  const pending = expect(authService.getMe({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  await pending;
  expect(window.dispatchEvent).not.toHaveBeenCalled();
});
