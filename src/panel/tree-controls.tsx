import {useState} from 'react';
import type {FormEvent} from 'react';
import {call, errorMessage, rpc, statusLabel} from './api';
import type {Catalog, DirectoryNode} from './api';
import {Dialog, field} from './controls';
import {createMethods} from './create-node';
import {TreeMenu} from './tree-menu';
import {TreeNodeIcon} from './tree-node-icon';
import {RpcError} from './transport';
import type {TransferMode, TreeRequest} from './tree-actions';

export const transferLabels: Record<TransferMode, {action: string; menu: string}> = {
  move: {action: 'Move', menu: 'Move here'},
  clone: {action: 'Copy', menu: 'Copy here'},
  member: {action: 'Add as member', menu: 'Add as member'},
};

export type LifecycleCommand = 'start' | 'stop' | 'restart';
type Command = LifecycleCommand | 'rename' | 'delete';
const commands = {
  start: '$.lifecycle.start', stop: '$.lifecycle.stop', restart: '$.app.restart', rename: '$.node.rename', delete: '$.node.delete',
};
export const commandRequest = (node: string, command: Command, data?: Record<string, unknown>): TreeRequest =>
  ({node, method: commands[command], data});

const features = ['$.children.move', '$.children.clone', '$.children.createMembership'];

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
const createActions = ['team', 'app', 'profile', 'user'] as const;
type CreateAction = typeof createActions[number] | 'client';
export type NodeDialogAction = 'rename' | 'delete' | CreateAction;

const icons = {
  show: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  hide: 'm3 3 18 18 M9.5 6.2C10.3 6.1 11.1 6 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.5 M6 7.7A18 18 0 0 0 2 12s3.5 6 10 6c1.5 0 2.8-.3 4-.8 M9 10.5A3 3 0 0 0 13.5 15',
  rename: 'm4 16 11-11 4 4L8 20H4Z M13 7l4 4',
  icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm-4-7a5 5 0 0 0 8 0M9 10h.01M15 10h.01',
  delete: 'M4 6h16 M9 6V3h6v3 M6 6l1 14h10l1-14 M10 10v6 M14 10v6',
  start: 'm7 4 13 8-13 8Z', stop: 'M6 6h12v12H6z',
  restart: 'M4 11a8 8 0 1 1 2.5 6.7 M4 5v6h6',
};

export function TreeActionIcon({name}: {name: keyof typeof icons}) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[name]} /></svg>;
}

export function TreeHiddenToggle({pressed, label, toggle}: {pressed:boolean;label:string;toggle():void}) {
  return <button className="tree-hidden-toggle tree-entry-action" type="button" aria-pressed={pressed}
    title={label} aria-label={label} onClick={toggle}>
    <TreeActionIcon name={pressed ? 'hide' : 'show'}/>
  </button>;
}

function QuickAction({label, icon, handle, disabled, danger}: {
  label: string; icon: keyof typeof icons; handle: () => void; disabled?: boolean; danger?: boolean;
}) {
  return <button role="menuitem" tabIndex={-1} type="button" title={label} aria-label={label}
    disabled={disabled} className={danger ? 'tree-danger' : undefined} onClick={handle}><TreeActionIcon name={icon} /></button>;
}

