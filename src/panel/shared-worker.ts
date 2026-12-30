// The shared worker of one identity: one web socket (/api/ws/web?as=ID) shared by every tab that acts as that
// identity, and the terminals those tabs opened (they survive reloads and work across tabs and picture-in-picture).
// Diagnostics go to the debug console page over the BroadcastChannel `pappai-debug`.
import { PanelConnection, RpcError, type EventFilter } from './transport';
import { TerminalHub } from '../terminal/hub';
import type { TerminalRequest } from '../terminal/protocol';
import { consoleChannel, eventRecord, subscriptionInfo, subscriptionNode, type ConsoleMessage, type ConsoleRecord, type ConsoleState, type ConsoleStatus } from './console-log';
import { identityUsable, prelude, readWorkerName, socketUrl } from './connection-key';
import { methodDeps, openMethod } from '../terminal/method-deps';

type PanelRequest =
  | {type: 'panel.detach' | 'panel.logout' | 'panel.wake'}
  | {type: 'panel.documentLock'; name: string}
  | {type: 'panel.window'; path:string}
  | {type: 'panel.rpc'; id: number; method: string; params: unknown}
  | {type: 'panel.subscribe'; id: number; filter: EventFilter}
  | {type: 'panel.subscribeCurrent'; id: number; filter: EventFilter; connection: number}
  | {type: 'panel.watchConnection' | 'panel.unwatchConnection'}
  | {type: 'panel.unsubscribe'; id: number};
type Request = PanelRequest | TerminalRequest;
type Subscription = {
  id:string;
  recordId:string;
  filter:EventFilter;
  start:number;
  added?:number;
  creationEnd?:number;
  removing?:boolean;
  removalAttempted?:boolean;
  status:'pending'|'active'|'error';
  unsubscribe?:(removed?:(error?:Error)=>void)=>void;
};
type Client = {
  id:string;
  path?:string;
  port: MessagePort;
  pending?: Request[];
  lifetime: AbortController;
  subscriptions: Map<number, Subscription>;
  stopObservingConnection?: () => void;
};

const scope = globalThis as unknown as {
  name: string;
  onconnect: (event: MessageEvent) => void;
  close(): void;
};
const key = readWorkerName(scope.name);
if (!key) throw Error('Unknown shared worker name');
// The identity the connection acts as: the node an owner switched to, or the chosen identity.
const identity = key.actingAs ?? key.identity;
const worker = crypto.randomUUID();
const clients = new Set<Client>();
let serial=0;
let connected=false;
let notifyQueued=false;
// The console page pings every few seconds; without a recent ping nothing is broadcast.
let watchedUntil=0;
const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(consoleChannel);
// Method terminals whose programs may ask for files, by the ID of their call.
const transferListeners = new Map<number, (frame: object) => void>();
const terminals = new TerminalHub(key, undefined, {
  identify:port => initiator(Array.from(clients).find(client=>client.port===port)),
  record,
  changed:changedConsoleState,
  // A method terminal calls on this worker's connection and opens its stream sockets as the same identity.
  method:(command, download) => openMethod(command, methodDeps(key, (method, params, signal) => {
    panel ??= connectPanel();
    return panel.rpcWithId(method, params, signal);
  }, download, (call, frame) => {
    transferListeners.set(call, frame);
    return () => { transferListeners.delete(call); };
  })) as unknown as WebSocket,
});
let panel: PanelConnection | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let stopped = false;

function initiator(client?:Client) {
  return client ? client.path==='/console' ? 'console' : client.id : 'Shared worker';
}

function broadcast(message:ConsoleMessage) {
  if (!channel || Date.now() > watchedUntil) return;
  channel.postMessage(message);
}

function consoleState():ConsoleState {
  return {worker,identity:key!.identity,...(key!.actingAs && {actingAs:key!.actingAs}),connected,
    windows:Array.from(clients).filter(client=>!client.pending).map(client=>({
      id:client.id,path:client.path,initiator:initiator(client),identity,
      subscriptions:Array.from(client.subscriptions.values()).map(({id,filter,status})=>({id,filter,status})),
    })),terminals:terminals.consoleTerminals()};
}

