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
  node?: string | boolean | (string | boolean)[];
  events?: true | string | string[];
}

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(message: string, code: number, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export interface PappaiEvent {
  from: string;
  event: string;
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

const disconnected = () => new Error('The workspace connection was interrupted.');

export class PanelConnection {
  private openSocket: () => WebSocket;
  private checkSession: () => Promise<boolean>;
  private onExpired: () => void;
  private retryMs: number;
  private socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private nextId = 0;
  private requests = new Map<number, Request>();
  private listeners = new Map<string, Registration>();
  private connectionObservers = new Set<(connection: number | null) => void>();
  private generation = 0;
  private currentConnection: number | null = null;
  private trace?: PanelTrace;

  constructor(openSocket: () => WebSocket, checkSession: () => Promise<boolean>, onExpired: () => void, retryMs = 1000, trace?: PanelTrace) {
    this.openSocket = openSocket;
    this.checkSession = checkSession;
    this.onExpired = onExpired;
    this.retryMs = retryMs;
    this.trace = trace;
    this.connect();
  }

  private connect() {
    let socket: WebSocket;
    const time = Date.now();
    this.trace?.connection(time,'pending');
    try {
      socket = this.openSocket();
    } catch (error) {
      this.trace?.connection(time,'error',String(error));
      this.retry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.trace?.connection(time,'done');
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
      if (this.currentConnection === null) this.trace?.connection(time,'error',{code,reason});
      this.disconnect();
      if (code === 4401) this.expire();
      else this.retry();
    };
    for (const [id, listener] of this.listeners) this.add(id, listener);
  }

  private retry() {
    this.timer = setTimeout(async () => {
      try {
        const sameUser = await this.checkSession();
        if (this.stopped) return;
        if (sameUser) this.connect();
        else this.expire();
      } catch {
        if (!this.stopped) this.retry();
      }
    }, this.retryMs);
  }

  private expire() {
    this.stop();
    this.onExpired();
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

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const socket = this.socket;
    this.disconnect();
    this.listeners.clear();
    this.connectionObservers.clear();
    socket?.close();
  }

  private message(text: string) {
    let message;
    try { message = JSON.parse(text); } catch { return; }
    if (message?.jsonrpc !== '2.0') return;
    if (message.method === 'event') {
      const event = message.params;
      if (typeof event?.from !== 'string' || typeof event.event !== 'string' || !Array.isArray(event.subscriptionIds)) return;
      const deliveries: Delivery[] = [];
      for (const id of new Set<string>(event.subscriptionIds)) {
        const listener = this.listeners.get(id);
        if (listener?.active) {
          try {
            listener.receive(event);
            if (listener.trace) deliveries.push(listener.trace.delivery());
          } catch (error) { console.error(error); }
        }
      }
      this.trace?.event(event,deliveries);
      return;
    }
    const request = this.requests.get(message.id);
    if (!request) return;
    this.requests.delete(message.id);
    if (message.error) request.reject(new RpcError(message.error.message, message.error.code, message.error.data));
    else request.resolve(message.result);
  }

  private send(socket: WebSocket, request: Request) {
    try {
      socket.send(request.body!);
      request.body = undefined;
    } catch {
      this.disconnect();
      socket.close();
      this.retry();
    }
  }

  private request(method: string, params: unknown, resolve: Request['resolve'], reject: Request['reject']) {
    const id = ++this.nextId;
    const socket = this.socket;
    if (!socket || socket.readyState > 1) {
      reject(disconnected());
      return id;
    }
    let body: string;
    try {
      body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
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
    if (signal?.aborted) return Promise.reject(disconnected());
    let id: number;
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
    if (!signal) return result;
    signal.addEventListener('abort', cancel, {once: true});
    return result.finally(() => signal.removeEventListener('abort', cancel));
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
    let removalSocket: WebSocket | undefined;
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
