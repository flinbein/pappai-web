// Creation templates of spec 13.4: the permissions, files and environment a new node starts with.
export type KeyRef = {origin: string; key: string; path: string};
const READ_ONLY = [{node: '~/**', methods: true, readOnly: true, events: true, discover: true}];
const FILES = {full: {open: [{action: 'open'}]}, readOnly: {open: [{action: 'open-r'}]}, none: {open: []}};

export type TeamKind = 'full' | 'localAdmin' | 'readOnly' | 'isolated';
export type NodeKind = 'full' | 'readOnly' | 'isolated';

export function teamTemplate(kind: TeamKind, home?: KeyRef | null): {permissions: unknown; files: unknown; env?: unknown} {
  switch (kind) {
    case 'full': return {permissions: null, files: FILES.full};
    case 'readOnly': return {permissions: READ_ONLY, files: FILES.readOnly};
    case 'isolated': return {permissions: [], files: FILES.none};
    case 'localAdmin':
      if (!home) throw new Error('Local administration needs a home directory');
      return {
        permissions: [{node: './**', methods: true, events: true, discover: true, checkPermissions: true, lease: true, network: true, http: true}, {node: '~/**', membership: true}],
        files: {open: [], keys: {home: {...home, access: 'RW'}}},
        env: {inherit: true, vars: {HOME: [{$key: 'home'}]}},
      };
  }
}

export function nodeTemplate(kind: NodeKind): {permissions: unknown; files: unknown} {
  return kind === 'full' ? {permissions: null, files: FILES.full} : kind === 'readOnly' ? {permissions: READ_ONLY, files: FILES.readOnly} : {permissions: [], files: FILES.none};
}

export function leaseTemplate(kind: NodeKind): Record<string, unknown> {
  return kind === 'full' ? {rpc: true, files: true, exec: true} : kind === 'readOnly' ? {rpc: READ_ONLY, files: FILES.readOnly} : {};
}

// The key for a new node's home directory: derived from the parent's open key whose root is the deepest one containing
// the directory. The parent's own keys are named with origin "..".
export function homeKey(parent: string, opened: {origin: string; key: string; root: string}[], dir: string): KeyRef | null {
  const covering = opened.filter(k => dir === k.root || dir.startsWith(k.root === '/' ? '/' : k.root + '/')).sort((a, b) => b.root.length - a.root.length)[0];
  if (!covering) return null;
  const rest = dir === covering.root ? '' : covering.root === '/' ? dir : dir.slice(covering.root.length);
  return {origin: covering.origin === parent ? '..' : covering.origin, key: covering.key, path: rest};
}

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'node';

// The root of a received or own key: the controller's when $.files.state gives it, otherwise the deepest folder that
// contains every path the key grants (the root contains them all; it is the same folder unless the key grants only
// parts of its root).
export function keyRoot(k: {root?: string | null; paths: string[]}): string | null {
  if (k.root) return k.root;
  if (!k.paths.length) return null;
  const split = k.paths.map(p => p.split('/').filter(Boolean));
  const common: string[] = [];
  for (let i = 0; split.every(s => i < s.length && s[i] === split[0][i]); i++) common.push(split[0][i]);
  return '/' + common.join('/');
}
