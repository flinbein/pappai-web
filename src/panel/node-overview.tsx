import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, Copy, Layers, Pencil, Play, RotateCw, Square } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { call, errorMessage } from './api';
import type { Catalog, DirectoryNode, Status } from './api';
import type { ManifestSource } from './app-manifest';
import { Action } from './controls';
import type { Feedback } from './controls';
import { NodeActionLink } from './node-action-link';
import type { NodeNavigation } from './node-action-link';
import { snapshotReader } from './refresh-snapshot';
import { NodeStatusMark, nodeStatusLabel, TreeNodeIcon } from './tree-node-icon';
import { useNodeCatalog, useNodeOverviewEvent } from './node-catalog';
import { RpcError } from './transport';
import type { Options } from './app-configuration';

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
  app: AppSummary;
  manifest: ManifestSource;
  permissions: { permissions: unknown[] | null };
  membership: { targetId: string };
  memberships: (DirectoryNode | string)[];
  scope: { scope: string[] };
  email: { email: string | null };
  environment: { env: Record<string, string> };
  options: { options: Options };
  executors: { snapshot: ExecutorSnapshot | null };
}

const methods = {
  app: '$.app.get', manifest: '$.app.manifest.get',
  permissions: '$.permissions.get', membership: '$.membership.get', memberships: '$.memberships.list',
  scope: '$.profile.scope.get', email: '$.user.recovery.email.get', environment: '$.user.env.list',
  options: '$.app.options.get', executors: '$.app.executors.get',
} satisfies Record<keyof OverviewData, string>;

type Field = keyof OverviewData;
type Failure = {error: string; retryable: boolean};
type Results = Partial<Record<Field, {value: unknown} | Failure>>;
const changes: Record<string, Field[]> = {
  '$.lifecycle.statusChanged': ['app','executors'],
  '$.app.restarted': ['app','manifest','options','executors'],
  '$.app.lastIssueChanged': ['app'],
  '$.app.manifest.sourceChanged': ['app','manifest','options'],
  '$.permissions.changed': ['permissions'],
  '$.memberships.changed': ['memberships'],
  '$.user.recovery.email.changed': ['email'],
};

export function useOverview(id: string, catalog: Catalog | undefined, revision: number) {
  const {connection} = useNodeCatalog();
  const versions = JSON.stringify(Object.values(methods).map(name => catalog?.[name]?.type === 'method'
    ? catalog[name].version : null));
  const [results, setResults] = useState<{owner: object; fields: Results}>();
  const active = useRef<object | undefined>(undefined);
  const fields = useMemo(() => {
    const owner = {};
    const advertised: (string | null)[] = JSON.parse(versions);
    const readers = new Map<Field, () => Promise<void>>();
    for (const [index, field] of (Object.keys(methods) as Field[]).entries()) {
      const version = advertised[index];
      if (version === null) continue;
      readers.set(field, snapshotReader(async () => {
        try {
          return {value: await call(id, methods[field], {}, version)};
        } catch (reason) {
          const error = errorMessage(reason);
          const denied = reason instanceof RpcError && ['Permission denied','Unknown system method'].includes(error);
          return {error, retryable:!denied};
        }
      }, result => {
        if (active.current !== owner) return;
        setResults(previous => ({owner, fields:{
          ...(previous?.owner === owner ? previous.fields : {}), [field]:result,
        }}));
      }));
    }
    const refresh = async (keys: Iterable<Field> = readers.keys()) => {
      await Promise.all(Array.from(keys, key => readers.get(key)?.()));
    };
    return {owner, readers, refresh};
  }, [id, versions]);

  useLayoutEffect(() => {
    active.current = fields.owner;
    return () => {active.current = undefined;};
  }, [fields]);
  useEffect(() => { if (connection !== null) void fields.refresh(); }, [fields, connection, revision]);
  useNodeOverviewEvent(event => {
    const keys = changes[event.event];
    if (event.event === '$.effectivePermissions.invalidated') void fields.refresh();
    else if (keys) void fields.refresh(keys);
  });

  const current = results?.owner === fields.owner ? results.fields : {};
  const data = Object.fromEntries(Object.entries(current).flatMap(([key, result]) =>
    'value' in result ? [[key, result.value]] : [])) as Partial<OverviewData>;
  return {
    data, refresh:fields.refresh,
    failure: (key: Field) => {
      const result = current[key];
      return result && 'error' in result ? result : undefined;
    },
    pending: (key: Field) => fields.readers.has(key) && !current[key],
  };
}

