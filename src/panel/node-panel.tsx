import { canLendAll } from '../logic/call-lease';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppWindow, FileKey, FolderTree, KeyRound, Link2, ListTree, Mail, Pencil, ShieldCheck, SlidersHorizontal, Terminal, UserCog, Users } from 'lucide-react';
import { call, checkCall, errorMessage, streamed } from './api';
import { AppEditor, EnvironmentEditor, FilesEditor, LeaseEditor, LimitsEditor, MembersEditor, PermissionsEditor, SecretsEditor } from './settings';
import type { DirectoryNode, Status } from './api';
import { Dialog, useMounted } from './controls';
import { snapshotReader } from './refresh-snapshot';
import { FeatureLinks, FeatureReference, Method } from './features';
import { EventLog } from './event-log';
import { TerminalSlot } from './terminal-slot';
import { NodeCatalogProvider, useFeatureHelp, useNodeCatalog, useNodeOverviewEvent } from './node-catalog';
import type { Refresh } from './workspace';
import { createActions, TreeActionDialog, type CreateAction } from './tree-controls';
import { lifecycleStatus, TreeNodeIcon } from './tree-node-icon';
import { envSummary, filesSummary, limitsSummary, NodeReference, OverviewHeading, OverviewIdTable, OverviewNodeTable,
  OverviewRow, permissionSummary, useOverview, type Field, type OverviewData } from './node-overview';
import type { OpenNodeIcon } from './node-icon-dialog';
import type { Session } from './session';
import { AccountPage, AccountsPage } from './account-pages';

interface Props {
  user:string;
  session: Session;
  id: string;
  node?: DirectoryNode;
  directoryLoaded: boolean;
  nodes: DirectoryNode[];
  permissionRevision: number;
  action: string;
  chooseAction: (path: string) => void;
  chooseNode: (id: string) => void;
  refresh: Refresh;
  openIconEditor: OpenNodeIcon;
}

function decodeAction(action: string) {
  try {
    return action.split('/').map(decodeURIComponent);
  } catch {
    return [];
  }
}

function OverviewSkeleton({label = 'Loading node actions…'}: {label?: string}) {
  return <div className="overview-skeleton" role="status" aria-label={label} aria-busy="true">
    <span/><span/><span/>
  </div>;
}

export function NodePanel({id, node, directoryLoaded, ...props}: Props) {
  return <NodeCatalogProvider key={id} id={id} user={props.user} revision={props.permissionRevision}>
    {node ? <NodePanelContent {...props} node={node}/> :
      <section className={props.action ? 'action-column' : 'node-column overview-column'}>
        {directoryLoaded ? <p id="pick-node" role="status">Node unavailable.</p> : <OverviewSkeleton label="Loading node…"/>}
      </section>}
  </NodeCatalogProvider>;
}

// The settings a node offers, each a row on the overview and a page of its own (read-only in this version).
const settings: {field: Field; path: string; label: string; icon: typeof ShieldCheck; summary: (data: any) => string | undefined}[] = [
  {field: 'permissions', path: 'permissions', label: 'Permissions', icon: ShieldCheck, summary: permissionSummary},
  {field: 'files', path: 'files', label: 'Files', icon: FolderTree, summary: filesSummary},
  {field: 'env', path: 'environment', label: 'Environment', icon: Terminal, summary: envSummary},
  {field: 'limits', path: 'limits', label: 'Limits', icon: SlidersHorizontal, summary: limitsSummary},
];

