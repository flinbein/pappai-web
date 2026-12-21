import {useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import {call, checkCall, rpc, statusLabel} from './api';
import type {DirectoryNode, Status} from './api';
import {Dialog, field} from './controls';
import {TreeMenu} from './tree-menu';
import {TreeNodeIcon} from './tree-node-icon';
import type {TransferMode, TreeRequest} from './tree-actions';
import {homeKey, keyRoot, leaseTemplate, nodeTemplate, slug, teamTemplate, type NodeKind, type TeamKind} from '../logic/templates';

export const transferLabels: Record<TransferMode, {action: string; menu: string}> = {
  move: {action: 'Move', menu: 'Move here'},
  clone: {action: 'Copy', menu: 'Copy here'},
  member: {action: 'Add as member', menu: 'Add as member'},
};

export type LifecycleCommand = 'start' | 'stop';
export const commandRequest = (node: string, command: LifecycleCommand): TreeRequest =>
  ({node, method: '$.lifecycle.' + command});

// Menu items and drops are offered by checkPermissions (withoutData); the controller checks the call itself anyway.
export function treeActionChecks() {
  const decisions = new Map<string, Promise<boolean>>();
  function allowed(node: string, method: string) {
    const key = node + ' ' + method;
    let decision = decisions.get(key);
    if (!decision) {
      decision = checkCall(node, method);
      decisions.set(key, decision);
      void decision.catch(() => decisions.delete(key));
    }
    return decision;
  }
  return async (request: TreeRequest, _allowStructuralAncestor = false) => {
    const checks = [allowed(request.node, request.method), ...(request.source ? [allowed(request.source.node, request.source.method)] : [])];
    if ((await Promise.all(checks)).every(Boolean)) return request;
  };
}

export type CheckTreeAction = ReturnType<typeof treeActionChecks>;
export type AllowedTreeAction = NonNullable<Awaited<ReturnType<CheckTreeAction>>>;
export type CreateAction = 'team' | 'app' | 'user' | 'lease';
export type NodeDialogAction = 'rename' | 'delete' | CreateAction;
export const createActions = (type: DirectoryNode['type']): CreateAction[] =>
  type === 'workspace' || type === 'team' ? ['team', 'app', 'user'] : type === 'app' || type === 'user' ? ['lease'] : [];

const icons = {
  show: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  hide: 'm3 3 18 18 M9.5 6.2C10.3 6.1 11.1 6 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.5 M6 7.7A18 18 0 0 0 2 12s3.5 6 10 6c1.5 0 2.8-.3 4-.8 M9 10.5A3 3 0 0 0 13.5 15',
  rename: 'm4 16 11-11 4 4L8 20H4Z M13 7l4 4',
  icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm-4-7a5 5 0 0 0 8 0M9 10h.01M15 10h.01',
  delete: 'M4 6h16 M9 6V3h6v3 M6 6l1 14h10l1-14 M10 10v6 M14 10v6',
  start: 'm7 4 13 8-13 8Z', stop: 'M6 6h12v12H6z',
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

// What the menu's node allows: each item's method checked once when the menu opens.
function useMenuPermissions(node: DirectoryNode, identity: string) {
  const [allowed, setAllowed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let active = true;
    const checks: [string, string, string][] = [['set', node.id, '$.node.set'], ['delete', node.id, '$.node.delete'],
      ['start', node.id, '$.lifecycle.start'], ['stop', node.id, '$.lifecycle.stop'],
      ...createActions(node.type).map(kind => [kind, node.id + '/+', '$.new.' + kind] as [string, string, string])];
    for (const [name, target, method] of checks) {
      // A lessor may always lend from its own node, whatever its permits say.
      if (name === 'lease' && node.id === identity) { setAllowed(previous => ({...previous, lease: true})); continue; }
      void checkCall(target, method).then(value => { if (active) setAllowed(previous => ({...previous, [name]: value})); },
        () => { if (active) setAllowed(previous => ({...previous, [name]: false})); });
    }
    return () => { active = false; };
  }, [node.id, node.type, identity]);
  return allowed;
}

export function NodeTreeMenu({node, source, x, y, hidden, transfers, identity, owner, close, openDialog, changeIcon, lifecycle, toggleHidden, transfer, actAs}: {
  node: DirectoryNode;
  source?: DirectoryNode;
  x: number;
  y: number;
  hidden: boolean;
  transfers: TransferMode[];
  identity: string;
  owner: boolean;
  close: (restoreFocus: boolean) => void;
  openDialog: (command: NodeDialogAction) => void;
  changeIcon: () => void;
  lifecycle: (command: LifecycleCommand) => void;
  toggleHidden: () => void;
  transfer: (mode: TransferMode) => void;
  actAs?: () => void;
}) {
  const allowed = useMenuPermissions(node, identity);
  const status: Status | undefined = node.type === 'app' || node.type === 'lease' || node.type === 'user' ? node.status : undefined;
  const creates = createActions(node.type);
  return <TreeMenu id="node-tree-menu" label={'Actions for ' + node.name} x={x} y={y} close={close}>
    <div className="tree-quick-actions" role="group" aria-label="Node actions">
      {node.type !== 'workspace' && <QuickAction label={hidden ? 'Show' : 'Hide'} icon={hidden ? 'show' : 'hide'} handle={toggleHidden} />}
      <QuickAction label="Rename…" icon="rename" disabled={!allowed.set} handle={() => openDialog('rename')} />
      <QuickAction label="Change icon…" icon="icon" disabled={!allowed.set} handle={changeIcon} />
      {node.type !== 'workspace' && <QuickAction label="Delete…" icon="delete" disabled={!allowed.delete} handle={() => openDialog('delete')} danger />}
    </div>
    {status && <div className="tree-menu-section tree-menu-status" role="group" aria-label="Lifecycle">
      <span>{statusLabel[status]}</span>
      <div className="tree-quick-actions">
        <QuickAction label="Start" icon="start" disabled={!allowed.start || status === 'running' || status === 'stopping' || status === 'unconfigured'} handle={() => lifecycle('start')} />
        <QuickAction label="Stop" icon="stop" disabled={!allowed.stop || status !== 'running'} handle={() => lifecycle('stop')} />
      </div>
    </div>}
    {creates.length > 0 && <div className="tree-menu-section" role="group" aria-label="Create">
      {creates.map(action => <button key={action} type="button" role="menuitem" tabIndex={-1} disabled={!allowed[action]}
        onClick={() => openDialog(action)}>New {action}</button>)}
    </div>}
    {source && !!transfers.length && <div className="tree-menu-section" role="group" aria-label="Selected node">
      <p className="tree-menu-source"><TreeNodeIcon {...source}/>
        <span className="tree-entry-label">{source.name}</span></p>
      {transfers.map(mode => <button key={mode} type="button" role="menuitem" tabIndex={-1}
        onClick={() => transfer(mode)}>{transferLabels[mode].menu}</button>)}
    </div>}
    {owner && actAs && node.id !== '~' && <div className="tree-menu-section" role="group" aria-label="Owner">
      <button type="button" role="menuitem" tabIndex={-1} className="tree-owner-action" onClick={actAs}>Act as this node</button>
    </div>}
  </TreeMenu>;
}

const TEAM_KINDS: [TeamKind, string][] = [['full', 'Full access'], ['localAdmin', 'Local administration'], ['readOnly', 'Read-only'], ['isolated', 'Isolated']];
const NODE_KINDS: [NodeKind, string][] = [['full', 'Full access'], ['readOnly', 'Read-only'], ['isolated', 'Isolated']];

// The input of $.new.<kind> from the creation form (spec 13.4): templates of permissions, files and environment.
async function creationInput(kind: CreateAction, parent: DirectoryNode, form: HTMLFormElement): Promise<Record<string, unknown> | undefined> {
  const name = field(form, 'name').trim();
  const template = field(form, 'template');
  if (!name) throw Error('Enter a name.');
  if (kind === 'team') {
    let ref = null;
    if (template === 'localAdmin') {
      const dir = field(form, 'home').replace(/\/$/, '') + '/' + slug(name);
      type Key = {root?: string | null; paths: string[]};
      const state = await call<{received: (Key & {origin: string; key: string; opened: string | null})[]; own: (Key & {name: string})[]}>(parent.id, '$.files.state');
      // The open key with the deepest root that contains the directory.
      const opened = [...state.received.filter(r => r.opened).map(r => ({origin: r.origin, key: r.key, root: keyRoot(r)})),
        ...state.own.map(o => ({origin: parent.id, key: o.name, root: keyRoot(o)}))].filter((k): k is {origin: string; key: string; root: string} => !!k.root);
      ref = homeKey(parent.id, opened, dir);
      if (!ref) throw Error('No open key of ' + parent.name + ' covers ' + dir);
      // The directory is created with the tab's rights before the node; failing that, nothing is created.
      await rpc('files.mkdir', {path: dir, parents: true}).catch(e => { if (e.code !== 'pappai.file_exists') throw e; });
    }
    return {name, ...teamTemplate(template as TeamKind, ref)};
  }
  if (kind === 'lease') return {name, to: field(form, 'holders').split(/[\s,]+/).filter(Boolean), ...leaseTemplate(template as NodeKind)};
  const input: Record<string, unknown> = {name, ...nodeTemplate(template as NodeKind)};
  if (kind === 'user') {
    let id = field(form, 'account').trim();
    if (id.includes('@')) {
      const list = await call<{accounts: {id: string; email: string}[]}>('~', '$.accounts.list', {email: id});
      const found = list.accounts.find(a => a.email === id.toLowerCase());
      if (found) id = found.id;
      else if (form.querySelector<HTMLInputElement>('[name=createAccount]')?.checked) id = (await call<{id: string}>('~', '$.accounts.create', {email: id})).id;
      else throw Error('No account uses ' + id + '. Tick "Create an account for this email" to create one.');
    }
    input.account = id;
  }
  return input;
}

export function TreeActionDialog({source, action, busy, close, run, refresh, deleted, created}: {
  source: DirectoryNode;
  action: NodeDialogAction;
  busy: boolean;
  close: () => void;
  run: (operation: () => Promise<void>, fail: (message: string) => void) => void;
  refresh: () => Promise<void>;
  deleted: (source: DirectoryNode) => Promise<void>;
  created: (parent: DirectoryNode, id: string) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [template, setTemplate] = useState(action === 'team' ? 'full' : 'isolated');
  const [home, setHome] = useState('');
  const isCreate = action !== 'rename' && action !== 'delete';
  const title = isCreate ? 'New ' + action : action === 'rename' ? 'Rename' : 'Delete';
  useEffect(() => {
    if (action === 'team') void call<{vars: Record<string, string>}>(source.id, '$.env.state').then(e => setHome(h => h || (e.vars.HOME ?? '')), () => {});
  }, [action, source.id]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = event.currentTarget;
    run(async () => {
      if (action === 'rename') {
        const name = field(form, 'name').trim();
        if (!name) throw Error('Enter a name.');
        await call(source.id, '$.node.set', {name});
        await refresh();
      } else if (action === 'delete') {
        await call(source.id, '$.node.delete');
        await deleted(source);
      } else {
        const input = await creationInput(action, source, form);
        if (!input) return;
        const {id} = await call<{id: string}>(source.id + '/+', '$.new.' + action, input);
        await created(source, id);
      }
      close();
    }, setError);
  }

  return <Dialog id="node-tree-dialog" labelledBy="node-tree-dialog-title" busy={busy} close={close}>
    <h2 id="node-tree-dialog-title">{isCreate ? title + ' in ' + source.name : title + ' ' + source.name}</h2>
    <form onSubmit={submit}>
      {action !== 'delete' && <label>Name<input name="name" defaultValue={isCreate ? '' : source.name} maxLength={255} required autoFocus /></label>}
      {isCreate && <label>Template<select name="template" value={template} onChange={event => setTemplate(event.target.value)}>
        {(action === 'team' ? TEAM_KINDS : NODE_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {action === 'team' && template === 'localAdmin' && <label>Parent directory of the home directory
        <input name="home" value={home} onChange={event => setHome(event.target.value)} required/></label>}
      {action === 'user' && <>
        <label>Account (ID or email)<input name="account" required autoComplete="off"/></label>
        <label className="checkbox"><input type="checkbox" name="createAccount"/>Create an account for this email</label>
        <small>No email is sent now. The person signs in with a link they request on the sign-in page.</small>
      </>}
      {action === 'lease' && <label>Holders (node IDs)<input name="holders" required autoComplete="off"/></label>}
      {action === 'delete' && <p>{source.type === 'team' || source.type === 'workspace'
        ? 'This permanently deletes the team and everything inside it.' : 'This permanently deletes the node and its leases.'}</p>}
      <p role="alert">{error}</p>
      <div className="app-actions">
        <button type="button" className="secondary" onClick={close} disabled={busy} autoFocus={action === 'delete'}>Cancel</button>
        <button type="submit" className={action === 'delete' ? 'tree-danger-action' : undefined}
          disabled={busy}>{busy ? 'Working…' : isCreate ? 'Create' : title}</button>
      </div>
    </form>
  </Dialog>;
}