export function manifestMissing(source: ManifestSource | undefined) {
  if (!source || source.file) return false;
  return !source.manifest || !Object.keys(source.manifest).length;
}

export function permissionSummary(data?: OverviewData['permissions']) {
  if (!data) return;
  if (data.permissions === null) return 'allow all';
  const count = Array.isArray(data.permissions) ? data.permissions.length : undefined;
  if (count === undefined) return;
  return count ? count + (count === 1 ? ' rule' : ' rules') : 'not set ⚠️';
}

export function activeMemberships(items?: OverviewData['memberships']) {
  // Older controllers returned team IDs. They cannot identify membership nodes.
  if (!Array.isArray(items) || items.some(item => typeof item === 'string')) return;
  return items.filter((item): item is DirectoryNode =>
    typeof item !== 'string' && item.type === 'membership' && item.status === 'working');
}

export function OverviewHeading({node, status, warning, start, stop, restart, rename, changeIcon, feedback}: {
  node: DirectoryNode; status?: Status; warning?: string; start?: () => Promise<void>; stop?: () => Promise<void>;
  restart?: () => Promise<void>; rename?: () => void; changeIcon?: (trigger: HTMLElement) => void; feedback: Feedback;
}) {
  const press = useRef<{id: number; x: number; y: number; time: number} | null>(null);
  function moved(event: PointerEvent) {
    const start = press.current;
    return !start || start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10;
  }
  const touchRename = rename ? {
    onPointerDown: (event: PointerEvent) => {
      press.current = event.pointerType === 'touch' && event.isPrimary
        ? {id:event.pointerId, x:event.clientX, y:event.clientY, time:performance.now()} : null;
    },
    onPointerMove: (event: PointerEvent) => {if (moved(event)) press.current = null;},
    onPointerCancel: () => {press.current = null;},
    onLostPointerCapture: () => {press.current = null;},
    onPointerUp: (event: PointerEvent) => {
      const start = press.current;
      const held = start && !moved(event) && performance.now() - start.time >= 500;
      press.current = null;
      if (held) rename();
    },
    onContextMenu: (event: React.MouseEvent) => {if (press.current) event.preventDefault();},
  } : undefined;
  const [copied, setCopied] = useState(false);
  const enabledLabel = ['user', 'client', 'profile', 'membership'].includes(node.type);
  const statusText = nodeStatusLabel(node.type, status);
  const emblem = <TreeNodeIcon type={node.type} icon={node.icon}/>;
  const typeLabel = node.type.toUpperCase();
  return <>
    <div className="overview-heading">
      {changeIcon
        ? <button id="node-type" className="overview-emblem" type="button" aria-label="Change node icon"
            aria-description={typeLabel} aria-haspopup="dialog" title={'Change icon · ' + typeLabel}
            onClick={event => changeIcon(event.currentTarget)}>{emblem}</button>
        : <span id="node-type" className="overview-emblem" role="img" aria-label={typeLabel} title={typeLabel}>{emblem}</span>}
      <div className="overview-identity">
        <div className="overview-name">
          <h1 id="node-name" {...touchRename} data-touch-rename={rename ? '' : undefined}>{node.name}</h1>
          {rename && <button type="button" className="overview-icon-button overview-rename" aria-label="Rename node"
            title="Rename node" onClick={rename}><Pencil size={15} aria-hidden="true"/></button>}
        </div>
        <div className="overview-identity-line">
          <code id="node-id" title={node.id}>{node.id}</code>
          <Action className="overview-icon-button" aria-label="Copy ID" title="Copy ID" feedback={feedback} run={async () => {
            await navigator.clipboard.writeText(node.id);
            setCopied(true);
          }}>{copied ? <Check size={16} aria-hidden="true"/> : <Copy size={16} aria-hidden="true"/>}</Action>
        </div>
        {(status || start) && <div className="overview-lifecycle" data-state={status} role="group" aria-label="Lifecycle">
          {status && statusText && <span id="node-status" data-state={status}><NodeStatusMark status={status}/>
            <span id={node.type === 'app' ? 'app-status' : undefined}>{statusText}</span></span>}
          {start && status !== 'working' && status !== 'stopping' && <Action id={node.type === 'app' ? 'app-start' : 'lifecycle-start'} className="overview-icon-button"
            title={enabledLabel ? 'Enable' : 'Start'} aria-label={enabledLabel ? 'Enable' : 'Start'}
            feedback={feedback} run={start}><Play size={14} fill="currentColor" aria-hidden="true"/></Action>}
          {stop && status === 'working' && <Action id={node.type === 'app' ? 'app-stop' : 'lifecycle-stop'} className="overview-icon-button overview-stop"
            title={enabledLabel ? 'Disable' : 'Stop'} aria-label={enabledLabel ? 'Disable' : 'Stop'}
            feedback={feedback} run={stop}><Square size={13} fill="currentColor" aria-hidden="true"/></Action>}
          {restart && status === 'working' && <Action id="app-restart" className="overview-icon-button" title="Restart" aria-label="Restart"
            feedback={feedback} run={restart}><RotateCw size={14} aria-hidden="true"/></Action>}
        </div>}
      </div>
    </div>
    {warning && <p className="overview-warning" role="status" title={warning}>⚠️ {warning}</p>}
  </>;
}

