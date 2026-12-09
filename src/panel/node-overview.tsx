import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, Copy, Layers, Play, RotateCw, Square } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { call, errorMessage, statusLabel } from './api';
import type { Catalog, DirectoryNode, Status } from './api';
import type { ManifestSource } from './app-manifest';
import { Action, useMounted } from './controls';
import type { Feedback } from './controls';
import { NodeActionLink } from './node-action-link';
import type { NodeNavigation } from './node-action-link';
import { snapshotReader } from './refresh-snapshot';
import { TreeNodeIcon } from './tree-node-icon';
import { usePappaiEvent } from './use-pappai-event';

interface Pair { configuration: string; runner: string }
export interface AppSummary {
  profile?: string;
  lastIssue: string | null;
  manifestChanged: boolean;
  manifestUpdateError?: string | null;
  selected?: Pair | null;
  applied?: Pair | null;
}

interface OverviewData {
  app?: AppSummary;
  manifest?: ManifestSource;
  permissions?: { permissions: unknown[] | null };
  membership?: { targetId: string };
  memberships?: (DirectoryNode | string)[];
  scope?: { scope: string[] };
  email?: { email: string | null };
  environment?: { env: Record<string, string> };
}

const methods = {
  app: '$.app.get', manifest: '$.app.manifest.get',
  permissions: '$.permissions.get', membership: '$.membership.get', memberships: '$.memberships.list',
  scope: '$.profile.scope.get', email: '$.user.recovery.email.get', environment: '$.user.env.list',
} as const;

const changes = [
  '$.lifecycle.statusChanged', '$.node.contractChanged', '$.app.restarted', '$.app.lastIssueChanged',
  '$.app.manifest.sourceChanged', '$.permissions.changed', '$.memberships.changed', '$.user.recovery.email.changed',
];

export function useOverview(id: string, catalog: Catalog | undefined, revision: number) {
  const enabled = useMemo(() => Object.entries(methods).flatMap(([key, name]) =>
    catalog?.[name]?.type === 'method' ? [[key, name, catalog[name].version] as const] : []), [catalog]);
  const active = useRef<typeof enabled | undefined>(enabled);
  useLayoutEffect(()=>{
    active.current = enabled;
    return ()=>{active.current = undefined;};
  },[enabled]);
  const [snapshot, setSnapshot] = useState<{ enabled: typeof enabled; data: OverviewData }>();
  const reader = useMemo(() => snapshotReader(async () => Object.fromEntries((await Promise.all(enabled.map(
    async ([key, name, version]) => {
      try { return [key, await call(id, name, {}, version)] as const; }
      catch { return [key, undefined] as const; }
    }))).filter(([, value]) => value !== undefined)), data=>{
      if (active.current === enabled) setSnapshot({enabled,data});
    }), [id, enabled]);
  const refresh = useCallback(() => reader(), [reader]);
  useEffect(() => { void refresh(); }, [refresh, revision]);
  const events = changes.filter(name => catalog?.[name]?.type === 'event');
  const synchronize = useCallback(()=>{void refresh();}, [refresh]);
  usePappaiEvent({node:id, events}, synchronize, { disabled:events.length === 0, onSubscribed:synchronize });
  return { data: snapshot?.enabled === enabled ? snapshot.data : {}, refresh };
}

export function manifestMissing(source: ManifestSource | undefined) {
  if (!source || source.file) return false;
  return !source.manifest || !Object.keys(source.manifest).length;
}

export function permissionSummary(data: OverviewData['permissions']) {
  if (!data) return;
  if (data.permissions === null) return 'allow all';
  const count = Array.isArray(data.permissions) ? data.permissions.length : undefined;
  if (count === undefined) return;
  return count ? count + (count === 1 ? ' rule' : ' rules') : 'not set ⚠️';
}

