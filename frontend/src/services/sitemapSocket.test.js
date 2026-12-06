import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({workspace:'area-a',sockets:[],get:vi.fn(),refresh:vi.fn()}));
vi.mock('./api',()=>({default:{get:(...args)=>state.get(...args)},getActiveWorkspace:()=>state.workspace,refreshSession:()=>state.refresh()}));
vi.mock('socket.io-client',()=>({io:vi.fn((origin,options)=>{
  const handlers={};
  const socket={auth:options.auth,options,handlers,connected:false,on:vi.fn((event,fn)=>{handlers[event]=fn;}),emit:vi.fn(),connect:vi.fn(),disconnect:vi.fn()};
  state.sockets.push(socket);return socket;
})}));
import { connectSitemapSocket,disconnectSitemapSocket } from './sitemapSocket';
beforeEach(()=>{
  state.workspace='area-a';state.sockets=[];state.get.mockReset().mockResolvedValue([{_id:'area-a',available:true}]);state.refresh.mockReset().mockResolvedValue({});
  vi.stubGlobal('window',{location:{origin:'https://tableu.example'},dispatchEvent:vi.fn()});
});
afterEach(()=>{disconnectSitemapSocket();vi.unstubAllGlobals();});
it('connects with cookies and only a workspace identifier, never a browser token',()=>{
  const socket=connectSitemapSocket();
  expect(socket.options.withCredentials).toBe(true);
  expect(socket.auth).toEqual({workspaceId:'area-a'});
});
it('renews an expired session once and rechecks workspace access before reconnecting',async()=>{
  const socket=connectSitemapSocket();
  socket.handlers['session:expired']();socket.handlers['session:expired']();
  await vi.waitFor(()=>expect(socket.connect).toHaveBeenCalledTimes(1));
  expect(state.refresh).toHaveBeenCalledTimes(1);
  expect(state.get).toHaveBeenCalledWith('/workspaces');
});
it('does not reconnect to a suspended or revoked workspace',async()=>{
  state.get.mockResolvedValue([{_id:'area-a',available:false}]);
  const socket=connectSitemapSocket();
  socket.handlers['connect_error']({data:{code:'SESSION_EXPIRED'}});
  await vi.waitFor(()=>expect(window.dispatchEvent).toHaveBeenCalled());
  expect(socket.connect).not.toHaveBeenCalled();
});
it('does not reconnect an old socket after the user switches spaces during refresh',async()=>{
  let resolve;
  state.refresh.mockImplementation(()=>new Promise(done=>{resolve=done;}));
  const previous=connectSitemapSocket();
  previous.handlers['session:expired']();
  state.workspace='area-b';connectSitemapSocket();resolve();
  await vi.waitFor(()=>expect(state.get).toHaveBeenCalled());
  expect(previous.connect).not.toHaveBeenCalled();
});
