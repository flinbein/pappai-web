// Logic behind the node tabs: JSON fields, versioned saves, which tabs a node has, and readable warnings.
import { RpcError } from '../panel/transport.ts';

export function parseJson(text: string): {ok: true; value: unknown} | {ok: false; error: string} {
  try { return {ok: true, value: JSON.parse(text)}; } catch (e: any) { return {ok: false, error: `Invalid JSON: ${e.message}`}; }
}

type Caller = {call: (node: string, method: string, input: unknown) => Promise<any>};
// $.<iface>.set({<iface>: value, baseVersion}): a changed version fails with pappai.conflict.
export function saveVersioned(conn: Caller, node: string, iface: 'permissions' | 'files' | 'env' | 'limits', value: unknown, baseVersion?: number) {
  return conn.call(node, `$.${iface}.set`, {[iface]: value, ...(baseVersion !== undefined ? {baseVersion} : {})});
}

export function errorText(e: unknown): string {
  if (e instanceof RpcError && e.code === 'pappai.conflict') return 'Changed elsewhere. Reload to see the current value.';
  return e instanceof Error ? e.message : String(e);
}

const TABS: [string, string][] = [['overview', '$.node.get'], ['access', '$.permissions.get'], ['files', '$.files.get'], ['environment', '$.env.get'],
  ['limits', '$.limits.get'], ['members', '$.members.get'], ['memberships', '$.memberships.list'], ['app', '$.app.get'], ['lease', '$.lease.get']];
// $.limits does not apply to the workspace.
export function tabsFor(methods: Record<string, unknown>, node?: string): string[] {
  return TABS.filter(([t, m]) => m in methods && !(t === 'limits' && node === '~')).map(([t]) => t);
}

export function describeWarning(w: {code: string; key?: string; rule?: number; path?: string}): string {
  switch (w.code) {
    case 'source_missing': return `Key ${w.key} has no source: its origin does not pass it on.`;
    case 'wider_than_source': return `Key ${w.key} asks for more access than its source gives.`;
    case 'rule_unreceived': return `Open rule ${w.rule} names key ${w.key}, which this node does not receive.`;
    case 'exclude_overridden': return `The exclusion ${w.path} of ${w.key} is opened by another key.`;
  }
  return w.code;
}

// A JSON setting being edited: a change made elsewhere replaces the text only when it has no unsaved edits; otherwise
// the edits stay with the version they started from (so a save conflicts) and the editor warns.
export type Editor = {text: string; base: string; version: number | undefined; stale: boolean};
export function editorReducer(s: Editor | undefined, a: {type: 'loaded' | 'reload'; text: string; version: number | undefined} | {type: 'edit'; text: string}): Editor {
  const fresh = (text: string, version: number | undefined): Editor => ({text, base: text, version, stale: false});
  if (a.type === 'edit') return {...(s ?? fresh('', undefined)), text: a.text};
  if (a.type === 'reload' || !s) return fresh(a.text, a.version);
  if (a.version === s.version && a.text === s.base) return s;
  return s.text === s.base ? fresh(a.text, a.version) : {...s, stale: true};
}

export type NodeInfo = {id: string; name: string; type: string; parentId?: string | null; icon?: string | null};
// A node is shown by its name with a link when the identity sees it, otherwise by its ID (spec 13.2).
export function nodeRef(id: string, nodes: Map<string, NodeInfo>): {id: string; name: string; visible: boolean} {
  const n = nodes.get(id);
  return n ? {id, name: n.name, visible: true} : {id, name: id, visible: false};
}

export function suggestNodes(nodes: NodeInfo[], query: string, exclude: string[], limit = 8): NodeInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return nodes.filter(n => !exclude.includes(n.id) && (n.name.toLowerCase().includes(q) || n.id.toLowerCase().startsWith(q))).slice(0, limit);
}

// The items of a node's context menu and the action checkPermissions decides for each (none: always offered).
export type MenuAction = {label: string; kind: 'create' | 'open' | 'delete' | 'actAs'; create?: 'team' | 'app' | 'user' | 'lease';
  check?: {type: 'call'; node: string; method: string}};
export function menuActions(node: NodeInfo, who: {identity: string; owner: boolean}): MenuAction[] {
  const out: MenuAction[] = [];
  if (node.type === 'workspace' || node.type === 'team') for (const k of ['team', 'app', 'user'] as const)
    out.push({label: `New ${k}`, kind: 'create', create: k, check: {type: 'call', node: `${node.id}/+`, method: `$.new.${k}`}});
  // A lessor may always lend from its own node, whatever its permits say.
  if (node.type === 'app' || node.type === 'user') out.push({label: 'New lease', kind: 'create', create: 'lease',
    ...(node.id === who.identity ? {} : {check: {type: 'call', node: `${node.id}/+`, method: '$.new.lease'}})});
  out.push({label: 'Open', kind: 'open'});
  if (node.id !== '~') out.push({label: 'Delete', kind: 'delete', check: {type: 'call', node: node.id, method: '$.node.delete'}});
  if (who.identity === '~' && node.id !== '~') out.push({label: 'Act as this node', kind: 'actAs'});
  return out;
}