if (channel) channel.onmessage = ({data}:MessageEvent<ConsoleMessage>) => {
  if (data?.type !== 'console.ping' || stopped) return;
  watchedUntil = Date.now() + 15_000;
  channel.postMessage({type:'console.state',state:consoleState()});
};

function changedConsoleState() {
  if (notifyQueued || Date.now() > watchedUntil) return;
  notifyQueued=true;
  queueMicrotask(() => {
    notifyQueued=false;
    broadcast({type:'console.state',state:consoleState()});
  });
}

function record(row:ConsoleRecord) {
  // Record IDs are unique per worker; the console merges several workers.
  broadcast({type:'console.record',record:{...row,id:worker+':'+row.id,identity}});
}

const fileBatches=new Map<string,ConsoleRecord>();
function describeRpc(method:string,params:any) {
  if (method==='call') return {type:'call' as const,node:typeof params?.node==='string'?params.node:undefined,
    info:typeof params?.method==='string'?params.method:undefined};
  if (method==='help') return {type:'help' as const,node:typeof params?.node==='string'?params.node:undefined};
  if (method==='discover') return {type:'discover' as const,node:typeof params?.node==='string'?params.node:undefined};
  if (method==='checkPermissions') return {type:'checkPermissions' as const,node:params?.action?.node,
    info:params?.action?.method ?? params?.action?.event ?? params?.action?.path};
  if (method.startsWith('files.')) {
    const info=typeof params?.path==='string' ? params.path : typeof params?.op==='string' ? params.op
      : typeof params?.id==='string' ? params.id : typeof params?.planId==='string' ? params.planId : undefined;
    return {type:method,info};
  }
  return {type:method};
}

function subscriptionRecord(client:Client, binding:Subscription, status:ConsoleStatus, details:Record<string,unknown>={}) {
  record({id:binding.recordId,time:binding.start,initiator:initiator(client),type:'subscription',
    node:subscriptionNode(binding.filter),info:subscriptionInfo(binding.filter),status,...(status==='done'||status==='error' ? {end:Date.now()} : {}),
    details:{filter:binding.filter,subscriptionId:binding.id,createdAt:binding.start,
      ...(binding.added!==undefined && {acknowledgedAt:binding.added}),
      ...(binding.creationEnd!==undefined && {creationDuration:binding.creationEnd-binding.start}),...details}});
}

function unsubscribe(client:Client,id:number, missing=true) {
  const binding=client.subscriptions.get(id);
  const started=Date.now();
  if (!binding) {
    if (missing) record({id:'subscription-'+ ++serial,time:started,end:started,initiator:initiator(client),
      type:'subscription',info:String(id),status:'error',details:{error:'No such local subscription'}});
    return;
  }
  if (binding.removing) return;
  binding.removing=true;
  binding.removalAttempted=true;
  subscriptionRecord(client,binding,'pending',{removalStartedAt:started});
  binding.unsubscribe?.(error=>{
    const removed=Date.now();
    binding.removing=false;
    if (!error && client.subscriptions.get(id)===binding) client.subscriptions.delete(id);
    subscriptionRecord(client,binding,error ? 'error' : 'done',{
      removalStartedAt:started,removedAt:removed,removalDuration:removed-started,
      ...(binding.added!==undefined && !error && {activeDuration:started-binding.added}),
      ...(error && {error:error.message}),
    });
    changedConsoleState();
  });
  changedConsoleState();
}

