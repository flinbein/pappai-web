import {useLayoutEffect, useState} from 'react';

export function useTreeExpansion(user: string | null, tree: string, initial: readonly string[] = []) {
  const key = 'pappai.tree.' + JSON.stringify([user, tree]);
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw !== null) {
        const value: unknown = JSON.parse(raw);
        if (Array.isArray(value) && value.every(id => typeof id === 'string')) return new Set(value);
      }
    } catch { /* Use the defaults when storage is unavailable. */ }
    return new Set(initial);
  });
  useLayoutEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify([...expanded])); }
    catch { /* Keep the changes in memory. */ }
  }, [key, expanded]);
  return [expanded, setExpanded] as const;
}

export function treeBranch(expanded: Set<string>, id: string, open = !expanded.has(id)) {
  if (expanded.has(id) === open) return expanded;
  const next = new Set(expanded);
  if (open) next.add(id);
  else next.delete(id);
  return next;
}
