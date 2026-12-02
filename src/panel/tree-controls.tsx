import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { call, errorMessage, rpc } from './api';
import type { Catalog, DirectoryNode } from './api';
import { Dialog, field } from './controls';
import { choices, createMethods } from './create-node';
import { RpcError } from './transport';
import { transferRequest } from './tree-actions';
import type { TransferMode, TreeRequest } from './tree-actions';

export const transferLabels: Record<TransferMode, {action: string; menu: string}> = {
  move: {action: 'Move', menu: 'Move to…'},
  clone: {action: 'Clone', menu: 'Clone to…'},
  member: {action: 'Add to team', menu: 'Add to team…'},
};

type Command = 'start' | 'stop' | 'rename' | 'delete';
const commands = {
  start: '$.lifecycle.start', stop: '$.lifecycle.stop', rename: '$.node.rename', delete: '$.node.delete',
};
export const commandRequest = (node: string, command: Command, data?: Record<string, unknown>): TreeRequest =>
  ({node, method: commands[command], data});

const features = ['$.node.get', ...Object.values(commands), ...Object.values(createMethods),
  '$.children.move', '$.children.clone', '$.team.members.add', '$.team.members.remove'];

export function treeActionChecks() {
  const catalogs = new Map<string, Promise<Catalog>>();
  function catalog(node: string) {
    let read = catalogs.get(node);
    if (!read) {
      read = rpc<Catalog>('help', {node, features, description: false});
      catalogs.set(node, read);
      void read.catch(() => catalogs.delete(node));
    }
    return read;
  }
  return async (request: TreeRequest, allowStructuralAncestor = false) => {
    const available = await catalog(request.node);
    const method = available[request.method];
    // Discover includes structural ancestors that can lack their own discover permit.
    if (method?.type !== 'method' && !(allowStructuralAncestor && Object.keys(available).length === 0)) return;
    const permission = await rpc<{allowed?: boolean; decision?: string}>('checkPermissions', {
      ...(request.data === undefined && {mode: 'withoutData'}), action: {type: 'call', ...request},
    });
    if (permission.allowed || permission.decision === 'allowed' || permission.decision === 'dependsOnData') {
      return {...request, version: method?.version};
    }
  };
}

export type CheckTreeAction = ReturnType<typeof treeActionChecks>;
export type AllowedTreeAction = NonNullable<Awaited<ReturnType<CheckTreeAction>>>;
export type NodeDialogAction = 'rename' | 'delete' | 'removeMember' | TransferMode;

const removeMemberRequest = (team: DirectoryNode, member: DirectoryNode): TreeRequest =>
  ({node: team.id, method: '$.team.members.remove', data: {memberId: member.id}});

type MenuItem = {label: string; href: string} | {label: string; request: AllowedTreeAction; command: 'start' | 'stop'; disabled: boolean} |
  {label: string; dialog: NodeDialogAction};

