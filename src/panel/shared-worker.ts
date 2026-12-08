import { PanelConnection, RpcError, type EventFilter } from './transport';
import { TerminalHub } from '../terminal/hub';
import type { TerminalRequest } from '../terminal/protocol';
import { InstallerSockets } from './installer-hub';
import { eventRecord, subscriptionInfo, subscriptionNode, type ConsoleRecord, type ConsoleState, type ConsoleStatus } from './console-log';

type PanelRequest =
  | {type: 'panel.detach' | 'panel.logout'}
  | {type: 'panel.documentLock'; name: string}
  | {type: 'panel.window'; path:string}
  | {type: 'console.watch'|'console.unwatch'}
  | {type: 'panel.rpc'; id: number; method: string; params: unknown}
  | {type: 'panel.subscribe'; id: number; filter: EventFilter}
  | {type: 'panel.subscribeCurrent'; id: number; filter: EventFilter; connection: number}
  | {type: 'panel.watchConnection' | 'panel.unwatchConnection'}
  | {type: 'panel.unsubscribe'; id: number};
type InstallerRequest = Parameters<InstallerSockets['receive']>[0];
type Request = PanelRequest | TerminalRequest | InstallerRequest;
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
  console?:boolean;
  port: MessagePort;
  pending?: Request[];
  lifetime: AbortController;
  subscriptions: Map<number, Subscription>;
  installers: InstallerSockets;
  stopObservingConnection?: () => void;
};

const scope = globalThis as unknown as {
  name: string;
  onconnect: (event: MessageEvent) => void;
  close(): void;
};
const [user, browserSession]: [string, string] = JSON.parse(scope.name);
const clients = new Set<Client>();
let serial=0;
let connected=false;
let notifyQueued=false;
const terminals = new TerminalHub(browserSession, undefined, {
  identify:port => initiator(Array.from(clients).find(client=>client.port===port)),
  record,
  changed:changedConsoleState,
});
let panel: PanelConnection | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let stopped = false;

function initiator(client?:Client) {
  return client ? client.path==='/console' || client.path==='/rpc' ? 'console' : client.id : 'Shared worker';
}

function consoleState():ConsoleState {
  return {connected,windows:Array.from(clients).filter(client=>!client.pending).map(client=>({
    id:client.id,path:client.path,initiator:initiator(client),
    subscriptions:Array.from(client.subscriptions.values()).map(({id,filter,status})=>({id,filter,status})),
  })),terminals:terminals.consoleTerminals()};
}

function changedConsoleState() {
  if (notifyQueued || !Array.from(clients).some(client=>client.console)) return;
  notifyQueued=true;
  queueMicrotask(() => {
    notifyQueued=false;
    const state=consoleState();
    for (const client of clients) if (client.console) client.port.postMessage({type:'console.state',state});
  });
}

function record(row:ConsoleRecord) {
  for (const client of clients) if (client.console) client.port.postMessage({type:'console.record',record:row});
}

const fileOperations=new Map<string,ConsoleRecord>();
function describeRpc(method:string,params:any) {
  if (method==='call') return {type:'call' as const,node:typeof params?.node==='string'?params.node:undefined,
    info:typeof params?.method==='string'?params.method:undefined};
  if (method==='help') return {type:'help' as const,node:typeof params?.node==='string'?params.node:undefined};
  if (method==='discover') return {type:'discover' as const};
  if (method==='checkPermissions') return {type:'checkPermissions' as const,node:params?.action?.node,
    info:params?.action?.method ?? params?.action?.event};
  if (method==='files.list') return {type:'files.list' as const,info:params?.path};
  if (method==='files.start') {
    const paths=params?.paths;
    const info=typeof params?.directory==='string' ? params.directory : Array.isArray(paths) ? paths.length===1 ? paths[0] : `${paths.length} items` : undefined;
    return {type:typeof params?.operation==='string'?params.operation:'files.start',info};
  }
  if (method==='files.cancel') return {type:'files.cancel' as const,info:params?.id};
  return {type:method};
}