function NodePanelContent({ user, session, node, nodes, permissionRevision, action, chooseAction, chooseNode, refresh, openIconEditor }:
  Omit<Props, 'id' | 'node' | 'directoryLoaded'> & {node: DirectoryNode}) {
  const { catalog, error:catalogError, subscriptionError, connection, reload } = useNodeCatalog();
  const [status, setStatus] = useState<Status | undefined>(node.status);
  const [error, setError] = useState('');
  const { id, type } = node;
  const mounted = useMounted();
  useEffect(() => { setStatus(node.status); }, [node.status]);

  const {data:overview, refresh:refreshOverview, pending, failure} = useOverview(id, catalog, permissionRevision);
  function summary(field: Field, value: React.ReactNode, unavailable = 'Unavailable') {
    return {
      value: value ?? (pending(field)
        ? <span aria-label="Loading">…</span>
        : <span title={failure(field)?.error}>{unavailable}</span>),
      retry: failure(field)?.retryable ? () => { void refreshOverview([field]); } : undefined,
    };
  }

  // Buttons follow checkPermissions (withoutData); the controller checks every call anyway.
  const [allowed, setAllowed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let active = true;
    const checks: [string, string, string][] = [['set', id, '$.node.set'], ['start', id, '$.lifecycle.start'], ['stop', id, '$.lifecycle.stop'],
      ...(type === 'app' ? [['restart', id, '$.lifecycle.restart'] as [string, string, string]] : []),
      ...createActions(type).map(kind => [kind, id + '/+', '$.new.' + kind] as [string, string, string])];
    setAllowed({});
    for (const [name, target, method] of checks) {
      if (name === 'lease' && id === (session.key.actingAs ?? session.identity)) { setAllowed(previous => ({...previous, lease: true})); continue; }
      void checkCall(target, method).then(value => { if (active) setAllowed(previous => ({...previous, [name]: value})); }, () => {});
    }
    return () => { active = false; };
  }, [id, type, permissionRevision, connection, session.key.actingAs, session.identity]);

  const lifecycle = (type === 'app' || type === 'lease' || type === 'user') && catalog?.['$.lifecycle.get']?.type === 'method';
  const readStatus = useMemo(() => snapshotReader(
    () => call<{status: Status}>(id, '$.lifecycle.get'),
    result => { if (mounted.current) setStatus(result.status); },
  ), [id, mounted]);
  const synchronizeStatus = useCallback(() => {
    if (lifecycle) void readStatus().catch(() => { /* Keep the directory status when this method is unavailable. */ });
  }, [lifecycle, readStatus]);
  useEffect(synchronizeStatus, [synchronizeStatus, connection, permissionRevision]);
  useNodeOverviewEvent(event => {
    if (event.name === '$.lifecycle.changed') synchronizeStatus();
  });
  async function changeLifecycle(command: 'start' | 'stop' | 'restart') {
    await call(id, '$.lifecycle.' + command);
    if (mounted.current) await Promise.all([readStatus(), refresh()]);
  }

  // A USER's account: its email when the identity may read it ($.accounts.get), otherwise its ID.
  const account = overview.node?.account;
  const [email, setEmail] = useState<string>();
  useEffect(() => {
    setEmail(undefined);
    if (account) void call<{email: string}>('~', '$.accounts.get', {account}).then(result => { if (mounted.current) setEmail(result.email); }, () => {});
  }, [account, mounted]);

  // Your own account opens from one of your USERs, or from the workspace while you act as its owner.
  const ownAccount = (type === 'user' && session.account.users.includes(id)) || (id === '~' && session.kind === 'owner');
  const segments = decodeAction(action);
  const featureHelp = useFeatureHelp(segments[0] === 'features' && segments.length === 2 ? segments[1] : undefined);
  const [section, name] = segments;
  const navigation = { nodeId: id, action: segments.map(encodeURIComponent).join('/'), chooseAction };
  const directChildren = nodes.filter(child => child.parentId === id);
  const hasChildren = type === 'workspace' || type === 'team' || type === 'app' || type === 'user';
  const [create, setCreate] = useState<CreateAction>();
  const [renaming, setRenaming] = useState(false);
  const [describing, setDescribing] = useState(false);
  const [creating, setCreating] = useState(false);
  const description = overview.node?.description ?? node.description;
  const offered = (method: string) => catalog?.[method]?.type === 'method';
  // An older controller has no restart.
  const restart = allowed.restart && offered('$.lifecycle.restart') ? () => changeLifecycle('restart') : undefined;
  const usableContract = !!catalog && Object.keys(catalog).length > 0;
  const memberships = overview.memberships?.groups;
  const members = overview.members?.members;
  const warning = status === 'error' ? 'This node is in error.' : status === 'unconfigured' ? 'Configure the manifest before starting this APP.' : undefined;

  function renderAction() {
    // Accounts are a feature of the workspace: /nodes/~/accounts and /nodes/~/accounts/ACCOUNT.
    if (section === 'accounts' && id === '~' && offered('$.accounts.list') && segments.length <= 2) return <AccountsPage session={session} nodes={nodes}
      choose={chooseNode} selected={segments[1]} select={account => chooseAction(account ? 'accounts/' + encodeURIComponent(account) : 'accounts')}/>;
    if (segments.length === 1) {
      if (section === 'children' && hasChildren) return <OverviewNodeTable title="Children" nodes={directChildren} choose={chooseNode}/>;
      if (section === 'memberships' && memberships) return <OverviewIdTable title="Active memberships" ids={memberships} nodes={nodes} choose={chooseNode} empty="No active memberships."/>;
      if (section === 'account' && ownAccount) return <AccountPage session={session} nodes={nodes} choose={chooseNode}/>;
      if (section === 'members' && offered('$.members.get')) return <MembersEditor key={id} id={id} nodes={nodes} choose={chooseNode}/>;
      if (section === 'permissions' && offered('$.permissions.get')) return <PermissionsEditor key={id} id={id} catalog={catalog}/>;
      if (section === 'files' && offered('$.files.get')) return <FilesEditor key={id} id={id} node={node} nodes={nodes} choose={chooseNode}/>;
      if (section === 'environment' && offered('$.env.get')) return <EnvironmentEditor key={id} id={id}/>;
      if (section === 'limits' && offered('$.limits.get') && catalog) return <LimitsEditor key={id} id={id} catalog={catalog}/>;
      if (section === 'secrets' && offered('$.secrets.list')) return <SecretsEditor key={id} id={id}/>;
      if (section === 'lease' && offered('$.lease.get')) return <LeaseEditor key={id} id={id} nodes={nodes} choose={chooseNode} refresh={() => refresh()}/>;
      if (section === 'app' && offered('$.app.manifest.get')) return <AppEditor key={id} id={id} status={status} catalog={catalog}
        start={lifecycle && allowed.start ? () => changeLifecycle('start') : undefined} stop={lifecycle && allowed.stop ? () => changeLifecycle('stop') : undefined} restart={restart}/>;
    }
    if (!catalog) return catalogError ? null : <p role="status">Loading actions…</p>;
    if (segments.length === 2 && section === 'features' && name) {
      // The opened feature with its documentation (read when it opens), else the catalog's entry.
      const feature = featureHelp?.data?.[name] ?? catalog[name];
      if (!feature) return <p role="status">This feature is unavailable for this node.</p>;
      if (streamed(feature)) return <TerminalSlot node={id} method={name} feature={feature} />;
      if (feature.type === 'method') return <Method key={name} user={user} id={id} name={name} feature={feature} refresh={refresh}
        lendAllTo={canLendAll(feature, nodes.find(n => n.id === user)) ? node.name : undefined} />;
      return <><h2>{name}</h2><FeatureReference feature={feature} />{feature.type === 'event' && <EventLog key={name} node={id} name={name} />}</>;
    }
    return <p role="status">This action is unavailable for this node.</p>;
  }

  const creates = createActions(type).filter(kind => allowed[kind]);
  return <>
    <section id="node-content" className="node-column overview-column" aria-labelledby="node-name">
      <OverviewHeading node={{...node, icon: overview.node?.icon ?? node.icon}} status={lifecycleStatus(type, status)} warning={warning} feedback={setError}
        rename={allowed.set ? () => setRenaming(true) : undefined}
        changeIcon={allowed.set ? trigger => openIconEditor(node, trigger) : undefined}
        start={lifecycle && allowed.start ? () => changeLifecycle('start') : undefined}
        restart={restart}
        stop={lifecycle && allowed.stop ? () => changeLifecycle('stop') : undefined}/>
      <div className="overview-description">
        {description ? <p>{description}</p> : <p className="overview-muted">{allowed.set ? 'No description.' : ''}</p>}
        {allowed.set && <button type="button" className="overview-icon-button" aria-label="Edit description" title="Edit description"
          onClick={() => setDescribing(true)}><Pencil size={14} aria-hidden="true"/></button>}
      </div>
      {catalog === undefined && !catalogError && <OverviewSkeleton/>}
      {catalogError && !usableContract && <button type="button" className="secondary" onClick={reload}>Retry actions</button>}
      {creates.length > 0 && <div className="overview-create" aria-label="Create child node">
        {creates.map((value, index) => <button key={value} type="button" className="secondary"
          data-action={'create/'+value} id={index === 0 ? 'new-node' : undefined} onClick={()=>setCreate(value)}>
          <TreeNodeIcon type={value}/>New {value}
        </button>)}
      </div>}
      <ul className="overview-rows">
        {offered('$.app.manifest.get') && <OverviewRow {...{navigation}} icon={AppWindow} label="Application" path="app"
          value={status === 'unconfigured' ? 'not configured' : status}/>}
        {hasChildren && <OverviewRow {...{navigation}} icon={ListTree} label={type === 'app' || type === 'user' ? 'Leases' : 'Children'} id="child-count" path="children" value={directChildren.length+' visible'}/>}
        {type === 'user' && <OverviewRow {...{navigation}} icon={Mail} label="Account" path={ownAccount ? 'account' : undefined} value={account ? email ?? <code>{account}</code> : summary('node', undefined).value}/>}
        {offered('$.lease.get') && <OverviewRow {...{navigation}} icon={KeyRound} label="Lease" path="lease"
          {...summary('lease', overview.lease && <NodeReference id={String(overview.lease.lessor ?? node.parentId)} nodes={nodes} choose={chooseNode}/>)}/>}
        {offered('$.members.get') && <OverviewRow {...{navigation}} icon={Users} label="Members" path={members ? 'members' : undefined}
          {...summary('members', members && members.length + ' members')}/>}
        {offered('$.memberships.list') && <OverviewRow {...{navigation}} icon={Link2} label="Memberships"
          path={memberships ? 'memberships' : undefined} {...summary('memberships', memberships && memberships.length+' active')}/>}
        {settings.filter(setting => offered(`$.${setting.field}.get`)).map(setting => <OverviewRow key={setting.field} {...{navigation}}
          icon={setting.icon} label={setting.label} path={overview[setting.field] ? setting.path : undefined}
          {...summary(setting.field, setting.summary(overview[setting.field as keyof OverviewData]))}/>)}
        {offered('$.secrets.list') && <OverviewRow {...{navigation}} icon={FileKey} label="Secrets" path="secrets"/>}
        {id === '~' && offered('$.accounts.list') && <OverviewRow {...{navigation}} icon={UserCog} label="Accounts" path="accounts"/>}
        {id === '~' && ownAccount && <OverviewRow {...{navigation}} icon={Mail} label="Your account" path="account" value={session.account.email}/>}
      </ul>
      {usableContract && <FeatureLinks {...navigation} />}
      {subscriptionError && <p role="status">Live updates unavailable.</p>}
      {!action && <p id="node-error" role="alert">{error || catalogError}</p>}
    </section>
    {action && <section className="action-column" aria-label="Node action">
      {renderAction()}
      <p id="node-error" role="alert">{error || catalogError}</p>
    </section>}
    {(create || renaming) && <TreeActionDialog source={node} action={create ?? 'rename'} busy={creating}
      close={create ? () => setCreate(undefined) : () => setRenaming(false)}
      run={(operation, fail)=>{
        if (creating) return;
        setCreating(true);
        void operation().catch(reason=>fail(errorMessage(reason))).finally(()=>{if(mounted.current)setCreating(false);});
      }} refresh={async () => { await Promise.all([refresh(), refreshOverview(['node'])]); }} deleted={async()=>{}}
      created={async(_,createdId)=>{await refresh(createdId);}}/>}
    {describing && overview.node && <DescriptionDialog node={overview.node} close={() => setDescribing(false)}
      saved={async () => { await Promise.all([refresh(), refreshOverview(['node'])]); }}/>}
  </>;
}

// $.node.set with baseVersion: a change made elsewhere since the dialog opened fails with pappai.conflict.
function DescriptionDialog({node, close, saved}: {node: OverviewData['node']; close: () => void; saved: () => Promise<void>}) {
  const [text, setText] = useState(node.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <Dialog id="node-description-dialog" labelledBy="node-description-title" busy={busy} close={close}>
    <h2 id="node-description-title">Description of {node.name}</h2>
    <form onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      setError('');
      try {
        await call(node.id, '$.node.set', {description: text.trim() || null, baseVersion: node.version});
        await saved();
        close();
      } catch (reason) {
        setError((reason as {code?: string}).code === 'pappai.conflict' ? 'Changed elsewhere. Close and open again to see the current value.' : errorMessage(reason));
        setBusy(false);
      }
    }}>
      <label>Description<textarea rows={5} value={text} onChange={event => setText(event.target.value)} autoFocus/></label>
      <small>Plain text.</small>
      <p role="alert">{error}</p>
      <div className="app-actions">
        <button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  </Dialog>;
}