export function NodeTreeMenu({ node, memberTeam, x, y, checks, transfers, close, openDialog, lifecycle }: {
  node: DirectoryNode;
  memberTeam?: DirectoryNode;
  x: number;
  y: number;
  checks: CheckTreeAction;
  transfers: TransferMode[];
  close: (restoreFocus: boolean) => void;
  openDialog: (command: NodeDialogAction) => void;
  lifecycle: (request: AllowedTreeAction, command: 'start' | 'stop') => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<MenuItem[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setItems(undefined);
    setError('');
    if (memberTeam) {
      void checks(removeMemberRequest(memberTeam, node), true).then(request => {
        if (active) setItems(request ? [{label: 'Remove member', dialog: 'removeMember'}] : []);
      }, reason => { if (active) setError(errorMessage(reason)); });
      return () => { active = false; };
    }
    const candidates: Command[] = [];
    if (node.status) candidates.push('start', 'stop');
    if (node.type !== 'user') candidates.push('rename');
    if (node.type !== 'workspace') candidates.push('delete');
    const commands = candidates.map(async (command): Promise<MenuItem | undefined> => {
      const request = await checks(commandRequest(node.id, command,
        command === 'rename' ? undefined : {}));
      if (!request) return;
      if (command === 'start' || command === 'stop') {
        const disabled = node.status === 'stopping' || node.status === (command === 'start' ? 'working' : 'stopped');
        return {label: command === 'start' ? 'Start' : 'Stop', request, command, disabled};
      }
      return {label: command === 'rename' ? 'Rename…' : 'Delete…', dialog: command};
    });
    const creations = ['workspace', 'team'].includes(node.type) ? choices.filter(([type]) => type !== 'client').map(async ([type]) => {
      if (await checks({node: node.id, method: createMethods[type]})) {
        return {label: 'Create ' + type, href: '/nodes/' + encodeURIComponent(node.id) + '/create/' + type};
      }
    }) : [];
    void Promise.all([...commands, ...creations]).then(actions => {
      if (!active) return;
      const visible = actions.filter((action): action is MenuItem => action !== undefined);
      const deletion = visible.find(item => 'dialog' in item && item.dialog === 'delete');
      setItems([...visible.filter(item => item !== deletion),
        ...transfers.map(mode => ({label: transferLabels[mode].menu, dialog: mode})), ...(deletion ? [deletion] : [])]);
    }, reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [node.id, node.status, node.type, memberTeam, checks, transfers]);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.tree-more[aria-expanded=true]')) return;
      if (!menu.current?.contains(event.target as Node)) close(false);
    };
    const resize = () => close(true);
    const scroll = (event: Event) => { if (event.target !== menu.current) close(false); };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [close]);

  useLayoutEffect(() => {
    const popup = menu.current;
    if (!popup) return;
    const { width, height } = popup.getBoundingClientRect();
    popup.style.left = Math.max(6, Math.min(x, window.innerWidth - width - 6)) + 'px';
    popup.style.top = Math.max(6, Math.min(y, window.innerHeight - height - 6)) + 'px';
    if (!popup.contains(document.activeElement) || document.activeElement === popup) {
      (popup.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)') ?? popup).focus({preventScroll: true});
    }
  }, [x, y, items, error]);

  function keyboard(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close(true);
      return;
    }
    const entries = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)') ?? []);
    if (!entries.length) return;
    const current = entries.indexOf(document.activeElement as HTMLElement);
    const positions: Record<string, number> = {
      ArrowDown: (current + 1) % entries.length, ArrowUp: (current < 0 ? entries.length - 1 : current + entries.length - 1) % entries.length,
      Home: 0, End: entries.length - 1,
    };
    if (!(event.key in positions)) return;
    event.preventDefault();
    entries[positions[event.key]]?.focus();
  }

  return <div id="node-tree-menu" className="tree-menu" ref={menu} role="menu" tabIndex={-1}
    aria-label={'Actions for ' + node.name + (memberTeam ? ' in ' + memberTeam.name : '')} onKeyDown={keyboard}
    onContextMenu={event => event.preventDefault()} style={{left: x, top: y}}>
    {!items && <p role={error ? 'alert' : 'status'}>{error || 'Loading actions…'}</p>}
    {items?.length === 0 && <p role="status">No actions available.</p>}
    {items?.map(item => 'href' in item
      ? <Link key={item.label} role="menuitem" tabIndex={-1} to={item.href} onClick={() => close(false)}>{item.label}</Link>
      : <button key={item.label} role="menuitem" tabIndex={-1} type="button"
        disabled={'disabled' in item && item.disabled}
        className={'dialog' in item && (item.dialog === 'delete' || item.dialog === 'removeMember') ? 'tree-danger' : undefined}
        onClick={() => 'dialog' in item ? openDialog(item.dialog) : lifecycle(item.request, item.command)}>{item.label}</button>)}
  </div>;
}

export function permittedTransfer(check: CheckTreeAction, mode: TransferMode, source: DirectoryNode, target: DirectoryNode,
  index: ReadonlyMap<string, DirectoryNode>) {
  const request = transferRequest(mode, source, target, index);
  return request ? check(request, true) : Promise.resolve(undefined);
}

function nodePath(node: DirectoryNode, index: ReadonlyMap<string, DirectoryNode>) {
  const names = [node.name];
  let parent = index.get(node.parentId ?? '');
  while (parent) {
    names.unshift(parent.name);
    parent = index.get(parent.parentId ?? '');
  }
  return names.join(' / ') + ' · ' + node.id;
}

type DeleteWarning = {code: 'STOP_UNCONFIRMED'; appIds: string[]} | {code: 'CLEANUP_PENDING'; runner: string};
type DeleteResult = {warnings: DeleteWarning[]};
function stopWarning(appIds: string[]) {
  return 'Could not confirm executor stop' + (appIds.length ? ' for ' + appIds.join(', ') : '') + '.';
}

export function deleteWarnings(warnings: DeleteWarning[], node: DirectoryNode) {
  return 'Deleted ' + node.name + '. ' + warnings.map(warning => warning.code === 'CLEANUP_PENDING'
    ? 'Cleanup is pending for runner ' + warning.runner + '.' : stopWarning(warning.appIds)).join(' ');
}