export function activeMemberships(items: OverviewData['memberships']) {
  // Older controllers returned team IDs. They cannot identify membership nodes.
  if (!Array.isArray(items) || items.some(item => typeof item === 'string')) return;
  return items.filter((item): item is DirectoryNode =>
    typeof item !== 'string' && item.type === 'membership' && item.status === 'working');
}

export function OverviewHeading({node, status, warning, start, stop, restart, feedback}: {
  node: DirectoryNode; status?: Status; warning?: string; start?: () => Promise<void>; stop?: () => Promise<void>;
  restart?: () => Promise<void>; feedback: Feedback;
}) {
  const [copied, setCopied] = useState(false);
  const enabledLabel = ['user', 'client', 'profile', 'membership'].includes(node.type);
  const statusText = enabledLabel && status === 'working' ? 'Enabled'
    : enabledLabel && status === 'stopped' ? 'Disabled' : status && statusLabel[status];
  return <>
    <div className="overview-heading">
      <span id="node-type" className="overview-emblem" role="img" aria-label={node.type.toUpperCase()} title={node.type.toUpperCase()}>
        <TreeNodeIcon type={node.type} status={status}/>
      </span>
      <div className="overview-identity">
        <h1 id="node-name">{node.name}</h1>
        <div className="overview-identity-line">
          <code id="node-id" title={node.id}>{node.id}</code>
          <Action className="overview-icon-button" aria-label="Copy ID" title="Copy ID" feedback={feedback} run={async () => {
            await navigator.clipboard.writeText(node.id);
            setCopied(true);
          }}>{copied ? <Check size={16} aria-hidden="true"/> : <Copy size={16} aria-hidden="true"/>}</Action>
        </div>
        {(status || start || stop || restart) && <div className="overview-identity-line">
          {statusText && <span id="node-status" data-state={status}><span className="overview-status-dot" aria-hidden="true"/>
            <span id={node.type === 'app' ? 'app-status' : undefined}>{statusText}</span></span>}
          {start && status !== 'working' && status !== 'stopping' && <Action id={node.type === 'app' ? 'app-start' : 'lifecycle-start'} className="overview-icon-button"
            title={enabledLabel ? 'Enable' : 'Start'} aria-label={enabledLabel ? 'Enable' : 'Start'}
            feedback={feedback} run={start}><Play size={14} fill="currentColor" aria-hidden="true"/></Action>}
          {stop && (status === 'working' || status === 'error') && <Action id={node.type === 'app' ? 'app-stop' : 'lifecycle-stop'} className="overview-icon-button overview-stop"
            title={enabledLabel ? 'Disable' : 'Stop'} aria-label={enabledLabel ? 'Disable' : 'Stop'}
            feedback={feedback} run={stop}><Square size={13} fill="currentColor" aria-hidden="true"/></Action>}
          {restart && status === 'working' && <Action id="app-restart" className="overview-icon-button" title="Restart" aria-label="Restart"
            feedback={feedback} run={restart}><RotateCw size={16} aria-hidden="true"/></Action>}
        </div>}
      </div>
    </div>
    {warning && <p className="overview-warning" role="status" title={warning}>⚠️ {warning}</p>}
  </>;
}

export function OverviewRow({icon: Icon, label, value, navigation, path, id}: {
  icon: LucideIcon; label: string; value?: ReactNode; navigation?: NodeNavigation; path?: string; id?: string;
}) {
  const contents = <><Icon className="overview-row-icon" size={18} aria-hidden="true"/><span>{label}</span>
    <span className="overview-value">{value}</span>{path && <ChevronRight size={13} aria-hidden="true"/>}</>;
  return <li className="overview-row">{navigation && path
    ? <NodeActionLink {...navigation} path={path} id={id}>{contents}</NodeActionLink>
    : <div id={id}>{contents}</div>}</li>;
}

interface ExecutorSnapshot {
  active: number;
  slots?: { busy: number; limit: number };
  queue?: { pending: number; limit?: number };
}

