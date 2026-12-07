import { useCallback, useRef, useState } from 'react';
import type { Catalog } from './api';
import type { MethodInputDraft } from './schema-input';

const draftPrefix = 'pappai:draft:';
const maxAge = 7 * 24 * 60 * 60 * 1000;
type DraftValue = string | MethodInputDraft;

const accountPrefix = (user: string) => draftPrefix + JSON.stringify(user) + ':';
export function draftKey(user: string, node: string, method?: string, session?: string) {
  return accountPrefix(user) + JSON.stringify(session === undefined ? [node, method ?? null] : [node, null, session]);
}

function storedDraft(key: string) {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return;
    const {value, updated} = JSON.parse(raw);
    if ((typeof value === 'string' || typeof value?.text === 'string') &&
        Number.isFinite(updated) && Date.now() - updated < maxAge) {
      return {value:value as DraftValue, raw, updated:updated as number};
    }
    sessionStorage.removeItem(key);
  } catch {
    // The form still works when browser storage is unavailable.
  }
}

export function useSessionDraft<Value extends DraftValue>(key?: string, initial?: Value) {
  const [value, setValue] = useState<Value | undefined>(() => (key ? storedDraft(key)?.value as Value | undefined : undefined) ?? initial);
  const current = useRef(value);
  const change = useCallback((next: Value | undefined | ((previous: Value | undefined) => Value | undefined)) => {
    const value = typeof next === 'function' ? next(current.current) : next;
    if (value === current.current) return;
    current.current = value;
    setValue(value);
    if (!key) return;
    try {
      if (value === undefined) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({value, updated: Date.now()}));
    } catch { /* Keep the current form editable. */ }
  }, [key]);
  return [value, change] as const;
}

export function savedDraftRevision(key: string) {
  return storedDraft(key)?.raw;
}

export function removeSavedDraft(key: string, revision: string | undefined) {
  if (revision === undefined) return;
  try {
    if (sessionStorage.getItem(key) === revision) sessionStorage.removeItem(key);
  } catch { /* Storage is optional. */ }
}

function prune(user: string, keep: (node: string, method: string | null, updated: number) => boolean) {
  const prefix = accountPrefix(user);
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const draft = storedDraft(key);
      if (!draft) continue;
      const [node, method] = JSON.parse(key.slice(prefix.length));
      if (!keep(node, method, draft.updated)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage is optional. */ }
}

export function pruneNodeDrafts(user: string, nodes: ReadonlySet<string>) {
  const methodNodes = new Set<string>();
  prune(user, (node, method) => {
    if (!nodes.has(node)) return false;
    if (method !== null) methodNodes.add(node);
    return true;
  });
  return methodNodes;
}

export function pruneMethodDrafts(user: string, node: string, catalog: Catalog, requestedAt = Infinity) {
  prune(user, (id, method, updated) => id !== node || method === null || updated >= requestedAt ||
    (Object.hasOwn(catalog, method) && catalog[method]?.type === 'method'));
}
