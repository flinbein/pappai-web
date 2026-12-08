import type { DirectoryNode, NodeType } from './api';

const paths: Record<NodeType, string> = {
  workspace: 'm3 11 9-7 9 7M5 10v10h14V10m-9 10v-6h4v6',
  team: 'M6 8a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m5 9v-2a4 4 0 0 0-3-3.9',
  app: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 5 3 3-3 3m6 0h4',
  user: 'M8.5 7.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M5 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2',
  profile: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10M10 3v6m4 0v6M6 15v6',
  client: 'M8 3v5m8-5v5M6 8h12v3a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5V8Zm6 8v5',
  membership: 'm10 14 4-4m-5 1-2 2a3 3 0 0 0 4 4l2-2m-2-6 2-2a3 3 0 0 1 4 4l-2 2',
};

export function TreeNodeIcon({ type, status }: Pick<DirectoryNode, 'type' | 'status'>) {
  return <svg className="node-symbol" data-state={type === 'team' ? undefined : status} aria-hidden="true" viewBox="0 0 24 24">
    <path d={paths[type]}/>
  </svg>;
}
