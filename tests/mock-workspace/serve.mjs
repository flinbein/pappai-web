import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {WebSocketServer} from 'ws';
import {createWorkspace,demoSession} from './workspace.mjs';

const root = fileURLToPath(new URL('../..',import.meta.url));
const sockets = new WebSocketServer({noServer:true});
const registrations = new Map();
const matches = (filter,value) => filter === undefined || filter === true || filter === value
  || Array.isArray(filter) && filter.some(entry => matches(entry,value));
const workspace = createWorkspace((event,from,data) => {
  for (const [socket,subscriptions] of registrations) {
    const subscriptionIds = [...subscriptions.values()]
      .filter(filter => matches(filter.node,from) && matches(filter.events,event)).map(filter => filter.id);
    if (subscriptionIds.length) socket.send(JSON.stringify({
      jsonrpc:'2.0', method:'event', params:{event,from,data,subscriptionIds},
    }));
  }
});

function respond(socket,subscriptions,{id,method,params = {}}) {
  const reply = {jsonrpc:'2.0',id};
  try {
    switch (method) {
      case 'discover': reply.result = workspace.discover(); break;
      case 'help': reply.result = workspace.help(params); break;
      case 'call': reply.result = workspace.call(params); break;
      case 'me': reply.result = {id:demoSession.user}; break;
      case 'checkPermissions':
        reply.result = params.mode === 'withoutData' ? {decision:'allowed'} : {allowed:true};
        break;
      case 'subscriptions.add':
        for (const filter of params.subscriptions) subscriptions.set(filter.id,filter);
        reply.result = {};
        break;
      case 'subscriptions.delete':
        for (const id of params.ids) subscriptions.delete(id);
        reply.result = {};
        break;
      case 'subscriptions.list':
        reply.result = [...subscriptions.values()];
        break;
      default: reply.error = {code:-32601,message:'Unknown mock RPC: ' + method};
    }
  } catch (error) {
    reply.error = {code:-32000,message:error.message};
  }
  if (id !== undefined) socket.send(JSON.stringify(reply));
}

sockets.on('connection', socket => {
  const subscriptions = new Map();
  registrations.set(socket,subscriptions);
  socket.on('error', () => registrations.delete(socket));
  socket.on('close', () => registrations.delete(socket));
  socket.on('message', raw => {
    let request;
    try { request = JSON.parse(raw.toString()); }
    catch {
      socket.send(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Malformed JSON'}}));
      return;
    }
    respond(socket,subscriptions,request);
  });
});

const server = await createServer({
  root,
  server:{host:'127.0.0.1',port:5187,strictPort:true},
  plugins:[{
    name:'mock-workspace',
    configResolved(config) {
      // Requests in this server must never reach the default controller proxy.
      config.server.proxy = {};
    },
    configureServer(vite) {
      vite.middlewares.use((request,response,next) => {
        if (request.url === '/api/session') {
          response.setHeader('content-type','application/json; charset=utf-8');
          response.setHeader('cache-control','no-store');
          response.end(JSON.stringify(demoSession));
          return;
        }
        if (request.url?.startsWith('/api/') || request.url?.startsWith('/files/')) {
          response.statusCode = 404;
          response.setHeader('content-type','application/json; charset=utf-8');
          response.end(JSON.stringify({error:'This endpoint is unavailable in the mock workspace.'}));
          return;
        }
        next();
      });
      vite.httpServer.on('upgrade',(request,socket,head) => {
        const path = new URL(request.url,'http://127.0.0.1').pathname;
        if (path === '/api/ws/web') {
          sockets.handleUpgrade(request,socket,head,connection => sockets.emit('connection',connection));
        } else if (path.startsWith('/api/')) {
          socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        }
      });
    },
  }],
});

await server.listen();
server.printUrls();
