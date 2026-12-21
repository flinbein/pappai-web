import type { ReactElement } from 'react';
import { statusLabel } from './api';
import type { DirectoryNode, NodeType, Status } from './api';
import './node-status.css';

const paths: Record<NodeType, string> = {
  workspace: 'm3 11 9-7 9 7M5 10v10h14V10m-9 10v-6h4v6',
  team: 'M6 8a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m5 9v-2a4 4 0 0 0-3-3.9',
  app: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 5 3 3-3 3m6 0h4',
  user: 'M8.5 7.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M5 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2',
  lease: 'M14.5 4a5.5 5.5 0 1 1-4.9 8L4 17.6V20h3v-2h2v-2h2l1.4-1.4A5.5 5.5 0 0 1 14.5 4Zm1.5 3.5h.01',
};

// The marks follow the v1 lifecycle look: running filled, stopping a ring, stopped a square, error a cross.
const markOf: Record<Status, 'working' | 'stopping' | 'stopped' | 'error'> = {
  running: 'working', stopping: 'stopping', stopped: 'stopped', suspended: 'stopped', unconfigured: 'stopped', error: 'error',
};
const statusMarks: Record<'working' | 'stopping' | 'stopped' | 'error', ReactElement> = {
  working: <circle cx="6" cy="6" r="4.3" fill="currentColor"/>,
  stopping: <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="2"/>,
  stopped: <rect x="2" y="2" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="2"/>,
  error: <path d="m2.8 2.8 6.4 6.4m0-6.4-6.4 6.4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>,
};

export function lifecycleStatus(type: NodeType, status: Status | undefined) {
  return type === 'app' || type === 'lease' || type === 'user' ? status : undefined;
}

export function nodeStatusLabel(type: NodeType, status: Status | undefined) {
  if (!status) return;
  if (type === 'lease' && status === 'running') return 'Active';
  return statusLabel[status];
}

export function NodeStatusMark({ status }: { status: Status }) {
  const mark = markOf[status] ?? 'stopped';
  return <svg className="node-status-mark" data-state={mark} aria-hidden="true" viewBox="0 0 12 12">
    {statusMarks[mark]}
  </svg>;
}

export function TreeNodeIcon({ type, status, icon }: Pick<DirectoryNode, 'type' | 'status' | 'icon'>) {
  const state = lifecycleStatus(type, status);
  const symbol = icon ? <span className="node-symbol node-emoji" aria-hidden="true">{icon}</span>
    : <svg className="node-symbol" aria-hidden="true" viewBox="0 0 24 24">
    <path d={paths[type] ?? paths.app}/>
  </svg>;
  return state ? <span className="node-icon-with-status">
    {symbol}<span className="node-icon-badge"><NodeStatusMark status={state}/></span>
  </span> : symbol;
}