function operationState(value:any):ConsoleStatus|undefined {
  if (value?.state==='running' || value?.state==='conflict') return 'active';
  if (value?.state==='error') return 'error';
  if (value?.state==='done' || value?.state==='cancelled') return 'done';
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

async function checkSession(signal?: AbortSignal) {
  const response = await fetch('/api/session', {cache: 'no-store', credentials: 'same-origin', signal});
  if (!response.ok) throw Error('HTTP ' + response.status);
  const session = await response.json();
  return session.user === user && session.browserSession === browserSession;
}

function connectPanel() {
  const url = new URL('/api/ws/web', location.href);
  url.searchParams.set('browserSession', browserSession);
  let initialization='';
  const connection = new PanelConnection(() => new WebSocket(url), checkSession, () => shutdown(true),1000,{
    connection(time,status,detail) {
      if (status==='pending') initialization='initialization-'+ ++serial;
      record({id:initialization,time,initiator:'Shared worker',type:'initialization',status,
        ...(status!=='pending' && {end:Date.now()}), ...(detail!==undefined && {details:{error:detail}})});
    },
    event(event, deliveries) { record(eventRecord('event-'+ ++serial,Date.now(),event,deliveries)); },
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
  client.console=false;
  for (const id of client.subscriptions.keys()) unsubscribe(client,id,false);
  changedConsoleState();
  client.installers.dispose();
  if (!client.pending) terminals.detach(client.port);
  client.pending = undefined;
  client.port.onmessage = null;
  client.port.close();
  if (!clients.size && !stopped) idle = setTimeout(() => shutdown(false), 30_000);
}

function shutdown(expired: boolean) {
  if (stopped) return;
  stopped = true;
  clearTimeout(idle);
  panel?.stop();
  for (const client of clients) {
    if (expired) client.port.postMessage({type: 'panel.expired'});
    detach(client);
  }
  terminals.dispose();
  scope.close();
}

function dispatch(client: Client, message: Request) {
  const {port, subscriptions} = client;
  switch (message.type) {
    case 'panel.rpc': {
      const {id, method, params} = message;
      const callParams=params as any;
      const description=describeRpc(method,callParams);
      const fileOperationId=method==='files.status' && typeof callParams?.id==='string' ? callParams.id : undefined;
      const existing=fileOperationId ? fileOperations.get(fileOperationId) : undefined;
      const row:ConsoleRecord=existing ?? {id:'call-'+ ++serial,time:Date.now(),type:description.type,status:'pending',
        initiator:initiator(client),node:typeof description.node==='string'?description.node:undefined,
        info:typeof description.info==='string'?description.info:undefined,details:{input:params}};
      const isFileStatus=method==='files.status' && !!existing;
      if (!isFileStatus) record(row);
      void panel!.rpc(method, params, client.lifetime.signal).then(
        value => {
          const result=value as any;
          if (isFileStatus) {
            const state=operationState(value);
            const finished=state==='done'||state==='error';
            const updated={...row,status:state ?? row.status,...(finished?{end:Date.now()}:{}),details:{...row.details,output:value,lastStatusInput:params}};
            record(updated);
            if (finished) fileOperations.delete(fileOperationId!);
            else fileOperations.set(fileOperationId!,updated);
          } else {
            const status=method==='files.start' ? operationState(result) ?? 'done' : 'done';
            const finished=status==='done'||status==='error';
            const updated={...row,status,...(finished?{end:Date.now()}:{}),details:{...row.details,output:value}};
            record(updated);
            if (method==='files.start' && typeof result?.id==='string') {
              if (finished) fileOperations.delete(result.id);
              else fileOperations.set(result.id,updated);
            }
          }
          if (clients.has(client)) port.postMessage({type:'panel.result',id,value});
        },
        error => {
          record({...row,status:'error',end:Date.now(),details:{...row.details,error:error.message,
            ...(error instanceof RpcError && {code:error.code,data:error.data})}});
          if (fileOperationId) fileOperations.delete(fileOperationId);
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
    case 'console.watch':
      client.console=true;
      port.postMessage({type:'console.state',state:consoleState()});
      break;
    case 'console.unwatch':
      client.console=false;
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
      else if (message.type.startsWith('installer.')) client.installers.receive(message as InstallerRequest);
  }
}

async function attach(client: Client) {
  try {
    const sameSession = await checkSession(client.lifetime.signal);
    if (!clients.has(client)) return;
    if (!sameSession) return shutdown(true);
  } catch {
    if (clients.has(client)) setTimeout(() => { if (clients.has(client)) void attach(client); }, 1000);
    return;
  }
  const pending = client.pending!;
  client.pending = undefined;
  for (const message of pending) {
    if (message.type==='panel.window' || message.type==='console.watch' || message.type==='console.unwatch') dispatch(client,message);
  }
  panel ??= connectPanel();
  terminals.attach(client.port);
  for (const message of pending) {
    if (message.type!=='panel.window' && message.type!=='console.watch' && message.type!=='console.unwatch') dispatch(client,message);
  }
  changedConsoleState();
}

scope.onconnect = ({ports: [port]}) => {
  if (stopped) { port.postMessage({type: 'panel.expired'}); port.close(); return; }
  clearTimeout(idle);
  const client: Client = {
    id:'Window '+ ++serial,port, pending: [], lifetime: new AbortController(), subscriptions: new Map(),
    installers: new InstallerSockets(port, browserSession),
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
