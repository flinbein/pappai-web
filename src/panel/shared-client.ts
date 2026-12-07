import { RpcError, type EventFilter, type PanelConnection, type PappaiEvent } from './transport';

import type { ConsoleMessage } from './console-log';

type Listener = {
  receive: (event: PappaiEvent) => void;
  ready?: () => void;
  error?: (error: Error) => void;
};

let terminalPort: MessagePort | undefined;
export const activeTerminalPort = () => terminalPort;
let terminalWindowPort: (() => MessagePort) | undefined;
export const connectTerminalWindow = () => terminalWindowPort?.();

// Older workers request this page's unique document lock. Its pending
// clientId identifies the live worker across reloads and browser tabs.
const legacyWorkerLookup = new WeakMap<MessagePort, () => Promise<string | undefined>>();
export function legacyTerminalWorkerId(port: MessagePort) {
  return legacyWorkerLookup.get(port)?.() ?? Promise.resolve(undefined);
}

export class SharedPanelConnection implements Pick<PanelConnection, 'rpc' | 'subscribe' | 'stop' | 'observeConnection'> {
  private worker: SharedWorker;
  private port: MessagePort;
  private stopped = false;
  private releaseDocumentLock?: () => void;
  private nextId = 0;
  private requests = new Map<number, {resolve(value: unknown): void; reject(error: Error): void}>();
  private subscriptions = new Map<number, Listener>();
  private observers = new Set<(connection: number | null) => void>();
  private connection?: number | null;
  private consoleObservers = new Set<(message:ConsoleMessage)=>void>();

  constructor(user: string, browserSession: string, onExpired: (reason?: string) => void) {
    // Viewport reporting requires the new worker even while older pages are open.
    const options = { type: 'module' as const, name: JSON.stringify([user, browserSession, 4]), extendedLifetime: true };
    const url = import.meta.env.DEV ? new URL(/* @vite-ignore */ './shared-worker.ts', import.meta.url) : '/api/web-worker-v2.js';
    this.worker = new SharedWorker(url, options);
    this.port = this.worker.port;
    terminalPort = this.port;
    terminalWindowPort = () => new SharedWorker(url, options).port;
    const ended = (reason?: string) => {
      if (this.stopped) return;
      this.stop();
      onExpired(reason);
    };
    this.worker.onerror = () => ended('The shared workspace connection failed. Reload to reconnect.');
    this.port.addEventListener('close', () => ended('The shared workspace connection closed. Reload to reconnect.'));
    this.port.onmessage = ({data}) => {
      switch (data.type) {
        case 'terminal.registry':
          this.port.postMessage({type: 'terminal.registryAck', seq: data.seq});
          break;
        case 'console.state':
        case 'console.record':
          for (const notify of this.consoleObservers) notify(data);
          break;
        case 'panel.expired': ended(); break;
        case 'panel.result': {
          const request = this.requests.get(data.id);
          if (!request) return;
          this.requests.delete(data.id);
          if (data.error !== undefined) request.reject(typeof data.errorCode === 'number'
            ? new RpcError(data.error, data.errorCode, data.errorData) : new Error(data.error));
          else request.resolve(data.value);
          break;
        }
        case 'panel.event': this.subscriptions.get(data.id)?.receive(data.event); break;
        case 'panel.ready': this.subscriptions.get(data.id)?.ready?.(); break;
        case 'panel.error': this.subscriptions.get(data.id)?.error?.(new Error(data.error)); break;
        case 'panel.connection':
          this.connection = data.connection;
          for (const notify of this.observers) notify(data.connection);
          break;
      }
    };
    this.port.start();
    this.setWindowPath(location.pathname);
    if (navigator.locks) {
      const name = 'pappai-page-' + crypto.randomUUID();
      let identity: Promise<string | undefined> | undefined;
      const lookup = async () => {
        // The first registry can arrive before the worker queues its lock.
        for (let attempt = 0; attempt < 20 && !this.stopped; attempt++) {
          const locks = await navigator.locks.query();
          const id = locks.pending?.find(lock => lock.name === name)?.clientId;
          if (id) return 'client:' + id;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      };
      legacyWorkerLookup.set(this.port, () => identity ??= lookup().catch(() => undefined));
      // The browser releases this lock even when the renderer exits without pagehide.
      void navigator.locks.request(name, () => {
        if (this.stopped) return;
        this.port.postMessage({type: 'panel.documentLock', name});
        return new Promise<void>(resolve => { this.releaseDocumentLock = resolve; });
      }).catch(error => console.warn('Document lock unavailable.', error));
    }
  }

  rpc<T = unknown>(method: string, params: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      if (this.stopped) throw new Error('The workspace connection was interrupted.');
      const id = ++this.nextId;
      this.port.postMessage({type: 'panel.rpc', id, method, params});
      this.requests.set(id, {resolve: value => resolve(value as T), reject});
    });
  }

  setWindowPath(path:string) {
    if (!this.stopped) this.port.postMessage({type:'panel.window',path});
  }

  observeConsole(notify:(message:ConsoleMessage)=>void) {
    if (this.stopped) return () => {};
    this.consoleObservers.add(notify);
    this.port.postMessage({type:'console.watch'});
    return () => {
      if (this.consoleObservers.delete(notify) && !this.consoleObservers.size && !this.stopped)
        this.port.postMessage({type:'console.unwatch'});
    };
  }

  observeConnection(notify: (connection: number | null) => void) {
    if (!this.observers.size) this.port.postMessage({type:'panel.watchConnection'});
    this.observers.add(notify);
    if (this.connection !== undefined) notify(this.connection);
    return () => {
      if (this.observers.delete(notify) && !this.observers.size) {
        this.connection = undefined;
        if (!this.stopped) this.port.postMessage({type:'panel.unwatchConnection'});
      }
    };
  }

  subscribe(filter: EventFilter, receive: Listener['receive'], ready?: Listener['ready'], error?: Listener['error'], connection?: number) {
    if (this.stopped) throw new Error('The workspace connection was interrupted.');
    const id = ++this.nextId;
    this.port.postMessage(connection === undefined ? {type:'panel.subscribe', id, filter} :
      {type:'panel.subscribeCurrent', id, filter, connection});
    this.subscriptions.set(id, {receive, ready, error});
    return () => {
      if (this.subscriptions.delete(id)) this.port.postMessage({type: 'panel.unsubscribe', id});
    };
  }

  stop(logout = false) {
    if (this.stopped) return;
    this.stopped = true;
    if (terminalPort === this.port) terminalWindowPort = undefined;
    this.worker.onerror = null;
    const close = () => {
      this.port.close();
      this.releaseDocumentLock?.();
    };
    if (logout) {
      // Keep the document lock until the worker processes logout. Releasing it
      // immediately could detach this port before its logout message is read.
      const timeout = setTimeout(close, 5000);
      this.port.onmessage = ({data}) => {
        if (data.type !== 'panel.expired') return;
        clearTimeout(timeout);
        close();
      };
      this.port.postMessage({type: 'panel.logout'});
    } else {
      this.port.postMessage({type: 'panel.detach'});
      close();
    }
    if (terminalPort === this.port) terminalPort = undefined;
    for (const request of this.requests.values()) request.reject(new Error('The workspace connection was interrupted.'));
    this.requests.clear();
    this.subscriptions.clear();
    this.observers.clear();
    this.consoleObservers.clear();
  }
}
