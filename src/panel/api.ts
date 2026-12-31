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
// One entry of a node's catalog (help, docs/workspace.md "Browse a node's contract"): a document, a method or an event,
// system ($.…) or of the APP's contract, keyed by its dotted name.
export interface Feature {
  type: 'method' | 'event' | 'document';
  version: string;
  system?: boolean;
  description?: string;
  readOnly?: boolean;
  lease?: true | string;
  terminal?: boolean;
  pipe?: boolean;
  doc?: string;
  schema?: {input?: unknown; result?: unknown; data?: unknown};
  // What a part of a value looks like (input.arguments), in any language. pappai checks nothing by it.
  hints?: Record<string, {format: string; content: unknown}>;
  // The streams an APP feature declares: stdin, stdout and terminal, each optional or required.
  streams?: Record<string, 'optional' | 'required'>;
  provides?: {methods?: number; events?: number; documents?: number};
}
export function streamed(feature?: Feature) {
  return feature?.type === 'method' && !!(feature.terminal || feature.pipe);
}
export type Catalog = Record<string, Feature>;
export const statusLabel: Record<Status, string> = {
  running: 'Running', stopping: 'Stopping', stopped: 'Stopped', error: 'Error', unconfigured: 'Not configured', suspended: 'Suspended',
};

export function errorMessage(error: unknown) {
  const failure = error as {code?: string; data?: {version?: string}};
  if (failure?.code === 'pappai.version_mismatch') return `This method changed (now version ${failure.data?.version ?? 'unknown'}). Reload.`;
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

type HelpEntry = Omit<Feature, 'system' | 'terminal' | 'pipe'>;

// help as the panel uses it: system entries marked, and the TTY and pipe marks of v1 from the declared streams.
export function catalogOf(help: Record<string, HelpEntry>): Catalog {
  const catalog: Catalog = {};
  for (const [name, entry] of Object.entries(help ?? {})) {
    const streams = entry.streams ?? {};
    catalog[name] = {...entry, version: entry.version ?? '1', ...(name.startsWith('$.') && {system: true}),
      ...(streams.terminal && {terminal: true}), ...((streams.stdin || streams.stdout) && {pipe: true})};
  }
  return catalog;
}

// The whole catalog with schemas (documents' markdown is read when one opens: useFeatureHelp).
export async function getCatalog(node: string) {
  return catalogOf(await rpc<Record<string, HelpEntry>>('help', { node, features: true, schema: true }));
}

export async function getFeatureHelp(node: string, name: string) {
  return catalogOf(await rpc<Record<string, HelpEntry>>('help', { node, features: name, schema: true, doc: true }))[name];
}

// A call of a feature at the version the panel showed: a changed contract fails with pappai.version_mismatch.
export function callFeature<T = unknown>(node: string, method: string, input: unknown, version?: string, extra: Record<string, unknown> = {}) {
  return rpc<T>('call', { node, method, input, ...(version ? {version} : {}), ...extra });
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
