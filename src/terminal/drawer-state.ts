export type SavedTerminal = {worker: string; id: number};

export function restoreTerminal(saved: SavedTerminal | undefined, worker: string, entries: readonly {id: number}[]) {
  return saved?.worker === worker && entries.some(entry => entry.id === saved.id) ? saved.id : undefined;
}

export function workspaceSelection(current: string | undefined, next: string) {
  return {hideTerminal: true, navigate: current !== next};
}