function connectPanel() {
  let initialization='';
  const connection = new PanelConnection({
    open: () => new WebSocket(socketUrl(key!, location.href)),
    verify: () => identityUsable(key!),
    onExpired: () => shutdown(true),
    prelude: prelude(key!),
    notification(method, params) {
      if (method==='terminal.transfer') {
        const {request, ...frame}=params as {request:number};
        transferListeners.get(request)?.(frame);
        return;
      }
      if (method==='$.files.batch.done' || method==='$.files.batch.progress') {
        const id=(params as any)?.id;
        const row=typeof id==='string' ? fileBatches.get(id) : undefined;
        if (row) {
          const done=method==='$.files.batch.done';
          const updated:ConsoleRecord={...row,status:done ? ((params as any).failed?.length ? 'error' : 'done') : 'active',
            ...(done && {end:Date.now()}),details:{...row.details,[done ? 'done' : 'progress']:params}};
          if (done) fileBatches.delete(id); else fileBatches.set(id,updated);
          record(updated);
        }
      } else record({id:'notification-'+ ++serial,time:Date.now(),end:Date.now(),initiator:'Shared worker',type:'notification',
        node:(params as any)?.from,info:method==='$.event' ? (params as any)?.name : method,status:'done',details:{data:params}});
      for (const client of clients) if (!client.pending) client.port.postMessage({type:'panel.notification',method,params});
    },
    trace: {
      connection(time,status,detail) {
        if (status==='pending') initialization='initialization-'+ ++serial;
        record({id:initialization,time,initiator:'Shared worker',type:'initialization',status,
          ...(status!=='pending' && {end:Date.now()}), ...(detail!==undefined && {details:{error:detail}})});
      },
      event(event, deliveries) { record(eventRecord('event-'+ ++serial,Date.now(),event,deliveries)); },
    },
  });
  connection.observeConnection(value=>{
    connected=value!==null;
    if (!connected) {
      for (const client of clients) for (const [id,subscription] of client.subscriptions) {
        if (subscription.removalAttempted) client.subscriptions.delete(id);
        else if (subscription.status==='active') subscription.status='pending';
      }
    }
    changedConsoleState();
  });
  return connection;
}

function detach(client: Client) {
  if (!clients.delete(client)) return;
  client.lifetime.abort();
  client.stopObservingConnection?.();
  for (const id of client.subscriptions.keys()) unsubscribe(client,id,false);
  changedConsoleState();
  if (!client.pending) terminals.detach(client.port);
  client.pending = undefined;
  client.port.onmessage = null;
  client.port.close();
  if (!clients.size && !stopped) idle = setTimeout(() => shutdown(false), 30_000);
}

function shutdown(expired: boolean, reason?: string) {
  if (stopped) return;
  stopped = true;
  clearTimeout(idle);
  panel?.stop();
  for (const client of clients) {
    if (expired) client.port.postMessage({type: 'panel.expired', reason});
    detach(client);
  }
  terminals.dispose();
  broadcast({type:'console.closed',worker});
  channel?.close();
  scope.close();
}

