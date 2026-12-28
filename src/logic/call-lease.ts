// File access for one call (the panel's File access rows): an ephemeral lease in `call` whose keys name the chosen paths
// (docs/leases.md, "A lease for one call"; the CLI's --read and --write). A path in /tmp is an absolute key in the
// caller's /tmp; any other path is a key derived from the caller's key that gives access there (files.access).
// A method takes such a lease only when its contract says `lease`: true, or a text about what to pass.
export const acceptedLease = (feature: {lease?: true | string}): {hint?: string} | undefined =>
  feature.lease === undefined ? undefined : typeof feature.lease === 'string' ? {hint: feature.lease} : {};

// "Run with your permissions": everything the caller may do, which the method may pass on once.
export const ALL_ACCESS = {files: true, rpc: true, exec: true, delegate: 1};
// A lease cannot lend rights further, and the workspace has none to lend.
export const canLendAll = (feature: {lease?: true | string} | undefined, identity: {type: string} | undefined): boolean =>
  !!feature && acceptedLease(feature) !== undefined && (identity?.type === 'user' || identity?.type === 'app');

export type GrantMode = 'read' | 'write' | 'create';
export type GrantRow = {path: string; modes: GrantMode[]};
type Access = 'R' | 'RW';
export type Source = {origin: string; key: string; root: string};
export type LeaseKey = {path: string; access: Access} | {origin: string; key: string; path: string; access: Access};

const normal = (path: string) => path.length > 1 ? path.replace(/\/+$/, '') : path;
const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';

// One target per path: read lends the path read-only, write lends it read-write, create lends the folder that will hold
// it (the path itself when it names a folder, ending with /). The higher mode wins.
export function grantTargets(rows: GrantRow[]): {path: string; access: Access}[] {
  const out = new Map<string, Access>();
  for (const {path, modes} of rows) for (const mode of modes) {
    const target = mode === 'create' && !path.endsWith('/') ? parent(path) : normal(path);
    const access: Access = mode === 'read' ? 'R' : 'RW';
    if (out.get(target) !== 'RW') out.set(target, access);
  }
  return [...out].map(([path, access]) => ({path, access}));
}

export const inTmp = (path: string) => path === '/tmp' || path.startsWith('/tmp/');

export function leaseKey(target: {path: string; access: Access}, source?: Source): LeaseKey {
  if (inTmp(target.path)) return target;
  if (!source) throw Error(`You have no access to ${target.path}.`);
  const rest = target.path === source.root ? '' : source.root === '/' ? target.path : target.path.slice(source.root.length);
  return {origin: source.origin, key: source.key, path: rest, access: target.access};
}

// The `lease` field of `call`, or undefined when no row grants anything.
export async function callLease(rows: GrantRow[], access: (path: string) => Promise<{sources: Source[]}>): Promise<{files: {open: []; keys: Record<string, LeaseKey>}} | undefined> {
  const targets = grantTargets(rows);
  if (!targets.length) return undefined;
  const keys: Record<string, LeaseKey> = {};
  for (const [i, target] of targets.entries()) {
    keys['call' + i] = leaseKey(target, inTmp(target.path) ? undefined : (await access(target.path)).sources[0]);
  }
  return {files: {open: [], keys}};
}
