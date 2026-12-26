import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, Copy, Pencil, Play, RotateCw, Square } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { call, errorMessage } from './api';
import type { Catalog, DirectoryNode, Status } from './api';
import { Action } from './controls';
import type { Feedback } from './controls';
import { NodeActionLink } from './node-action-link';
import type { NodeNavigation } from './node-action-link';
import { snapshotReader } from './refresh-snapshot';
import { NodeStatusMark, nodeStatusLabel, TreeNodeIcon } from './tree-node-icon';
import { useNodeCatalog, useNodeOverviewEvent } from './node-catalog';
import { RpcError } from './transport';
import { formatSize } from '../logic/size-units';

// What the overview reads, each from the system method that the node's type offers (help lists it).
export interface OverviewData {
  node: {id: string; type: string; name: string; icon: string | null; description: string | null; parentId: string | null; version: number; account?: string};
  permissions: {permissions: unknown[] | null; version: number};
  files: {files: {open?: unknown[]; keys?: Record<string, unknown>}; version: number};
  env: {env: {inherit?: boolean; vars?: Record<string, unknown>}; version: number};
  limits: {limits: Record<string, unknown> | null; version: number};
  members: {members: string[]; version: number};
  memberships: {groups: string[]};
  lease: Record<string, unknown>;
}

const methods = {
  node: '$.node.get', permissions: '$.permissions.get', files: '$.files.get', env: '$.env.get', limits: '$.limits.get',
  members: '$.members.get', memberships: '$.memberships.list', lease: '$.lease.get',
} satisfies Record<keyof OverviewData, string>;

export type Field = keyof OverviewData;
type Failure = {error: string; retryable: boolean};
type Results = Partial<Record<Field, {value: unknown} | Failure>>;
const changes: Record<string, Field[]> = {
  '$.node.changed': ['node'],
  '$.permissions.changed': ['permissions'],
  '$.files.changed': ['files'],
  '$.env.changed': ['env'],
  '$.limits.changed': ['limits'],
  '$.members.changed': ['members'],
  '$.memberships.changed': ['memberships'],
  '$.lease.changed': ['lease'],
};

