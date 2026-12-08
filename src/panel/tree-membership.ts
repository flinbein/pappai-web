import {useMemo} from 'react';
import type {DirectoryNode} from './api';

export function useMembershipTargets(nodes: DirectoryNode[]) {
  return useMemo(() => new Map<string,string>(nodes.flatMap(node =>
    node.type==='membership' && node.targetId ? [[node.id,node.targetId] as [string,string]] : [])),[nodes]);
}
