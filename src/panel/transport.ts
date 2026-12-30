// One pappai v2 connection (docs/protocol.md): requests {id, method, params} answered by {id, result} or {id, error};
// events arrive as the notification $.event and go to the subscriptions they name; other notifications (such as
// $.files.batch.progress, or $.event without subscriptions for pappai.lease.*) go to notification listeners.
//
// Reconnection: a close with 1008 means the session or identity is no longer valid, and the connection ends. A socket
// that closes before it opens (the upgrade answered 401 or 403, which the browser reports as 1006) asks `verify`
// whether the identity is still usable; false ends the connection, otherwise it retries with a growing delay.
// Subscriptions are restored on every new socket; requests interrupted by a lost socket are rejected, never replayed.
import type { Delivery } from './console-log';

type PanelTrace = {
  connection(time:number, status:'pending'|'done'|'error', detail?:unknown): void;
  event(event:PappaiEvent, deliveries:Delivery[]): void;
};
type SubscriptionTrace = {
  registering(id:string): void;
  delivery(): Delivery;
};

export interface EventFilter {
  node?: string | string[];
  events?: true | string | string[];
}

export class RpcError extends Error {
  readonly code: string;
  readonly data: unknown;

  constructor(message: string, code: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export interface PappaiEvent {
  name: string;
  from: string;
  data: unknown;
  subscriptionIds: string[];
}

type Registration = {
  filter: EventFilter;
  receive: (event: PappaiEvent) => void;
  ready?: () => void;
  error?: (error: Error) => void;
  addId?: number;
  active: boolean;
  connection?: number;
  trace?: SubscriptionTrace;
};

type Request = {
  body?: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

type SocketLike = Pick<WebSocket, 'readyState' | 'send' | 'close'> & {
  onopen: ((event: any) => void) | null;
  onmessage: ((event: any) => void) | null;
  onclose: ((event: any) => void) | null;
};

export interface ConnectionOptions {
  open: () => SocketLike;
  // Asked after a socket closed without opening: is the identity still usable?
  verify?: () => Promise<boolean>;
  // The connection ended for good: the session or identity is no longer valid.
  onExpired: () => void;
  retryMs?: number;
  trace?: PanelTrace;
  // Requests sent first on every socket, such as `as` for an owner acting as another node.
  prelude?: [string, unknown][];
  // Every notification, including $.event without subscriptions.
  notification?: (method: string, params: unknown) => void;
}

export const disconnected = () => new Error('The workspace connection was interrupted.');

export class PanelConnection {
  private options: ConnectionOptions;
  private socket?: SocketLike;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private failures = 0;
  // Between a lost socket and the next attempt: a request then connects at once instead of failing.
  private waiting = false;
  private nextId = 0;
  private requests = new Map<number, Request>();
  private listeners = new Map<string, Registration>();
  private notified = new Map<string, Set<(params: any) => void>>();
  private connectionObservers = new Set<(connection: number | null) => void>();
  private generation = 0;
  private currentConnection: number | null = null;
  private connectingSince = 0;

  constructor(options: ConnectionOptions) {
    this.options = options;
    this.connect();
  }

  private connect() {
    let socket: SocketLike;
    const time = Date.now();
    const {trace} = this.options;
    trace?.connection(time,'pending');
    try {
      socket = this.options.open();
    } catch (error) {
      trace?.connection(time,'error',String(error));
      this.retry(false);
      return;
    }
    this.socket = socket;
    this.connectingSince = Date.now();
    let opened = false;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      opened = true;
      this.failures = 0;
      trace?.connection(time,'done');
      for (const [method, params] of this.options.prelude ?? []) this.request(method, params, () => {}, () => {});
      for (const request of this.requests.values()) {
        if (request.body !== undefined) this.send(socket, request);
      }
      if (this.socket === socket) this.reportConnection(++this.generation);
    };
    socket.onmessage = ({ data }) => {
      if (this.socket === socket && typeof data === 'string') this.message(data);
    };
    socket.onclose = ({ code, reason }) => {
      if (this.socket !== socket) return;
      if (this.currentConnection === null) trace?.connection(time,'error',{code,reason});
      this.disconnect();
      if (code === 1008) this.expire();
      else this.retry(!opened);
    };
    for (const [id, listener] of this.listeners) this.add(id, listener);
  }

  private retry(refused: boolean) {
    if (this.stopped) return;
    this.failures++;
    const delay = Math.min((this.options.retryMs ?? 1000) * 2 ** Math.min(this.failures - 1, 5), 30_000);
    const later = () => {
      this.waiting = true;
      this.timer = setTimeout(() => { this.waiting = false; if (!this.stopped) this.connect(); }, delay);
    };
    const verify = this.options.verify;
    if (!refused || !verify) { later(); return; }
    // A refused socket is checked at once; the retry after a usable check still waits. A failed check retries.
    verify().catch(() => true).then(usable => {
      if (this.stopped) return;
      if (usable) later(); else this.expire();
    });
  }

  private expire() {
    this.stop();
    this.options.onExpired();
  }

  private disconnect() {
    this.socket = undefined;
    for (const [id, listener] of this.listeners) {
      if (listener.connection !== undefined) this.listeners.delete(id);
      listener.active = false;
      listener.addId = undefined;
    }
    for (const request of this.requests.values()) request.reject(disconnected());
    this.requests.clear();
    this.reportConnection(null);
  }

  private reportConnection(connection: number | null) {
    if (this.currentConnection === connection) return;
    this.currentConnection = connection;
    for (const notify of this.connectionObservers) notify(connection);
  }

  observeConnection(notify: (connection: number | null) => void) {
    this.connectionObservers.add(notify);
    notify(this.currentConnection);
    return () => { this.connectionObservers.delete(notify); };
  }

  // Server notifications ({method, params} without an id) and '$.event' for events without subscriptions.
  onNotification(method: string, notify: (params: any) => void) {
    let set = this.notified.get(method);
    if (!set) this.notified.set(method, set = new Set());
    set.add(notify);
    return () => { set.delete(notify); };
  }

  // The page became visible or the network came back: connect now. An attempt that began while the system blocked the
  // network of the browser may hang for minutes; a recent one goes on.
  wake() {
    if (this.stopped || this.currentConnection !== null) return;
    if (this.waiting) {
      clearTimeout(this.timer);
      this.waiting = false;
    } else if (this.socket?.readyState === 0 && Date.now() - this.connectingSince > 3000) {
      const socket = this.socket;
      this.disconnect();
      socket.close();
    } else return;
    this.failures = 0;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const socket = this.socket;
    this.disconnect();
    this.listeners.clear();
    this.connectionObservers.clear();
    this.notified.clear();
    socket?.close();
  }

  private notify(method: string, params: unknown) {
    try { this.options.notification?.(method, params); } catch (error) { console.error(error); }
    for (const listener of this.notified.get(method) ?? []) {
      try { listener(params); } catch (error) { console.error(error); }
    }
  }

  private message(text: string) {
    let message;
    try { message = JSON.parse(text); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (message.method === '$.event') {
      const event = message.params;
      if (typeof event?.from !== 'string' || typeof event.name !== 'string') return;
      const ids: string[] = Array.isArray(event.subscriptionIds) ? event.subscriptionIds : [];
      const deliveries: Delivery[] = [];
      for (const id of new Set<string>(ids)) {
        const listener = this.listeners.get(id);
        if (listener?.active) {
          try {
            listener.receive({...event, subscriptionIds: ids});
            if (listener.trace) deliveries.push(listener.trace.delivery());
          } catch (error) { console.error(error); }
        }
      }
      this.options.trace?.event({...event, subscriptionIds: ids}, deliveries);
      if (!ids.length) this.notify('$.event', event);
      return;
    }
    if (typeof message.method === 'string' && message.id === undefined) {
      this.notify(message.method, message.params);
      return;
    }
    const request = this.requests.get(message.id);
    if (!request) return;
    this.requests.delete(message.id);
    const error = message.error;
    if (error) request.reject(new RpcError(typeof error.message === 'string' ? error.message : String(error.code), String(error.code), error.data));
    else request.resolve(message.result);
  }

  private send(socket: SocketLike, request: Request) {
    try {
      socket.send(request.body!);
      request.body = undefined;
    } catch {
      this.disconnect();
      socket.close();
      this.retry(false);
    }
  }

  private request(method: string, params: unknown, resolve: Request['resolve'], reject: Request['reject']) {
    const id = ++this.nextId;
    // A tab that asks while the connection waits out a backoff (often a reload after an outage) should not get errors
    // until the timer fires: try now.
    if (!this.socket && this.waiting && !this.stopped) {
      clearTimeout(this.timer);
      this.waiting = false;
      this.connect();
    }
    const socket = this.socket;
    if (!socket || socket.readyState > 1) {
      reject(disconnected());
      return id;
    }
    let body: string;
    try {
      body = JSON.stringify({ id, method, params });
    } catch (error) {
      reject(new Error(String(error)));
      return id;
    }
    const request = { body, resolve, reject };
    this.requests.set(id, request);
    if (socket.readyState === 1) this.send(socket, request);
    return id;
  }

  rpc<T = unknown>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    return this.rpcWithId<T>(method, params, signal).result;
  }

  // A request and its ID on this connection, for operations that name it (resize of a terminal call).
  rpcWithId<T = unknown>(method: string, params: unknown, signal?: AbortSignal): {id: number; result: Promise<T>} {
    if (signal?.aborted) return {id: 0, result: Promise.reject(disconnected())};
    let id = 0;
    const cancel = () => {
      const request = this.requests.get(id);
      if (!request) return;
      this.requests.delete(id);
      request.reject(disconnected());
      if (method === 'call' && request.body === undefined) {
        void this.rpc('cancel', {id}).catch(() => {});
      }
    };
    const result = new Promise<T>((resolve, reject) => {
      id = this.request(method, params, value => resolve(value as T), reject);
    });
    if (!signal) return {id, result};
    signal.addEventListener('abort', cancel, {once: true});
    return {id, result: result.finally(() => signal.removeEventListener('abort', cancel))};
  }

  private add(id: string, listener: Registration) {
    const socket = this.socket;
    if (!socket) return;
    // The controller can emit an event before the add acknowledgement arrives.
    listener.active = true;
    listener.trace?.registering(id);
    listener.addId = this.request('subscriptions.add', { subscriptions: [{ ...listener.filter, id }] }, () => {
      if (this.listeners.get(id) === listener) listener.ready?.();
    }, error => {
      if (this.socket === socket && this.listeners.get(id) === listener) {
        listener.active = false;
        listener.error?.(error);
      }
    });
  }

  subscribe(filter: EventFilter, receive: Registration['receive'], ready?: Registration['ready'],
    error?: Registration['error'], connection?: number, trace?: SubscriptionTrace) {
    if (this.stopped) throw disconnected();
    if (connection !== undefined && connection !== this.currentConnection) {
      error?.(disconnected());
      return () => {};
    }
    const id = 'panel-' + ++this.nextId;
    const listener: Registration = { filter, receive, ready, error, active: false, connection, trace };
    this.listeners.set(id, listener);
    this.add(id, listener);
    let removalSocket: SocketLike | undefined;
    return (removed?: (error?: Error) => void) => {
      const wasRegistered=this.listeners.delete(id);
      // A retry can still remove a remote subscription after local delivery stopped.
      const canRetry=removed && removalSocket!==undefined && this.socket===removalSocket;
      if (!(wasRegistered && listener.active) && !canRetry) {
        removed?.();
        return;
      }
      if (listener.addId !== undefined && this.requests.get(listener.addId)?.body !== undefined) {
        this.requests.delete(listener.addId);
        removed?.();
      } else {
        removalSocket=this.socket;
        void this.rpc('subscriptions.delete', { ids: [id] }).then(
          () => { removalSocket=undefined; removed?.(); }, error => removed?.(error),
        );
      }
    };
  }
}
