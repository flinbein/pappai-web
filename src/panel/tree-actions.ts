import type { DirectoryNode } from './api';

export type TransferMode = 'move' | 'clone' | 'member';
export interface TreeRequest {
  node: string;
  method: string;
  data?: Record<string, unknown>;
}

export function transferMode({ ctrlKey, shiftKey }: { ctrlKey: boolean; shiftKey: boolean }): TransferMode {
  if (!ctrlKey) return 'move';
  return shiftKey ? 'member' : 'clone';
}

function ancestors(id: string | null, nodes: ReadonlyMap<string, DirectoryNode>) {
  const chain = new Set<string>();
  while (id && !chain.has(id)) {
    chain.add(id);
    id = nodes.get(id)?.parentId ?? null;
  }
  return chain;
}

export function transferRequest(mode: TransferMode, source: DirectoryNode, target: DirectoryNode,
  nodes: ReadonlyMap<string, DirectoryNode>): TreeRequest | undefined {
  if (mode === 'member') {
    if (target.type !== 'team' || !['app', 'user', 'profile', 'team'].includes(source.type)
      || ancestors(target.id, nodes).has(source.id)) return;
    return {node: target.id, method: '$.children.createMembership', data: {target: source.id}};
  }
  if (source.type === 'workspace' || source.type === 'client') return;
  if (mode === 'clone' && target.type !== 'team') return;
  if (mode === 'move' && !['workspace', 'team'].includes(target.type)) return;
  if (source.type === 'membership' && target.type !== 'team') return;
  const targetAncestors = ancestors(target.id, nodes);
  if (mode === 'move' && (targetAncestors.has(source.id) || target.id === source.parentId)) return;
  const anchor = [...ancestors(source.parentId, nodes)].find(id => targetAncestors.has(id));
  if (anchor) return {node: anchor, method: '$.children.' + mode, data: {source: source.id, target: target.id}};
}