export function NodeTreeMenu({node, source, x, y, hidden, transfers, close, openDialog, changeIcon, lifecycle, toggleHidden, transfer}: {
  node: DirectoryNode;
  source?: DirectoryNode;
  x: number;
  y: number;
  hidden: boolean;
  transfers: TransferMode[];
  close: (restoreFocus: boolean) => void;
  openDialog: (command: NodeDialogAction) => void;
  changeIcon?: () => void;
  lifecycle: (command: LifecycleCommand) => void;
  toggleHidden: () => void;
  transfer: (mode: TransferMode) => void;
}) {
  return <TreeMenu id="node-tree-menu" label={'Actions for ' + node.name} x={x} y={y} close={close}>
    <div className="tree-quick-actions" role="group" aria-label="Node actions">
      {node.type !== 'workspace' && <QuickAction label={hidden ? 'Show' : 'Hide'} icon={hidden ? 'show' : 'hide'} handle={toggleHidden} />}
      {node.type !== 'user' && <QuickAction label="Rename…" icon="rename" handle={() => openDialog('rename')} />}
      {changeIcon && <QuickAction label="Change icon…" icon="icon" handle={changeIcon} />}
      {node.type !== 'workspace' && <QuickAction label="Delete…" icon="delete" handle={() => openDialog('delete')} danger />}
    </div>
    {node.type !== 'team' && node.status && <div className="tree-menu-section tree-menu-status" role="group" aria-label="Lifecycle">
      <span>{statusLabel[node.status]}</span>
      <div className="tree-quick-actions">
        <QuickAction label="Start" icon="start" disabled={node.status === 'stopping' || node.status === 'working'} handle={() => lifecycle('start')} />
        <QuickAction label="Stop" icon="stop" disabled={node.status === 'stopping' || node.status === 'stopped'} handle={() => lifecycle('stop')} />
        {node.type === 'app' && node.status === 'working' && <QuickAction label="Restart" icon="restart" handle={() => lifecycle('restart')} />}
      </div>
    </div>}
    {['workspace', 'team'].includes(node.type) && <div className="tree-menu-section" role="group" aria-label="Create">
      {createActions.map(action => <button key={action} type="button" role="menuitem" tabIndex={-1}
        onClick={() => openDialog(action)}>Create {action}</button>)}
    </div>}
    {source && !!transfers.length && <div className="tree-menu-section" role="group" aria-label="Selected node">
      <p className="tree-menu-source"><TreeNodeIcon {...source}/>
        <span className="tree-entry-label">{source.name}</span></p>
      {transfers.map(mode => <button key={mode} type="button" role="menuitem" tabIndex={-1}
        onClick={() => transfer(mode)}>{transferLabels[mode].menu}</button>)}
    </div>}
  </TreeMenu>;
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

export function TreeActionDialog({source, action, busy, close, run, refresh, deleted, created}: {
  source: DirectoryNode;
  action: NodeDialogAction;
  busy: boolean;
  close: () => void;
  run: (operation: () => Promise<void>, fail: (message: string) => void) => void;
  refresh: () => Promise<void>;
  deleted: (source: DirectoryNode, result: DeleteResult) => Promise<void>;
  created: (parent: DirectoryNode, id: string) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [force, setForce] = useState(false);
  const isCreate = action !== 'rename' && action !== 'delete';
  const title = isCreate ? 'Create ' + action : action === 'rename' ? 'Rename' : force ? 'Force delete' : 'Delete';
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const name = field(event.currentTarget, 'name').trim();
    run(async () => {
      if (action === 'rename') {
        if (!name) throw Error('Enter a name.');
        await call(source.id, commands.rename, {name});
        await refresh();
      } else if (action === 'delete') {
        let result: DeleteResult;
        try {
          result = await call<DeleteResult>(source.id, commands.delete, force ? {force: true} : {});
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
      } else {
        if (!name) throw Error(action === 'user' ? 'Enter an email address.' : 'Enter a name.');
        const {id} = await call<{id: string}>(source.id, createMethods[action], action === 'user' ? {name, email: name} : {name});
        await created(source, id);
      }
      close();
    }, setError);
  }

  return <Dialog id="node-tree-dialog" labelledBy="node-tree-dialog-title" busy={busy} close={close}>
    <h2 id="node-tree-dialog-title">{isCreate ? title : title + ' ' + source.name}</h2>
    <form onSubmit={submit}>
      {isCreate && <p>Parent: {source.name}</p>}
      {action !== 'delete' && <label>{action === 'user' ? 'Email' : 'Name'}<input name="name"
        type={action === 'user' ? 'email' : 'text'} defaultValue={isCreate ? '' : source.name} maxLength={255} required autoFocus /></label>}
      {action === 'delete' && <p>{force
        ? 'Force delete removes the node even if an executor is still running.'
        : source.type === 'team' ? 'This permanently deletes the team and its structural descendants.'
          : 'This permanently deletes the node and its data.'}</p>}
      <p role="alert">{error}</p>
      <div className="app-actions">
        <button type="button" className="secondary" onClick={close} disabled={busy} autoFocus={action === 'delete'}>Cancel</button>
        <button type="submit" className={action === 'delete' ? 'tree-danger-action' : undefined}
          disabled={busy}>{busy ? 'Working…' : isCreate ? 'Create' : title}</button>
      </div>
    </form>
  </Dialog>;
}