export function useOverview(id: string, catalog: Catalog | undefined, revision: number) {
  const {connection} = useNodeCatalog();
  const offered = JSON.stringify((Object.keys(methods) as Field[]).filter(field => catalog?.[methods[field]]?.type === 'method'));
  const [results, setResults] = useState<{owner: object; fields: Results}>();
  const active = useRef<object | undefined>(undefined);
  const fields = useMemo(() => {
    const owner = {};
    const readers = new Map<Field, () => Promise<void>>();
    for (const field of JSON.parse(offered) as Field[]) {
      readers.set(field, snapshotReader(async () => {
        try {
          return {value: await call(id, methods[field])};
        } catch (reason) {
          const denied = reason instanceof RpcError && (reason.code === 'pappai.permission_denied' || reason.code === 'pappai.not_found');
          return {error: errorMessage(reason), retryable: !denied};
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
  }, [id, offered]);

  useLayoutEffect(() => {
    active.current = fields.owner;
    return () => {active.current = undefined;};
  }, [fields]);
  useEffect(() => { if (connection !== null) void fields.refresh(); }, [fields, connection, revision]);
  useNodeOverviewEvent(event => {
    if (event.name === '$.access.changed') void fields.refresh();
    else if (changes[event.name]) void fields.refresh(changes[event.name]);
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

export function permissionSummary(data?: OverviewData['permissions']) {
  if (!data) return;
  if (data.permissions === null) return 'unrestricted';
  const count = Array.isArray(data.permissions) ? data.permissions.length : undefined;
  if (count === undefined) return;
  return count ? count + (count === 1 ? ' rule' : ' rules') : 'no rights';
}

const plural = (count: number, word: string) => count + ' ' + word + (count === 1 ? '' : 's');
export function filesSummary(data?: OverviewData['files']) {
  if (!data) return;
  const keys = Object.keys(data.files?.keys ?? {}).length;
  const open = data.files?.open?.length ?? 0;
  return plural(open, 'open rule') + ' · ' + plural(keys, 'own key');
}
export function envSummary(data?: OverviewData['env']) {
  if (!data) return;
  return plural(Object.keys(data.env?.vars ?? {}).length, 'variable') + (data.env?.inherit === false ? '' : ' · inherited');
}
export function limitsSummary(data?: OverviewData['limits']) {
  if (!data) return;
  const set = Object.entries(data.limits ?? {}).filter(([, value]) => value !== null && value !== undefined);
  const shown = (name: string, value: unknown) => typeof value === 'number' && (name === 'memory' || name === 'tmp')
    ? (({text, unit}) => text + ' ' + unit)(formatSize(value)) : String(value);
  return set.length ? set.map(([name, value]) => name + ' ' + shown(name, value)).join(' · ') : 'none';
}

export function OverviewHeading({node, status, warning, start, stop, restart, rename, changeIcon, feedback}: {
  node: DirectoryNode; status?: Status; warning?: string; start?: () => Promise<void>; stop?: () => Promise<void>; restart?: () => Promise<void>;
  rename?: () => void; changeIcon?: (trigger: HTMLElement) => void; feedback: Feedback;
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
  const lease = node.type === 'lease';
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
          <span className="overview-type">{typeLabel}</span>
          <code id="node-id" title={node.id}>{node.id}</code>
          <Action className="overview-icon-button" aria-label="Copy ID" title="Copy ID" feedback={feedback} run={async () => {
            await navigator.clipboard.writeText(node.id);
            setCopied(true);
          }}>{copied ? <Check size={16} aria-hidden="true"/> : <Copy size={16} aria-hidden="true"/>}</Action>
        </div>
        {(status || start) && <div className="overview-lifecycle" data-state={status} role="group" aria-label="Lifecycle">
          {status && statusText && <span id="node-status" data-state={status}><NodeStatusMark status={status}/>
            <span id={node.type === 'app' ? 'app-status' : undefined}>{statusText}</span></span>}
          {start && status !== 'running' && status !== 'stopping' && status !== 'unconfigured' && <Action id="lifecycle-start" className="overview-icon-button"
            title={lease ? 'Resume' : 'Start'} aria-label={lease ? 'Resume' : 'Start'}
            feedback={feedback} run={start}><Play size={14} fill="currentColor" aria-hidden="true"/></Action>}
          {restart && status === 'running' && <Action id="lifecycle-restart" className="overview-icon-button"
            title="Restart" aria-label="Restart" feedback={feedback} run={restart}><RotateCw size={14} aria-hidden="true"/></Action>}
          {stop && status === 'running' && <Action id="lifecycle-stop" className="overview-icon-button overview-stop"
            title={lease ? 'Suspend' : 'Stop'} aria-label={lease ? 'Suspend' : 'Stop'}
            feedback={feedback} run={stop}><Square size={13} fill="currentColor" aria-hidden="true"/></Action>}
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

export function OverviewNodeLink({node, choose, children}: {
  node: DirectoryNode; choose: (id: string) => void; children?: ReactNode;
}) {
  return <a className="overview-node-link" href={'/nodes/' + encodeURIComponent(node.id)} onClick={event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    choose(node.id);
  }}>{children ?? <><TreeNodeIcon {...node}/> {node.name}</>} <ArrowUpRight className="overview-link-arrow" size={15} aria-hidden="true"/></a>;
}

// A node the identity can see is a link with its icon and name; any other is shown by its ID (spec 13.2).
export function NodeReference({id, nodes, choose}: {id: string; nodes: DirectoryNode[]; choose: (id: string) => void}) {
  const node = nodes.find(candidate => candidate.id === id);
  return node ? <OverviewNodeLink node={node} choose={choose}/> : <code title="Not visible to this identity">{id}</code>;
}

export function OverviewNodeTable({title, nodes, choose}: {title: string; nodes: DirectoryNode[]; choose: (id: string) => void}) {
  return <section><h2>{title}</h2>
    {nodes.length ? <table className="overview-node-table" aria-label={title}><tbody>{nodes.map(node =>
      <tr key={node.id}><td><TreeNodeIcon {...node}/></td><td><OverviewNodeLink node={node} choose={choose}>{node.name}</OverviewNodeLink></td></tr>
    )}</tbody></table> : <p>No visible nodes.</p>}
  </section>;
}

export function OverviewIdTable({title, ids, nodes, choose, empty}: {title: string; ids: string[]; nodes: DirectoryNode[]; choose: (id: string) => void; empty: string}) {
  return <section><h2>{title}</h2>
    {ids.length ? <table className="overview-node-table" aria-label={title}><tbody>{ids.map(id =>
      <tr key={id}><td><NodeReference id={id} nodes={nodes} choose={choose}/></td></tr>)}</tbody></table> : <p>{empty}</p>}
  </section>;
}
