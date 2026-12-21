// Which connection a tab uses: one per identity (a USER, a lease, or `~` for an elevated owner, possibly acting as a
// node). Tabs with the same key share one shared worker and one web socket.
export interface ConnectionKey {
  account: string;
  identity: string;
  elevation?: string;
  actingAs?: string;
}

export function workerName(key: ConnectionKey) {
  return JSON.stringify(['pappai', 5, key.account, key.identity, key.elevation ?? null, key.actingAs ?? null]);
}

export function readWorkerName(name: string): ConnectionKey | undefined {
  try {
    const [tag, version, account, identity, elevation, actingAs] = JSON.parse(name);
    if (tag !== 'pappai' || version !== 5 || typeof account !== 'string' || typeof identity !== 'string') return;
    return {account, identity, ...(typeof elevation === 'string' && {elevation}), ...(typeof actingAs === 'string' && {actingAs})};
  } catch { return; }
}

export function sameKey(a: ConnectionKey | undefined, b: ConnectionKey | undefined) {
  return !!a && !!b && workerName(a) === workerName(b);
}

export function socketUrl(key: ConnectionKey, base: string) {
  const url = new URL('/api/ws/web', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('as', key.identity);
  if (key.elevation) url.searchParams.set('elevation', key.elevation);
  return url.toString();
}

// An owner acting as another node switches the socket with `as` (once per socket, never stored).
export const prelude = (key: ConnectionKey): [string, unknown][] => key.actingAs ? [['as', {node: key.actingAs}]] : [];

// The identity check after a refused socket: false when the controller refuses the identity (or the session ended).
export async function identityUsable(key: ConnectionKey, signal?: AbortSignal): Promise<boolean> {
  const response = await fetch('/api/auth/identity?as=' + encodeURIComponent(key.identity), {
    credentials: 'same-origin', cache: 'no-store', signal, headers: key.elevation ? {'x-pappai-elevation': key.elevation} : {},
  });
  if (response.ok) return true;
  if (response.status === 401 || response.status === 403 || response.status === 404) return false;
  throw Error('HTTP ' + response.status);
}