export function TreeActionDialog({ source, memberTeam, action, index, checks, busy, close, run, transfer, refresh, deleted, memberRemoved }: {
  source: DirectoryNode;
  memberTeam?: DirectoryNode;
  action: NodeDialogAction;
  index: ReadonlyMap<string, DirectoryNode>;
  checks: CheckTreeAction;
  busy: boolean;
  close: () => void;
  run: (operation: () => Promise<void>, fail: (message: string) => void) => void;
  transfer: (mode: TransferMode, source: DirectoryNode, target: DirectoryNode, request: AllowedTreeAction) => Promise<void>;
  refresh: () => Promise<void>;
  deleted: (source: DirectoryNode, result: DeleteResult) => Promise<void>;
  memberRemoved: (member: DirectoryNode, team: DirectoryNode) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [force, setForce] = useState(false);
  const [targets, setTargets] = useState<{node: DirectoryNode; request: AllowedTreeAction}[]>();
  const [targetId, setTargetId] = useState('');
  useEffect(() => {
    if (action === 'rename' || action === 'delete' || action === 'removeMember') return;
    let active = true;
    setTargets(undefined);
    setError('');
    void (async () => {
      const candidates = [...index.values()].filter(node => transferRequest(action, source, node, index));
      const allowed: NonNullable<typeof targets> = [];
      for (let offset = 0; active && offset < candidates.length; offset += 8) {
        const batch = await Promise.all(candidates.slice(offset, offset + 8).map(async node => ({
          node, request: await permittedTransfer(checks, action, source, node, index),
        })));
        for (const {node, request} of batch) if (request) allowed.push({node, request});
      }
      if (active) setTargets(allowed);
    })().catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [action, source.id, source.type, source.parentId, index, checks]);

  const title = action === 'removeMember' ? 'Remove member' : action === 'rename' ? 'Rename' : action === 'delete' ? (force ? 'Force delete' : 'Delete') : transferLabels[action].action;
  const target = targets?.find(({node}) => node.id === targetId);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const name = field(event.currentTarget, 'name').trim();
    run(async () => {
      if (action === 'rename') {
        if (!name) throw Error('Enter a name.');
        const request = await checks(commandRequest(source.id, 'rename', {name}));
        if (!request) throw Error('You do not have permission to rename this node to that name.');
        await call(source.id, request.method, request.data, request.version);
        await refresh();
      } else if (action === 'delete') {
        const request = await checks(commandRequest(source.id, 'delete', force ? {force: true} : {}));
        if (!request) throw Error('You do not have permission to delete this node.');
        let result: DeleteResult;
        try {
          result = await call<DeleteResult>(source.id, request.method, request.data, request.version);
        } catch (reason) {
          const data = reason instanceof RpcError ? reason.data as Partial<DeleteWarning> | undefined : undefined;
          if (!force && (data?.code === 'STOP_UNCONFIRMED' || errorMessage(reason) === 'Could not confirm executor stop')) {
            setForce(true);
            setError(stopWarning(data?.code === 'STOP_UNCONFIRMED' ? data.appIds ?? [] : []));
            await refresh();
            return;
          }
          throw reason;
        }
        await deleted(source, result);
      } else if (action === 'removeMember') {
        if (!memberTeam) throw Error('Team is unavailable.');
        const request = await checks(removeMemberRequest(memberTeam, source), true);
        if (!request) throw Error('You do not have permission to remove this member.');
        await call(request.node, request.method, request.data, request.version);
        await memberRemoved(source, memberTeam);
      } else if (target) {
        await transfer(action, source, target.node, target.request);
      }
      close();
    }, setError);
  }

  return <Dialog id="node-tree-dialog" labelledBy="node-tree-dialog-title" busy={busy} close={close}>
    <h2 id="node-tree-dialog-title">{action === 'removeMember'
      ? `Remove ${source.name} from ${memberTeam?.name}?` : `${title} ${source.name}`}</h2>
    <form onSubmit={submit}>
      {action === 'rename' && <label>Name<input name="name" defaultValue={source.name} maxLength={255} required autoFocus /></label>}
      {action === 'delete' && <p>{force
        ? 'Force delete removes the node even if an executor is still running.'
        : source.type === 'team' ? 'This permanently deletes the team and its structural descendants.'
          : 'This permanently deletes the node and its data.'}</p>}
      {action !== 'rename' && action !== 'delete' && action !== 'removeMember' && <>
        {targets === undefined && !error && <p role="status">Checking destinations…</p>}
        {targets?.length === 0 && <p role="status">No destinations available.</p>}
        {!!targets?.length && <label>Destination<select value={targetId} onChange={event => setTargetId(event.target.value)} required>
          <option value="">Choose a destination</option>
          {targets.map(({node}) => <option key={node.id} value={node.id}>{nodePath(node, index)}</option>)}
        </select></label>}
      </>}
      <p role="alert">{error}</p>
      <div className="app-actions">
        <button type="button" className="secondary" onClick={close} disabled={busy} autoFocus={action === 'delete' || action === 'removeMember'}>Cancel</button>
        <button type="submit" className={action === 'delete' || action === 'removeMember' ? 'tree-danger-action' : undefined}
          disabled={busy || (action !== 'rename' && action !== 'delete' && action !== 'removeMember' && !target)}>{busy ? 'Working…' : title}</button>
      </div>
    </form>
  </Dialog>;
}
