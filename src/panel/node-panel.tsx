import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Crosshair, Link2, ListTree, Mail, MessagesSquare, Plug, ScrollText, Server, Settings, ShieldCheck, SlidersHorizontal, Terminal, TriangleAlert, UserRound } from 'lucide-react';
import { call, errorMessage, formatJSON, streamed, supports } from './api';
import type { DirectoryNode, Status } from './api';
import { Action, Dialog, useMounted } from './controls';
import { snapshotReader } from './refresh-snapshot';
import {OptionsEditor,optionsNeedingAttention} from './app-configuration';
import {ManifestEditor,type Template} from './app-manifest';
import {manifestInputSchema} from './schema-contracts';
import {propsOf} from './schema-draft';
import {UserEnv} from './user-env';
import { UserRecoveryEmail } from './user-recovery-email';
import { AppManagement } from './app-management';
import { canCreate, choices } from './create-node';
import { FeatureLinks, FeatureReference, Method } from './features';
import { EventLog } from './event-log';
import { NodeCatalogProvider, useFeatureHelp, useNodeCatalog, useNodeOverviewEvent } from './node-catalog';
import { TerminalSlot } from './terminal-slot';
import { Profile } from './profile';
import { Permissions } from './permissions';
import { RunnerCatalogRevision, RunnerInstallerSlot } from './runner-installer-slot';
import { ChatPanel } from './chat-panel';
import { chatCapabilities } from './chat-capabilities';
import { chatAction, chatSession, defaultChat, lastChat, rememberChat } from './chat-selection';
import type { Refresh } from './workspace';
import { TreeActionDialog } from './tree-controls';
import { lifecycleStatus, TreeNodeIcon } from './tree-node-icon';
import { activeMemberships, manifestMissing, OverviewExecutors, OverviewHeading, OverviewMembershipTable, OverviewNodeLink,
  OverviewNodeTable, OverviewRow, permissionSummary, useOverview } from './node-overview';
import { AgentSessions } from './agent-sessions';
import { canChangeNodeIcon, nodeIconMethod, type OpenNodeIcon } from './node-icon-dialog';

interface Props {
  user:string;
  id: string;
  node?: DirectoryNode;
  directoryLoaded: boolean;
  nodes: DirectoryNode[];
  permissionRevision: number;
  action: string;
  chooseAction: (path: string) => void;
  chooseNode: (id: string) => void;
  refresh: Refresh;
  openDefaultChat: (session: string) => void;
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
  const runnerRevision = useContext(RunnerCatalogRevision);
  const revision = props.permissionRevision + (id === '~' ? runnerRevision : 0);
  return <NodeCatalogProvider key={id} id={id} user={props.user} revision={revision}>
    {node ? <NodePanelContent {...props} node={node}/> :
      <section className={props.action ? 'action-column' : 'node-column overview-column'}>
        {directoryLoaded ? <p id="pick-node" role="status">Node unavailable.</p> : <OverviewSkeleton label="Loading node…"/>}
      </section>}
  </NodeCatalogProvider>;
}

