import type { DirectoryNode } from './api';

export type TransferMode = 'move' | 'clone' | 'member';
export interface TreeRequest {
  node: string;
  method: string;
  data?: Record<string, unknown>;
  // The method the caller needs on the source node as well ($.node.move, $.node.clone).
  source?: {node: string; method: string};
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

// docs/workspace.md: a move or clone is called on the destination's `+`; a member is added with $.members.add on a TEAM.
// Only the workspace and TEAMs hold TEAMs, USERs and APPs; a LEASE stays under its APP or USER.
export function transferRequest(mode: TransferMode, source: DirectoryNode, target: DirectoryNode,
  nodes: ReadonlyMap<string, DirectoryNode>): TreeRequest | undefined {
  if (mode === 'member') {
    if (target.type !== 'team' || !['app', 'user', 'team'].includes(source.type) || source.id === target.id) return;
    return {node: target.id, method: '$.members.add', data: {node: source.id}};
  }
  if (source.type === 'workspace' || source.type === 'lease') return;
  if (!['workspace', 'team'].includes(target.type)) return;
  if (ancestors(target.id, nodes).has(source.id)) return;
  if (mode === 'move' && target.id === source.parentId) return;
  return {node: target.id + '/+', method: '$.new.' + mode, data: {node: source.id}, source: {node: source.id, method: '$.node.' + mode}};
}