export function OverviewRow({icon: Icon, label, value, navigation, path, id, retry}: {
  icon: LucideIcon; label: string; value?: ReactNode; navigation?: NodeNavigation; path?: string; id?: string; retry?: () => void;
}) {
  const contents = <><Icon className="overview-row-icon" size={18} aria-hidden="true"/><span>{label}</span>
    <span className="overview-value">{value}</span>{path && <ChevronRight size={13} aria-hidden="true"/>}</>;
  return <li className="overview-row">{navigation && path
    ? <NodeActionLink {...navigation} path={path} id={id}>{contents}</NodeActionLink>
    : <div id={id}>{contents}</div>}
    {retry && <button type="button" className="overview-row-retry overview-icon-button" title={'Retry ' + label}
      aria-label={'Retry ' + label} onClick={retry}><RotateCw size={14} aria-hidden="true"/></button>}</li>;
}

interface ExecutorSnapshot {
  active: number;
  slots?: { busy: number; limit: number };
  queue?: { pending: number; limit?: number };
}

export function OverviewExecutors({snapshot, pending, failure, refresh}: {
  snapshot?: ExecutorSnapshot | null; pending: boolean; failure?: Failure; refresh: () => Promise<void>;
}) {
  return <li className="overview-executors">
    <div className="overview-executors-heading">
      <Layers className="overview-row-icon" size={18} aria-hidden="true"/>
      <span>Executors</span>
      <Action className="overview-icon-button" aria-label="Refresh executor data" title="Refresh executor data"
        disabled={pending} feedback={() => {}} run={refresh}>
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
    {pending && <p id="executor-data" role="status">Loading executor data…</p>}
    {failure && <p id="executor-data-error" role="status" title={failure.error}>Executor data unavailable</p>}
  </li>;
}

export function OverviewNodeLink({node, choose, children}: {
  node: DirectoryNode; choose: (id: string) => void; children?: ReactNode;
}) {
  return <a className="overview-node-link" href={'/nodes/' + encodeURIComponent(node.id)} onClick={event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    choose(node.id);
  }}>{children ?? <><TreeNodeIcon {...node}/> {node.name}</>} <ArrowUpRight className="overview-link-arrow" size={15} aria-hidden="true"/></a>;
}

export function OverviewNodeTable({title, nodes, choose}: {title: string; nodes: DirectoryNode[]; choose: (id: string) => void}) {
  return <section><h2>{title}</h2>
    {nodes.length ? <table className="overview-node-table" aria-label={title}><tbody>{nodes.map(node =>
      <tr key={node.id}><td><TreeNodeIcon {...node}/></td><td><OverviewNodeLink node={node} choose={choose}>{node.name}</OverviewNodeLink></td></tr>
    )}</tbody></table> : <p>No visible nodes.</p>}
  </section>;
}

export function OverviewMembershipTable({memberships, nodes, choose}: {
  memberships: DirectoryNode[]; nodes: DirectoryNode[]; choose: (id: string) => void;
}) {
  const directory = new Map(nodes.map(node => [node.id,node]));
  return <section><h2>Active memberships</h2>
    {memberships.length ? <table className="overview-node-table overview-memberships" aria-label="Active memberships">
      <tbody>{memberships.map(membership=>{
        const current = directory.get(membership.id);
        const team = directory.get(membership.parentId ?? '');
        return <tr key={membership.id}><td>
          <OverviewNodeLink node={membership} choose={choose}>
            <span className="overview-membership-node">
              <TreeNodeIcon {...membership} icon={current ? current.icon : membership.icon}/>{membership.name}
            </span>
            {team?.type === 'team' && <span className="overview-membership-team"><TreeNodeIcon {...team}/>{team.name}</span>}
          </OverviewNodeLink>
        </td></tr>;
      })}</tbody></table> : <p>No active memberships.</p>}
  </section>;
}
