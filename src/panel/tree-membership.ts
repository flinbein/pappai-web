import {useEffect, useState} from 'react';
import {call} from './api';
import type {DirectoryNode} from './api';

const empty = new Map<string, string>();

export function useMembershipTargets(nodes: DirectoryNode[], owner: string | null, permissions: number) {
  const memberships = JSON.stringify(nodes.filter(node => node.type === 'membership').map(node => node.id).sort());
  const [snapshot, setSnapshot] = useState<{owner: string; permissions: number; targets: Map<string, string>}>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    const ids: string[] = JSON.parse(memberships);
    void (async () => {
      const targets = new Map<string, string>();
      for (let offset = 0; active && offset < ids.length; offset += 8) {
        const batch = await Promise.allSettled(ids.slice(offset, offset + 8).map(async id => {
          const {targetId} = await call<{targetId: string}>(id, '$.membership.get');
          return [id, targetId] as const;
        }));
        for (const result of batch) {
          if (result.status === 'fulfilled') targets.set(...result.value);
        }
      }
      if (active) setSnapshot({owner, permissions, targets});
    })();
    return () => { active = false; };
  }, [memberships, owner, permissions]);
  return snapshot?.owner === owner && snapshot.permissions === permissions ? snapshot.targets : empty;
}
