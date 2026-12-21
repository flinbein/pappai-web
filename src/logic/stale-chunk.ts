// After a panel update the old release's chunks are gone; an open page that lazily loads one reloads to the new release.
// A failure again within a minute is a real error, not a stale page, so it does not reload (no loop).
type Store = {getItem(key: string): string | null; setItem(key: string, value: string): void};

const KEY = 'pappai.staleChunkReload';

export function reloadForStaleChunk(store: Store, now: number): boolean {
  try {
    const last = Number(store.getItem(KEY) ?? 0);
    if (now - last < 60_000) return false;
    store.setItem(KEY, String(now));
    return true;
  } catch { return false; }
}