function NodePanelContent({ user, node, nodes, permissionRevision, action, chooseAction, chooseNode, refresh, openDefaultChat, openIconEditor }:
  Omit<Props, 'id' | 'node' | 'directoryLoaded'> & {node: DirectoryNode}) {
  const { catalog, error:catalogError, subscriptionError, connection, reload, epoch } = useNodeCatalog();
  const [status, setStatus] = useState(node.status);
  const [error, setError] = useState('');
  const { id, type } = node;
  const runnerRevision = useContext(RunnerCatalogRevision);
  const mounted = useMounted();

  useEffect(() => { setStatus(node.status); }, [node.status]);

  const hasChildren = type === 'workspace' || type === 'team';
  const createChoices = catalog ? choices.filter(([kind]) => canCreate(kind, catalog)) : [];
  const [create, setCreate] = useState<typeof choices[number][0]>();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const lifecycle = type !== 'team' && type !== 'workspace' && supports(catalog, '$.lifecycle');
  const manageApp = supports(catalog, '$.app');
  const executors = catalog?.['$.app.executors.get'];
  const [revision,setRevision]=useState(0);
  const overviewState = useOverview(id, catalog, revision + permissionRevision + runnerRevision);
  const {data:overview, refresh:refreshOverview, pending, failure} = overviewState;
  function summary(field: Parameters<typeof pending>[0], value: React.ReactNode, unavailable = 'Unavailable') {
    return {
      value: value ?? (pending(field)
        ? <span aria-label="Loading">…</span>
        : <span title={failure(field)?.error}>{unavailable}</span>),
      retry: failure(field)?.retryable ? () => { void refreshOverview([field]); } : undefined,
    };
  }
  const [templates,setTemplates]=useState<Template[]>();
  const [templatesError, setTemplatesError] = useState('');
  const templateVersion = catalog?.['$.app.manifest.template.list']?.version;
  const needsTemplates = action === 'configuration' || action.startsWith('template/');
  const options = overview.options?.options;
  const optionIssues = options ? optionsNeedingAttention(options) : 0;
  const optionCount = options && Object.keys(options).length;
  useEffect(()=>{
    if (!manageApp || !templateVersion || !needsTemplates) return;
    let active=true;
    void call<Template[]>(id,'$.app.manifest.template.list',{},templateVersion)
      .then(value => {
        if (active) {setTemplates(value); setTemplatesError('');}
      }, reason => {
        if (active) setTemplatesError(errorMessage(reason));
      });
    return ()=>{active=false;};
  },[id,manageApp,templateVersion,needsTemplates,revision,runnerRevision,connection]);
  const getRecoveryEmail = catalog?.['$.user.recovery.email.get'];
  const setRecoveryEmail = catalog?.['$.user.recovery.email.set'];
  const canReadRecoveryEmail = getRecoveryEmail?.type === 'method';
  const canUpdateRecoveryEmail = setRecoveryEmail?.type === 'method';
  const showRecoveryEmail = type === 'user' && (canReadRecoveryEmail || canUpdateRecoveryEmail);
  const manageProfile = supports(catalog, '$.profile');
  const setPermissions = catalog?.['$.permissions.set'];
  const getPermissions = catalog?.['$.permissions.get'];
  const editPermissions = supports(catalog, '$.permissions') && (setPermissions?.type === 'method' || getPermissions?.type === 'method');
  const manageRunners = supports(catalog, '$.runners') && (catalog?.['$.runners.add']?.type === 'method'
    || (catalog?.['$.runners.list']?.type === 'method' && ['$.runners.restart', '$.runners.delete'].some(key => catalog[key]?.type === 'method')));
  const lifecycleVersion = catalog?.['$.lifecycle.get']?.version;
  const readStatus = useMemo(() => snapshotReader(
    () => call<{status: Status}>(id, '$.lifecycle.get', {}, lifecycleVersion),
    result => { if (mounted.current) setStatus(result.status); },
  ), [id, lifecycleVersion, mounted]);
  const synchronizeStatus = useCallback(() => {
    if (lifecycle && lifecycleVersion) void readStatus().catch(() => { /* Keep the directory status when this method is unavailable. */ });
  }, [lifecycle, lifecycleVersion, readStatus]);
  useEffect(synchronizeStatus, [synchronizeStatus, connection, permissionRevision]);
  useNodeOverviewEvent(event => {
    if (event.event === '$.lifecycle.statusChanged') synchronizeStatus();
  });
  async function changeLifecycle(command: 'start' | 'stop') {
    await call(id, '$.lifecycle.' + command, {}, catalog?.['$.lifecycle.' + command]?.version);
    if (mounted.current) await Promise.all([readStatus(), refresh(), refreshOverview()]);
  }
  const lifecycleProps = { status, changeLifecycle: lifecycle ? changeLifecycle : undefined };
  const {chat, list: canListChats} = useMemo(() => chatCapabilities(catalog), [catalog]);
  const [chats, setChats] = useState<string[]>();
  const [chatsError, setChatsError] = useState('');
  const [newChat, setNewChat] = useState(false);
  const [newChatName, setNewChatName] = useState('');
  const [provisionalChat, setProvisionalChat] = useState<string>();
  const [managedChat, setManagedChat] = useState<string>();
  const listVersion = catalog?.['agent.session.list']?.version;
  const readChats = useMemo(() => snapshotReader(async () => {
    const result = await call<{sessions:string[]}>(id, 'agent.session.list', {}, listVersion);
    if (!Array.isArray(result?.sessions) || result.sessions.some(name => typeof name !== 'string' || name.length === 0)) {
      throw Error('The agent returned an invalid session list.');
    }
    return [...new Set(result.sessions)];
  }, sessions => {
    if (!mounted.current) return;
    setChats(sessions);
    setChatsError('');
  }), [id, listVersion, mounted]);
  const refreshChats = useCallback(() => {
    if (canListChats) void readChats().catch(error => {
      if (mounted.current) { setChats(undefined); setChatsError(errorMessage(error)); }
    });
  }, [canListChats, mounted, readChats]);
  useEffect(refreshChats, [refreshChats, permissionRevision, connection]);
  useNodeOverviewEvent(event => {
    if (event.event === 'agent.session.historyChanged' || event.event === 'agent.session.deleted'
      || event.event === '$.lifecycle.statusChanged') refreshChats();
  });
  const segments = decodeAction(action);
  const [section, name] = segments;
  const featureName = section === 'features' && segments.length === 2 ? name : undefined;
  const featureHelp = useFeatureHelp(featureName);
  const contract = featureName && featureHelp?.data && Object.hasOwn(featureHelp.data, featureName)
    ? featureHelp.data[featureName] : undefined;
  const selectedChat = chat && section === 'chat' && segments.length === 2 && name ? chatSession(name) : undefined;
  const preferredChat = selectedChat ?? (managedChat !== undefined && chats?.includes(managedChat) ? managedChat : undefined)
    ?? (chats && defaultChat(chats, lastChat(user, id))) ?? chats?.[0];
  useEffect(() => {
    if (!chat || !canListChats || !chats) return;
    if (selectedChat !== undefined) {
      if (chats.includes(selectedChat)) {
        rememberChat(user, id, selectedChat);
        setManagedChat(selectedChat);
      }
    } else if (!action || action === 'chat') {
      const session = defaultChat(chats, lastChat(user, id));
      if (session !== undefined) openDefaultChat(session);
    }
  }, [action, chat, canListChats, chats, id, user, selectedChat, openDefaultChat]);
  const navigation = { nodeId: id, action: segments.map(encodeURIComponent).join('/'), chooseAction };
  const legacyCreateRoute = section === 'create' && segments.length === 2;
  const legacyCreate = legacyCreateRoute ? createChoices.find(([value]) => value === name)?.[0] : undefined;
  const createKind = create ?? legacyCreate;
  const directChildren = nodes.filter(child => child.parentId === id);
  const clients = directChildren.filter(child => child.type === 'client');
  const memberships = activeMemberships(overview.memberships);
  const owner = type === 'client' && nodes.find(candidate => candidate.id === node.parentId);
  const target = type === 'membership' && nodes.find(candidate => candidate.id === (node.targetId ?? overview.membership?.targetId));
  const profile = nodes.find(candidate => candidate.id === overview.app?.profile);
  const noManifest = manageApp && manifestMissing(overview.manifest);
  const warning = (status === 'error' || status === 'stopped') && overview.app?.lastIssue
    ? overview.app.lastIssue : noManifest ? 'Configure the manifest before starting this APP.'
    : type === 'profile' && overview.scope?.scope?.length === 0 ? 'This profile has no scope. No consumers can use it.'
    : type === 'membership' && status === 'stopped' ? 'This membership is inactive.' : undefined;
  const usableContract = !!catalog && Object.keys(catalog).length > 0;
  const rename = usableContract && type !== 'user' && catalog['$.node.rename']?.type === 'method';
  const iconMethod = catalog?.[nodeIconMethod];
  const iconVersion = iconMethod?.type === 'method' ? iconMethod.version : undefined;
  const [iconPermission, setIconPermission] = useState<{version: string; epoch: number; revision: number}>();
  const changeIcon = iconPermission && iconPermission.version === iconVersion && iconPermission.epoch === epoch
    && iconPermission.revision === permissionRevision;
  useEffect(() => {
    if (iconVersion === undefined) return;
    let active = true;
    void canChangeNodeIcon(id).then(allowed => {
      if (active && allowed) setIconPermission({version:iconVersion, epoch, revision:permissionRevision});
    }, () => {});
    return () => {active = false;};
  }, [id, iconVersion, epoch, permissionRevision]);
  const canImport = catalog?.['codex.setup']?.type === 'method' && catalog['codex.setup'].version === '1';
  const scopeLink = canImport || (catalog?.['$.profile.scope.get']?.type === 'method' && !failure('scope'));
  const scopeCount = overview.scope?.scope?.length;

  const selectedTemplate=section==='template' && segments.length===3 ? templates?.find(t=>t.runner===name && t.template===segments[2]):undefined;
  const cliInput=useMemo(()=>selectedTemplate?{runner:selectedTemplate.runner,template:selectedTemplate.template}:undefined,[selectedTemplate]);
  function saved(){setRevision(n=>n+1);reload();}
  function startNewChat() { setNewChatName(''); setNewChat(true); }
  function closeCreate() { setCreate(undefined); if (legacyCreate) chooseAction(''); }
  function renderAction() {
    if (segments.length === 1) {
      if (section === 'children' && hasChildren) return <OverviewNodeTable title="Children" nodes={directChildren} choose={chooseNode}/>;
      if (section === 'clients' && type === 'user') return <OverviewNodeTable title="Clients" nodes={clients} choose={chooseNode}/>;
      if (section === 'memberships' && memberships) return <OverviewMembershipTable memberships={memberships} nodes={nodes} choose={chooseNode}/>;
    }
    if (!catalog) return catalogError ? null : <p role="status">Loading actions…</p>;
    if (!usableContract) return <p role="status">Actions unavailable.</p>;
    if (section === 'template' && manageApp && templateVersion && !templates) {
      return <p role="status">{templatesError || 'Loading templates…'}</p>;
    }
    if (featureName && !featureHelp?.data) return <p role="status">{featureHelp?.error || 'Loading feature…'}</p>;
    if(manageApp && (selectedTemplate || section==='manifest' && segments.length===2 && ['file','json'].includes(name) || section==='manage' && segments.length===1)) {
      if(selectedTemplate?.type==='cli') return <TerminalSlot node={id} method="$.app.manifest.template.setup"
        feature={catalog['$.app.manifest.template.setup']} input={cliInput}/>;
      const kind=selectedTemplate?'template':section==='manage'?'json':name;
      return <ManifestEditor key={action} id={id} user={user} kind={kind} runner={selectedTemplate?.runner} template={selectedTemplate?.template}
        title={selectedTemplate?.name??(kind==='file'?'From file':'Custom JSON')} status={status} saved={saved}
        schema={manifestInputSchema(catalog['$.app.manifest.set']?.schema?.input)}/>;
    }
    if (section === 'chat' && chat) {
      if (selectedChat !== undefined) {
        if (canListChats && !chats && !chatsError && selectedChat !== provisionalChat) return <p role="status">Loading chats…</p>;
        return <ChatPanel key={selectedChat} id={id} catalog={catalog} nodes={nodes} user={user} lifecycle={status}
          permissionRevision={permissionRevision} sessionKey={selectedChat}
          newSession={chats ? !chats.includes(selectedChat) : provisionalChat === selectedChat}
          onAccepted={() => {
            rememberChat(user, id, selectedChat);
            setProvisionalChat(undefined);
            setChats(previous => previous?.includes(selectedChat) ? previous : [...previous ?? [], selectedChat]);
            refreshChats();
          }} startAgent={lifecycleProps.changeLifecycle ? () => changeLifecycle('start') : undefined} />;
      }
      if (segments.length === 1) return <p role="status">{canListChats && !chats && !chatsError ? 'Loading chats…' : 'Select a chat or start a new one.'}</p>;
    }
    if (segments.length === 1) {
      if (section === 'configuration' && manageApp) return <AppManagement id={id} nodes={nodes} navigation={navigation}
        revision={revision} templates={templates ?? []} options={options} summary={overview.app} manifest={overview.manifest} saved={saved}/>;
      if (section === 'sessions' && chat) return <AgentSessions id={id} catalog={catalog} sessions={chats}
        error={chatsError} selected={preferredChat} select={setManagedChat} newChat={startNewChat} open={session=>chooseAction(chatAction(session))}
        refresh={async()=>{if(canListChats)await readChats();}}/>;
      if (section === 'recovery-email' && showRecoveryEmail) {
        return <UserRecoveryEmail id={id} getVersion={canReadRecoveryEmail ? getRecoveryEmail.version : undefined}
          setVersion={canUpdateRecoveryEmail ? setRecoveryEmail.version : undefined} saved={refreshOverview} />;
      }
      if(section==='environment' && type==='user' && catalog['$.user.env.list']) return <UserEnv id={id}
        getVersion={catalog['$.user.env.list'].version} setVersion={catalog['$.user.env.set']?.type === 'method' ? catalog['$.user.env.set'].version : undefined}
        updated={refreshOverview}/>;
      if(section==='options' && manageApp) return options ? <OptionsEditor id={id} options={options} saved={saved}/> :
        <p role="status">{pending('options') ? 'Loading options…' : failure('options')?.error || 'Options unavailable.'}</p>;
      if (section === 'runners' && manageRunners) return <RunnerInstallerSlot node={id} catalog={catalog} />;
      if (section === 'permissions' && editPermissions && setPermissions?.type === 'method') {
        return <Permissions id={id} getVersion={getPermissions?.type === 'method' ? getPermissions.version : undefined}
          setVersion={setPermissions.version} schema={propsOf(setPermissions.schema?.input).permissions}
          refresh={async()=>{await Promise.all([refresh(),refreshOverview()]);}} />;
      }
      if (section === 'permissions' && editPermissions) return <><h2>Permissions</h2>
        {overview.permissions ? <pre>{formatJSON(overview.permissions.permissions)}</pre> : <p>Stored rules unavailable.</p>}</>;
      if (section === 'profile' && manageProfile) {
        return <Profile id={id} nodes={nodes} feedback={setError} schema={propsOf(catalog['$.profile.scope.set']?.schema?.input).scope}
          canImport={canImport} saved={()=>refreshOverview(['scope'])} />;
      }
    }
    if (segments.length === 2) {
      if (section === 'features' && name && contract) {
        if (streamed(contract)) return <TerminalSlot node={id} method={name} feature={contract} />;
        if (contract.type === 'method') return <Method key={name} user={user} id={id} name={name} feature={contract} refresh={refresh} />;
        return <><h2>{name}</h2><FeatureReference feature={contract} />
          {contract.type === 'event' && <EventLog key={name} node={id} name={name} />}</>;
      }
    }
    return <p role="status">This action is unavailable for this node.</p>;
  }

  return <>
    <section id="node-content" className="node-column overview-column" aria-labelledby="node-name">
      <OverviewHeading node={node} status={lifecycleStatus(type, status)} warning={warning} feedback={setError} rename={rename ? () => setRenaming(true) : undefined}
        changeIcon={changeIcon ? trigger => openIconEditor(node, iconPermission.version, trigger) : undefined}
        start={lifecycle && catalog?.['$.lifecycle.start']?.type === 'method' ? async()=>{
          if (noManifest) chooseAction('configuration');
          else await changeLifecycle('start');
        } : undefined}
        stop={lifecycle && catalog?.['$.lifecycle.stop']?.type === 'method' ? ()=>changeLifecycle('stop') : undefined}
        restart={manageApp && catalog?.['$.app.restart']?.type === 'method' ? async()=>{
          await call(id,'$.app.restart',{},catalog['$.app.restart'].version);
          await Promise.all([readStatus(),refresh(),refreshOverview()]);
        } : undefined}/>
      {catalog === undefined && !catalogError && <OverviewSkeleton/>}
      {catalogError && !usableContract && <button type="button" className="secondary" onClick={reload}>Retry actions</button>}
      {catalog && !usableContract && <p role="status">Actions unavailable.</p>}
      {createChoices.length > 0 && <div className="overview-create" aria-label="Create child node">
        {createChoices.map(([value], index) => <button key={value} type="button" className="secondary"
          data-action={'create/'+value} id={index === 0 ? 'new-node' : undefined} onClick={()=>setCreate(value)}>
          <TreeNodeIcon type={value}/>Create {value}
        </button>)}
      </div>}
      <ul className="overview-rows">
        {chat && <OverviewRow {...{navigation}} icon={MessagesSquare} label="Open chat" id="show-chat" path={preferredChat !== undefined ? chatAction(preferredChat) : 'sessions'}
          value={preferredChat}/>}
        {chat && <OverviewRow {...{navigation}} icon={ScrollText} label="Manage sessions" path="sessions" value={chats?.length ?? (canListChats ? (chatsError ? 'Unavailable' : '…') : undefined)}/>}
        {hasChildren && <OverviewRow {...{navigation}} icon={ListTree} label="Children" id="child-count" path="children" value={directChildren.length+' visible'}/>}
        {type==='user' && <OverviewRow {...{navigation}} icon={Plug} label="Clients" path="clients" value={clients.length+' visible'}/>}
        {catalog?.['$.memberships.list']?.type === 'method' && <OverviewRow {...{navigation}} icon={Link2} label="Get memberships"
          path={memberships ? 'memberships' : undefined} {...summary('memberships', memberships && memberships.length+' active')}/>}
        {type==='client' && <OverviewRow icon={UserRound} label="Owner" value={owner ? <OverviewNodeLink node={owner} choose={chooseNode}/> : 'Unavailable'}/>}
        {type==='membership' && <OverviewRow icon={Crosshair} label="Target"
          {...summary('membership', target ? <OverviewNodeLink node={target} choose={chooseNode}/> : undefined)}/>}
        {manageApp && executors?.type === 'method' && <OverviewExecutors snapshot={overview.executors?.snapshot} pending={pending('executors')}
          failure={failure('executors')} refresh={()=>refreshOverview(['executors'])}/>}
        {manageApp && <OverviewRow {...{navigation}} icon={Settings} label="Configuration" path="configuration" {...summary('app', overview.app?.selected?.runner, overview.app ? 'Unassigned' : 'Unavailable')}/>}
        {manageApp && catalog?.['$.app.options.get']?.type === 'method' && <OverviewRow {...{navigation}}
          icon={SlidersHorizontal} label="Options" path={!failure('options') ? 'options' : undefined}
          {...summary('options', optionIssues > 0
            ? <span className="overview-option-alert"><TriangleAlert size={14} aria-hidden="true"/>{optionIssues} {optionIssues === 1 ? 'needs' : 'need'} attention</span>
            : optionCount === undefined ? undefined : optionCount + (optionCount === 1 ? ' option' : ' options'))}/>}
        {manageApp && <OverviewRow icon={UserRound} label="Authorization profile"
          {...summary('app', profile ? <OverviewNodeLink node={profile} choose={chooseNode}/> :
            overview.app?.profile ? 'Unavailable' : overview.app && 'Unassigned')}/>}
        {manageProfile && <OverviewRow {...{navigation}} icon={Crosshair} label="Scope" id="show-profile"
          path={scopeLink ? 'profile' : undefined}
          {...summary('scope', scopeCount === undefined ? undefined : scopeCount === 0 ? 'Empty' :
            scopeCount + (scopeCount === 1 ? ' selector' : ' selectors'))}/>}
        {manageRunners && <OverviewRow {...{navigation}} icon={Server} label="Runners" id="show-runners" path="runners"/>}
        {showRecoveryEmail && <OverviewRow {...{navigation}} icon={Mail} label="Email" path="recovery-email"
          {...summary('email', overview.email && (overview.email.email || 'not set'))}/>}
        {type==='user' && catalog?.['$.user.env.list']?.type === 'method' && <OverviewRow {...{navigation}} icon={Terminal} label="Terminal environment" path="environment"
          {...summary('environment', overview.environment && Object.keys(overview.environment.env).length+' variables')}/>}
        {editPermissions && <OverviewRow {...{navigation}} icon={ShieldCheck} label="Permissions" path={setPermissions?.type === 'method' || overview.permissions ? 'permissions' : undefined}
          {...summary('permissions', permissionSummary(overview.permissions))}/>}
      </ul>
      {usableContract && <FeatureLinks {...navigation} />}
      {subscriptionError && <p role="status">Live updates unavailable.</p>}
      {(!action || legacyCreateRoute) && <p id="node-error" role="alert">{error || catalogError ||
        (legacyCreateRoute && catalog && !legacyCreate ? 'Creation is unavailable for this node.' : '')}</p>}
    </section>
    {action && !legacyCreateRoute && <section className="action-column" aria-label="Node action">
      {renderAction()}
      <p id="node-error" role="alert">{error || catalogError}</p>
    </section>}
    {(createKind || renaming && rename) && <TreeActionDialog source={node} action={createKind ?? 'rename'} busy={creating} close={createKind ? closeCreate : () => setRenaming(false)}
      run={(operation, fail)=>{
        if (creating) return;
        setCreating(true);
        void operation().catch(reason=>fail(errorMessage(reason))).finally(()=>{if(mounted.current)setCreating(false);});
      }} refresh={()=>refresh()} deleted={async()=>{}} created={async(_,createdId)=>{await refresh(createdId);}}/>}
    {newChat && <Dialog id="new-chat-dialog" labelledBy="new-chat-title" close={() => setNewChat(false)}>
      <form onSubmit={event => {
        event.preventDefault();
        const key = newChatName.trim();
        if (!key) return;
        if (!chats?.includes(key)) setProvisionalChat(key);
        chooseAction(chatAction(key));
        setNewChat(false);
      }}>
        <h2 id="new-chat-title">New chat</h2>
        <label>Session name<input autoFocus required value={newChatName} onChange={event => setNewChatName(event.target.value)} /></label>
        <button type="submit">Open chat</button>
        <button type="button" className="secondary" onClick={() => setNewChat(false)}>Cancel</button>
      </form>
    </Dialog>}
  </>;
}
