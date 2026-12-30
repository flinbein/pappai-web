// The tab's side of the shared worker: one worker per connection key (identity), shared by the tabs that use it.
import { RpcError, type EventFilter, type PanelConnection, type PappaiEvent } from './transport';
import { workerName, type ConnectionKey } from './connection-key';
import workerUrl from './shared-worker.ts?worker&url';

type Listener = {
  receive: (event: PappaiEvent) => void;
  ready?: () => void;
  error?: (error: Error) => void;
};

let terminalPort: MessagePort | undefined;
export const activeTerminalPort = () => terminalPort;
let terminalWindowPort: (() => MessagePort) | undefined;
export const connectTerminalWindow = () => terminalWindowPort?.();

export class SharedPanelConnection implements Pick<PanelConnection, 'rpc' | 'subscribe' | 'stop' | 'observeConnection' | 'onNotification'> {
  private worker: SharedWorker;
  private port: MessagePort;
  private stopped = false;
  private lifetime = new AbortController();
  private releaseDocumentLock?: () => void;
  private nextId = 0;
  private requests = new Map<number, {resolve(value: unknown): void; reject(error: Error): void}>();
  private subscriptions = new Map<number, Listener>();
  private observers = new Set<(connection: number | null) => void>();
  private notified = new Map<string, Set<(params: any) => void>>();
  private connection?: number | null;

  constructor(key: ConnectionKey, onExpired: (reason?: string) => void) {
    const options = { type: 'module' as const, name: workerName(key), extendedLifetime: true };
    this.worker = new SharedWorker(workerUrl, options);
    this.port = this.worker.port;
    terminalPort = this.port;
    terminalWindowPort = () => new SharedWorker(workerUrl, options).port;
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
        case 'panel.expired': ended(data.reason); break;
        case 'panel.result': {
          const request = this.requests.get(data.id);
          if (!request) return;
          this.requests.delete(data.id);
          if (data.error !== undefined) request.reject(typeof data.errorCode === 'string'
            ? new RpcError(data.error, data.errorCode, data.errorData) : new Error(data.error));
          else request.resolve(data.value);
          break;
        }
        case 'panel.event': this.subscriptions.get(data.id)?.receive(data.event); break;
        case 'panel.ready': this.subscriptions.get(data.id)?.ready?.(); break;
        case 'panel.error': this.subscriptions.get(data.id)?.error?.(new Error(data.error)); break;
        case 'panel.notification':
          for (const notify of this.notified.get(data.method) ?? []) notify(data.params);
          break;
        case 'panel.connection':
          this.connection = data.connection;
          for (const notify of this.observers) notify(data.connection);
          break;
      }
    };
    const awake = () => { if (document.visibilityState === 'visible') this.port.postMessage({type: 'panel.wake'}); };
    document.addEventListener('visibilitychange', awake, {signal: this.lifetime.signal});
    window.addEventListener('online', awake, {signal: this.lifetime.signal});
    this.port.start();
    this.setWindowPath(location.pathname);
    if (navigator.locks) {
      const name = 'pappai-page-' + crypto.randomUUID();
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

  onNotification(method: string, notify: (params: any) => void) {
    let set = this.notified.get(method);
    if (!set) this.notified.set(method, set = new Set());
    set.add(notify);
    return () => { set.delete(notify); };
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

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.lifetime.abort();
    if (terminalPort === this.port) terminalWindowPort = undefined;
    this.worker.onerror = null;
    this.port.postMessage({type: 'panel.detach'});
    this.port.close();
    this.releaseDocumentLock?.();
    if (terminalPort === this.port) terminalPort = undefined;
    for (const request of this.requests.values()) request.reject(new Error('The workspace connection was interrupted.'));
    this.requests.clear();
    this.subscriptions.clear();
    this.observers.clear();
    this.notified.clear();
  }
}
