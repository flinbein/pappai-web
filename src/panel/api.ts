import { PanelConnection } from './transport';
import { SharedPanelConnection } from './shared-client';
import { identityUsable, prelude, sameKey, socketUrl, type ConnectionKey } from './connection-key';

export type NodeType = 'workspace' | 'team' | 'user' | 'app' | 'lease';
// $.lifecycle.get of an APP or a LEASE.
export type Status = 'running' | 'stopping' | 'stopped' | 'error' | 'unconfigured' | 'suspended';
export interface DirectoryNode {
  id: string;
  parentId: string | null;
  type: NodeType;
  name: string;
  icon?: string | null;
  description?: string | null;
  status?: Status;
}
// A system method (`$.…`, from help.methods) or a feature of an APP's contract (help.features), in one shape.
export interface Feature {
  type: 'method' | 'event';
  system?: boolean;
  description?: string;
  readOnly?: boolean;
  terminal?: boolean;
  pipe?: boolean;
  doc?: string;
  schema?: {input?: unknown; result?: unknown; data?: unknown};
  // The streams an APP feature declares: stdin, stdout and terminal, each optional or required.
  streams?: Record<string, 'optional' | 'required'>;
}
export function streamed(feature?: Feature) {
  return feature?.type === 'method' && !!(feature.terminal || feature.pipe);
}
export type Catalog = Record<string, Feature>;
export const statusLabel: Record<Status, string> = {
  running: 'Running', stopping: 'Stopping', stopped: 'Stopped', error: 'Error', unconfigured: 'Not configured', suspended: 'Suspended',
};

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function formatJSON(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? '';
}

export function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error('Invalid JSON: ' + errorMessage(error));
  }
}

let active: {
  key: ConnectionKey;
  connection: PanelConnection | SharedPanelConnection;
  onExpired: (reason?: string) => void;
} | undefined;
// Called for each request the tab sends: the controller counts it as activity and extends an owner elevation.
let activity: (() => void) | undefined;

export function stopPanelConnection() {
  active?.connection.stop();
  active = undefined;
}

export const panelConnectionKey = () => active?.key;

export function startPanelConnection(key: ConnectionKey, onExpired: (reason?: string) => void, onActivity?: () => void) {
  activity = onActivity;
  if (active && sameKey(active.key, key)) {
    active.onExpired = onExpired;
    return;
  }
  stopPanelConnection();
  let connection: PanelConnection | SharedPanelConnection;
  const expired = (reason?: string) => {
    if (active?.connection !== connection) return;
    const notify = active.onExpired;
    active = undefined;
    notify(reason);
  };
  if (typeof SharedWorker !== 'undefined') {
    try {
      connection = new SharedPanelConnection(key, expired);
      active = { key, connection, onExpired };
      return;
    } catch (error) {
      // Browser privacy settings can disable worker construction for this origin.
      console.warn('Shared workspace connection unavailable.', error);
    }
  }
  connection = new PanelConnection({
    open: () => new WebSocket(socketUrl(key, location.href)),
    verify: () => identityUsable(key),
    onExpired: () => expired(),
    prelude: prelude(key),
  });
  active = { key, connection, onExpired };
}

export function subscribePanelEvent(...args: Parameters<PanelConnection['subscribe']>) {
  if (!active) throw new Error('Your session has ended. Sign in again.');
  return active.connection.subscribe(...args);
}

export function onPanelNotification(method: string, notify: (params: any) => void) {
  if (!active) return () => {};
  return active.connection.onNotification(method, notify);
}

export function setPanelWindowPath(path:string) {
  if (active?.connection instanceof SharedPanelConnection) active.connection.setWindowPath(path);
}

export function observePanelConnection(notify: (connection: number | null) => void) {
  if (!active) throw new Error('Your session has ended. Sign in again.');
  return active.connection.observeConnection(notify);
}

export async function rpc<T = unknown>(method: string, params: unknown): Promise<T> {
  if (!active) throw new Error('Your session has ended. Sign in again.');
  activity?.();
  return active.connection.rpc<T>(method, params);
}

export function call<T = unknown>(node: string, method: string, input: unknown = {}) {
  return rpc<T>('call', { node, method, input });
}

type Help = {node: {id: string; type: string; name: string}; methods: Record<string, {readOnly: boolean; schema?: unknown}>;
  features: Record<string, {type?: string; description?: string; readOnly?: boolean; doc?: string; schema?: Feature['schema'];
    streams?: Record<string, 'optional' | 'required'>}>};

// help({node}) as one catalog: the system methods that apply to the node's type, then the APP's features.
export function catalogOf(help: Help): Catalog {
  const catalog: Catalog = {};
  for (const [name, method] of Object.entries(help.methods ?? {})) {
    catalog[name] = {type: 'method', system: true, readOnly: method.readOnly, schema: {input: method.schema}};
  }
  for (const [name, feature] of Object.entries(help.features ?? {})) {
    const streams = feature.streams ?? {};
    catalog[name] = {type: feature.type === 'event' ? 'event' : 'method', description: feature.description, readOnly: feature.readOnly,
      doc: feature.doc, schema: feature.schema, ...(feature.streams && {streams: feature.streams}), ...(streams.terminal && {terminal: true}), ...((streams.stdin || streams.stdout) && {pipe: true})};
  }
  return catalog;
}

export async function getCatalog(node: string) {
  return catalogOf(await rpc<Help>('help', { node }));
}

export async function checkCall(node: string, method: string) {
  const result = await rpc<{decision: string}>('checkPermissions', {action: {type: 'call', node, method}, mode: 'withoutData'});
  return result.decision !== 'denied';
}

// A request and its ID on the tab's own connection (without a shared worker), for a method terminal's resize.
export function panelRequestWithId(method: string, params: unknown, signal: AbortSignal): {id: number; result: Promise<unknown>} {
  if (active?.connection instanceof PanelConnection) return active.connection.rpcWithId(method, params, signal);
  return {id: 0, result: rpc(method, params)};
}