function dispatch(client: Client, message: Request) {
  const {port, subscriptions} = client;
  switch (message.type) {
    case 'panel.rpc': {
      const {id, method, params} = message;
      const description=describeRpc(method,params as any);
      const row:ConsoleRecord={id:'call-'+ ++serial,time:Date.now(),type:description.type,status:'pending',
        initiator:initiator(client),node:typeof description.node==='string'?description.node:undefined,
        info:typeof description.info==='string'?description.info:undefined,details:{input:params}};
      record(row);
      void panel!.rpc(method, params, client.lifetime.signal).then(
        value => {
          const result=value as any;
          // A started batch runs on; its notifications finish the row.
          const batch=method==='files.batch.start' && typeof result?.id==='string' && !result.uploads;
          const updated:ConsoleRecord={...row,status:batch ? 'active' : 'done',...(batch ? {} : {end:Date.now()}),details:{...row.details,output:value}};
          record(updated);
          if (batch) fileBatches.set(result.id,updated);
          if (clients.has(client)) port.postMessage({type:'panel.result',id,value});
        },
        error => {
          record({...row,status:'error',end:Date.now(),details:{...row.details,error:error.message,
            ...(error instanceof RpcError && {code:error.code,data:error.data})}});
          if (!clients.has(client)) return;
          port.postMessage({type: 'panel.result', id, error: String(error.message),
            ...(error instanceof RpcError && {errorCode: error.code, errorData: error.data})});
        },
      );
      break;
    }
    case 'panel.window':
      if (typeof message.path==='string') {
        client.path=message.path;
        changedConsoleState();
      }
      break;
    case 'panel.wake':
      panel!.wake();
      terminals.wake();
      break;
    case 'panel.watchConnection':
      client.stopObservingConnection ??= panel!.observeConnection(connection =>
        port.postMessage({type:'panel.connection', connection}));
      break;
    case 'panel.unwatchConnection':
      client.stopObservingConnection?.();
      client.stopObservingConnection = undefined;
      break;
    case 'panel.subscribe':
    case 'panel.subscribeCurrent': {
      const {id, filter} = message;
      if (subscriptions.has(id)) unsubscribe(client,id);
      const binding:Subscription={id:String(id),recordId:'subscription-'+ ++serial,
        start:Date.now(),filter,status:'pending'};
      subscriptions.set(id,binding);
      subscriptionRecord(client,binding,'pending');
      binding.unsubscribe=panel!.subscribe(filter,
        event => port.postMessage({type:'panel.event',id,event}),
        () => {
          binding.added ??= Date.now();
          binding.creationEnd ??= binding.added;
          binding.status='active';
          subscriptionRecord(client,binding,'active');
          changedConsoleState();
          port.postMessage({type:'panel.ready',id});
        },
        error => {
          binding.status='error';
          binding.creationEnd ??= Date.now();
          subscriptionRecord(client,binding,'error',{error:error.message});
          changedConsoleState();
          port.postMessage({type:'panel.error',id,error:error.message});
        },
        message.type === 'panel.subscribeCurrent' ? message.connection : undefined,
        {
          registering(serverId) {
            binding.id=serverId;
            binding.status='pending';
            subscriptionRecord(client,binding,'pending');
            changedConsoleState();
          },
          delivery:()=>({window:client.id,initiator:initiator(client),subscription:binding.id}),
        },
      );
      changedConsoleState();
      break;
    }
    case 'panel.unsubscribe':
      unsubscribe(client,message.id);
      break;
    default:
      if (message.type.startsWith('terminal.')) terminals.receive(port, message as TerminalRequest);
  }
}

async function attach(client: Client) {
  try {
    const usable = await identityUsable(key!, client.lifetime.signal);
    if (!clients.has(client)) return;
    if (!usable) return shutdown(true);
  } catch {
    if (clients.has(client)) setTimeout(() => { if (clients.has(client)) void attach(client); }, 1000);
    return;
  }
  const pending = client.pending!;
  client.pending = undefined;
  for (const message of pending) if (message.type==='panel.window') dispatch(client,message);
  panel ??= connectPanel();
  terminals.attach(client.port);
  for (const message of pending) if (message.type!=='panel.window') dispatch(client,message);
  changedConsoleState();
}

scope.onconnect = ({ports: [port]}) => {
  if (stopped) { port.postMessage({type: 'panel.expired'}); port.close(); return; }
  clearTimeout(idle);
  const client: Client = {
    id:'Window '+ ++serial,port, pending: [], lifetime: new AbortController(), subscriptions: new Map(),
  };
  clients.add(client);
  port.onmessage = ({data}: MessageEvent<Request>) => {
    if (data.type === 'panel.detach') detach(client);
    else if (data.type === 'panel.logout') shutdown(true);
    else if (data.type === 'panel.documentLock' && navigator.locks) {
      void navigator.locks.request(data.name, {signal: client.lifetime.signal}, () => detach(client))
        .catch(error => { if (!client.lifetime.signal.aborted) console.warn('Document lock unavailable.', error); });
    }
    else if (client.pending) client.pending.push(data);
    else dispatch(client, data);
  };
  port.addEventListener('close', () => detach(client), {once: true});
  port.start();
  void attach(client);
};
