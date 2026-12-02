import {useEffect, useState} from 'react';
import {call} from './api';
import type {DirectoryNode} from './api';

const empty = new Map<string, string[]>();

export function useTeamMemberships(nodes: DirectoryNode[], owner: string | null, permissions: number, revision: number) {
  const teams = JSON.stringify(nodes.filter(node => node.type === 'team').map(node => node.id).sort());
  const [snapshot, setSnapshot] = useState<{owner: string; permissions: number; members: Map<string, string[]>}>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    const ids: string[] = JSON.parse(teams);
    void (async () => {
      const members = new Map<string, string[]>();
      for (let i = 0; active && i < ids.length; i += 8) {
        const batch = await Promise.all(ids.slice(i, i + 8).map(async id => {
          try {
            const result = await call<string[]>(id, '$.team.members.list');
            return [id, Array.isArray(result) ? result : []] as const;
          } catch {
            // A visible TEAM can still deny reading its explicit membership.
            return [id, [] as string[]] as const;
          }
        }));
        for (const [id, memberIds] of batch) members.set(id, memberIds);
      }
      if (active) setSnapshot({owner, permissions, members});
    })();
    return () => { active = false; };
  }, [teams, owner, permissions, revision]);
  return snapshot?.owner === owner && snapshot.permissions === permissions ? snapshot.members : empty;
}

export function visibleMembers(ids: string[] | undefined, nodes: ReadonlyMap<string, DirectoryNode>) {
  return [...new Set(ids)].flatMap(id => {
    const node = nodes.get(id);
    return node ? [node] : [];
  }).sort((left, right) => left.name.localeCompare(right.name));
}