export function OverviewExecutors({id, version}: {id: string; version: string}) {
  const [snapshot, setSnapshot] = useState<ExecutorSnapshot | null>();
  const [error, setError] = useState('');
  const mounted = useMounted();
  const read = useCallback(async () => {
    const result = await call<{snapshot: ExecutorSnapshot | null}>(id, '$.app.executors.get', {}, version);
    if (mounted.current) setSnapshot(result.snapshot);
  }, [id, version, mounted]);
  useEffect(() => {
    void read().catch(reason => { if (mounted.current) setError(errorMessage(reason)); });
  }, [read, mounted]);
  return <li className="overview-executors">
    <div className="overview-executors-heading">
      <Layers className="overview-row-icon" size={18} aria-hidden="true"/>
      <span>Executors</span>
      <Action className="overview-icon-button" aria-label="Refresh executor data" title="Refresh executor data"
        disabled={snapshot === undefined && !error} feedback={setError} run={read}>
        <RotateCw size={15} aria-hidden="true"/>
      </Action>
    </div>
    {snapshot && <dl className="overview-executor-values">
      {snapshot.slots && <div id="app-slots"><dt>Slots</dt><dd className="overview-value">{snapshot.slots.busy} / {snapshot.slots.limit}</dd></div>}
      <div id="app-active"><dt>Running executors</dt><dd className="overview-value">{snapshot.active}</dd></div>
      {snapshot.queue && <div id="app-queued"><dt>Work queue</dt><dd className="overview-value">
        {snapshot.queue.limit === undefined ? snapshot.queue.pending : snapshot.queue.pending + ' / ' + snapshot.queue.limit}
      </dd></div>}
    </dl>}
    {snapshot === null && <p id="executor-data" role="status">Executor data unavailable</p>}
    {snapshot === undefined && !error && <p id="executor-data" role="status">Loading executor data…</p>}
    {error && <p id="executor-data-error" role="alert">{error}</p>}
  </li>;
}

export function OverviewNodeLink({node, choose, children}: {
  node: DirectoryNode; choose: (id: string) => void; children?: ReactNode;
}) {
  return <a className="overview-node-link" href={'/nodes/' + encodeURIComponent(node.id)} onClick={event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    choose(node.id);
  }}>{children ?? node.name} <ArrowUpRight className="overview-link-arrow" size={15} aria-hidden="true"/></a>;
}

export function OverviewNodeTable({title, nodes, choose}: {title: string; nodes: DirectoryNode[]; choose: (id: string) => void}) {
  return <section><h2>{title}</h2>
    {nodes.length ? <table className="overview-node-table" aria-label={title}><tbody>{nodes.map(node =>
      <tr key={node.id}><td><TreeNodeIcon type={node.type} status={node.status}/></td><td><OverviewNodeLink node={node} choose={choose}/></td></tr>
    )}</tbody></table> : <p>No visible nodes.</p>}
  </section>;
}

export function OverviewMembershipTable({memberships, nodes, choose}: {
  memberships: DirectoryNode[]; nodes: DirectoryNode[]; choose: (id: string) => void;
}) {
  const teams = new Map(nodes.filter(node => node.type === 'team').map(node => [node.id,node]));
  return <section><h2>Active memberships</h2>
    {memberships.length ? <table className="overview-node-table overview-memberships" aria-label="Active memberships">
      <tbody>{memberships.map(membership=>{
        const team = teams.get(membership.parentId ?? '');
        return <tr key={membership.id}><td>
          <OverviewNodeLink node={membership} choose={choose}>
            <span className="overview-membership-node"><TreeNodeIcon type="membership" status={membership.status}/>{membership.name}</span>
            {team && <span className="overview-membership-team"><TreeNodeIcon type="team" status={team.status}/>{team.name}</span>}
          </OverviewNodeLink>
        </td></tr>;
      })}</tbody></table> : <p>No active memberships.</p>}
  </section>;
}
