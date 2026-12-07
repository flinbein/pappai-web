import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { call, errorMessage, statusLabel, streamed, supports } from './api';
import type { DirectoryNode, Status } from './api';
import { Action, Dialog, useMounted } from './controls';
import { snapshotReader } from './refresh-snapshot';
import { usePappaiEvent } from './use-pappai-event';
import {OptionsEditor,type Options} from './app-configuration';
import {ManifestEditor,type Template} from './app-manifest';
import {manifestInputSchema} from './schema-contracts';
import {propsOf} from './schema-draft';
import {UserEnv} from './user-env';
import { UserRecoveryEmail } from './user-recovery-email';
import { AppManagement } from './app-management';
import { canCreate, choices, CreateNode } from './create-node';
import { FeatureLinks, FeatureReference, Method } from './features';
import { EventLog } from './event-log';
import { NodeActionLink } from './node-action-link';
import { NodeCatalogProvider, useNodeCatalog } from './node-catalog';
import { TerminalSlot } from './terminal-slot';
import { Profile } from './profile';
import { Permissions } from './permissions';
import { RunnerCatalogRevision, RunnerInstallerSlot } from './runner-installer-slot';
import { ChatPanel } from './chat-panel';
import { chatCapabilities } from './chat-capabilities';
import { chatAction, chatSession, defaultChat, lastChat, rememberChat } from './chat-selection';
import type { Refresh } from './workspace';

interface Props {
  user:string;
  node: DirectoryNode;
  nodes: DirectoryNode[];
  permissionRevision: number;
  action: string;
  chooseAction: (path: string) => void;
  refresh: Refresh;
  openDefaultChat: (session: string) => void;
}

function decodeAction(action: string) {
  try {
    return action.split('/').map(decodeURIComponent);
  } catch {
    return [];
  }
}

export function NodePanel(props: Props) {
  const runnerRevision = useContext(RunnerCatalogRevision);
  const revision = props.permissionRevision + (props.node.type === 'workspace' ? runnerRevision : 0);
  return <NodeCatalogProvider key={props.node.id} id={props.node.id} user={props.user} revision={revision}>
    <NodePanelContent {...props} />
  </NodeCatalogProvider>;
}

function NodePanelContent({ user, node, nodes, permissionRevision, action, chooseAction, refresh, openDefaultChat }: Props) {
  const { catalog, error:catalogError, reload } = useNodeCatalog();
  const [status, setStatus] = useState(node.status);
  const [error, setError] = useState('');
  const { id, type } = node;
  const runnerRevision = useContext(RunnerCatalogRevision);
  const mounted = useMounted();

  useEffect(() => { setStatus(node.status); }, [node.status]);

  const hasChildren = supports(catalog, '$.children');
  const createChoices = catalog ? choices.filter(([kind]) => canCreate(kind, catalog)) : [];
  const lifecycle = supports(catalog, '$.lifecycle');
  const manageApp = supports(catalog, '$.app');
  const [revision,setRevision]=useState(0);
  const [templates,setTemplates]=useState<Template[]>([]);
  const [options,setOptions]=useState<Options>();
  const [optionsError,setOptionsError]=useState('');
  useEffect(()=>{
    if(!manageApp) return;
    let active=true;
    if(catalog?.['$.app.manifest.template.list']) call<Template[]>(id,'$.app.manifest.template.list')
      .then(t=>{if(active)setTemplates(t);}).catch(e=>{if(active)setError(errorMessage(e));});
    call<{options:Options}>(id,'$.app.options.get').then(r=>{if(active){setOptions(r.options);setOptionsError('');}})
      .catch(e=>{if(active){setOptions(undefined);setOptionsError(errorMessage(e));}});
    return ()=>{active=false;};
  },[id,manageApp,catalog,revision,runnerRevision]);
  const getRecoveryEmail = catalog?.['$.user.recovery.email.get'];
  const setRecoveryEmail = catalog?.['$.user.recovery.email.set'];
  const canReadRecoveryEmail = getRecoveryEmail?.type === 'method';
  const canUpdateRecoveryEmail = setRecoveryEmail?.type === 'method';
  const showRecoveryEmail = type === 'user' && (canReadRecoveryEmail || canUpdateRecoveryEmail);
  const manageProfile = supports(catalog, '$.profile');
  const setPermissions = catalog?.['$.permissions.set'];
  const editPermissions = supports(catalog, '$.permissions') && setPermissions?.type === 'method';
  const manageRunners = supports(catalog, '$.runners') && (catalog?.['$.runners.add']?.type === 'method'
    || (catalog?.['$.runners.list']?.type === 'method' && ['$.runners.restart', '$.runners.delete'].some(key => catalog[key]?.type === 'method')));
  const readStatus = useMemo(() => snapshotReader(
    () => call<{status: Status}>(id, '$.lifecycle.get'),
    result => { if (mounted.current) setStatus(result.status); },
  ), [id, mounted]);
  function synchronizeStatus() {
    void readStatus().catch(reason => { if (mounted.current) setError(errorMessage(reason)); });
  }
  usePappaiEvent({ node: id, events: '$.lifecycle.statusChanged' }, synchronizeStatus,
    { disabled: !lifecycle, onSubscribed: synchronizeStatus, onError: synchronizeStatus });
  async function changeLifecycle(command: 'start' | 'stop') {
    await call(id, '$.lifecycle.' + command);
    if (mounted.current) await Promise.all([readStatus(), refresh()]);
  }
  const lifecycleProps = { status, changeLifecycle: lifecycle ? changeLifecycle : undefined };
  const {chat, list: canListChats} = useMemo(() => chatCapabilities(catalog), [catalog]);
  const [chats, setChats] = useState<string[]>();
  const [chatsError, setChatsError] = useState('');
  const [newChat, setNewChat] = useState(false);
  const [newChatName, setNewChatName] = useState('');
  const [provisionalChat, setProvisionalChat] = useState<string>();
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
  useEffect(refreshChats, [refreshChats, permissionRevision, status]);
  const chatEvents = ['agent.session.historyChanged','agent.session.deleted']
    .filter(name => catalog?.[name]?.type === 'event');
  usePappaiEvent({node:id,events:chatEvents}, refreshChats, {
    disabled:!canListChats || chatEvents.length === 0,
    onSubscribed:refreshChats,
  });
  const cliShortcuts = type === 'profile' ? Object.entries(catalog ?? {}).filter(([, feature]) => streamed(feature)) : [];
  const segments = decodeAction(action);
  const [section, name] = segments;
  const selectedChat = chat && section === 'chat' && segments.length === 2 && name ? chatSession(name) : undefined;
  useEffect(() => {
    if (!chat || !canListChats || !chats) return;
    if (selectedChat !== undefined) {
      if (chats.includes(selectedChat)) rememberChat(user, id, selectedChat);
    } else if (!action || action === 'chat') {
      const session = defaultChat(chats, lastChat(user, id));
      if (session !== undefined) openDefaultChat(session);
    }
  }, [action, chat, canListChats, chats, id, user, selectedChat, openDefaultChat]);
  const navigation = { nodeId: id, action: segments.map(encodeURIComponent).join('/'), chooseAction };
  const kind = createChoices.find(([value]) => value === name)?.[0];
  const contract = catalog && name && Object.hasOwn(catalog, name) ? catalog[name] : undefined;

  const selectedTemplate=section==='template' && segments.length===3 ? templates.find(t=>t.runner===name && t.template===segments[2]):undefined;
  const cliInput=useMemo(()=>selectedTemplate?{runner:selectedTemplate.runner,template:selectedTemplate.template}:undefined,[selectedTemplate]);
  function saved(){setRevision(n=>n+1);reload();}
  function renderAction() {
    if (!catalog) return catalogError ? null : <p role="status">Loading actions…</p>;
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
      if (section === 'recovery-email' && showRecoveryEmail) {
        return <UserRecoveryEmail id={id} getVersion={canReadRecoveryEmail ? getRecoveryEmail.version : undefined}
          setVersion={canUpdateRecoveryEmail ? setRecoveryEmail.version : undefined} />;
      }
      if(section==='environment' && type==='user' && catalog['$.user.env.list']) return <UserEnv id={id}/>;
      if(section==='options' && manageApp) return options ? <OptionsEditor id={id} options={options} saved={saved}/> :
        <p role="status">{optionsError||'Loading options…'}</p>;
      if (section === 'runners' && manageRunners) return <RunnerInstallerSlot node={id} catalog={catalog} />;
      if (section === 'permissions' && editPermissions) {
        const get = catalog['$.permissions.get'];
        return <Permissions id={id} getVersion={get?.type === 'method' ? get.version : undefined}
          setVersion={setPermissions.version} schema={propsOf(setPermissions.schema?.input).permissions} refresh={refresh} />;
      }
      if (section === 'profile' && manageProfile) {
        return <Profile id={id} nodes={nodes} {...lifecycleProps} feedback={setError} schema={propsOf(catalog['$.profile.scope.set']?.schema?.input).scope}
          canImport={catalog['codex.setup']?.type === 'method' && catalog['codex.setup'].version === '1'} />;
      }
    }
    if (segments.length === 2) {
      if (section === 'features' && name && contract) {
        if (streamed(contract)) return <TerminalSlot node={id} method={name} feature={contract} />;
        if (contract.type === 'method') return <Method key={name} user={user} id={id} name={name} feature={contract} refresh={refresh} />;
        return <><h2>{name}</h2><FeatureReference feature={contract} />
          {contract.type === 'event' && <EventLog key={name} node={id} name={name} />}</>;
      }
      if (section === 'create' && kind) {
        return <CreateNode parent={node} catalog={catalog} type={kind}
          chooseType={value => chooseAction('create/' + value)} close={() => chooseAction('')} refresh={refresh} />;
      }
    }
    return <p role="status">This action is unavailable for this node.</p>;
  }

  return <>
    <section id="node-content" className="node-column" aria-labelledby="node-name">
      <div className="node-heading">
        <div><span id="node-type" className="type-label">{type.toUpperCase()}</span>
          <h1 id="node-name">{node.name}</h1><code id="node-id">{id}</code></div>
        <span id="node-status" className="status" hidden={!status} data-state={status ?? ''}>{status && statusLabel[status]}</span>
      </div>
      {hasChildren && <section id="children"><h2>Child nodes</h2>
        <p id="child-count">Visible child nodes: {nodes.filter(n => n.parentId === id).length}</p>
      </section>}
      {manageApp && <AppManagement nodes={nodes} id={id} refresh={async()=>{await refresh();setRevision(n=>n+1);}} feedback={setError}
        {...lifecycleProps} navigation={navigation} revision={revision} templates={templates} options={options}/>}
      {type==='user' && catalog?.['$.user.env.list'] && <NodeActionLink {...navigation} path="environment">Terminal environment</NodeActionLink>}
      {lifecycle && !manageApp && <section aria-label="Lifecycle"><h2>Lifecycle</h2><div className="app-actions">
        <Action id="lifecycle-start" disabled={status === 'working' || status === 'stopping'}
          feedback={setError} run={() => changeLifecycle('start')}>Start</Action>
        <Action id="lifecycle-stop" className="secondary" disabled={status === 'stopped' || status === 'stopping'}
          feedback={setError} run={() => changeLifecycle('stop')}>Stop</Action>
      </div></section>}
      {(createChoices.length > 0 || chat || manageProfile || manageRunners || editPermissions || showRecoveryEmail || cliShortcuts.length > 0) && <section id="actions">
        <h2>Actions</h2>
        <ul className="action-list">
          {chat && <li><select id="show-chat" aria-label="Select chat" value={selectedChat === undefined ? '' : chatAction(selectedChat)}
            onChange={event => {
              const target = event.target.value;
              if (target === 'new') { setNewChatName(''); setNewChat(true); }
              else if (target) chooseAction(target);
            }}>
            <option value="" disabled>Select chat…</option>
            {selectedChat !== undefined && !chats?.includes(selectedChat) &&
              <option value={chatAction(selectedChat)}>{selectedChat}</option>}
            {chats?.map(session => <option key={session} value={chatAction(session)}>{session}</option>)}
            <option value="new">+ New chat</option>
          </select>{chatsError && <p role="status">{chatsError}</p>}</li>}
          {manageProfile && <li><NodeActionLink {...navigation} id="show-profile" path="profile">Profile settings</NodeActionLink></li>}
          {manageRunners && <li><NodeActionLink {...navigation} id="show-runners" path="runners">Manage runners</NodeActionLink></li>}
          {showRecoveryEmail && <li><NodeActionLink {...navigation} path="recovery-email">Recovery email</NodeActionLink></li>}
          {editPermissions && <li><NodeActionLink {...navigation} path="permissions">Edit permissions</NodeActionLink></li>}
          {cliShortcuts.map(([method]) =>
            <li key={method}><NodeActionLink {...navigation} cliMethod={method} path={'features/' + encodeURIComponent(method)}>{method}</NodeActionLink></li>)}
          {createChoices.map(([value, label], index) => <li key={value}>
            <NodeActionLink {...navigation} id={index === 0 ? 'new-node' : undefined} path={'create/' + value}>Create {label}</NodeActionLink>
          </li>)}
        </ul>
      </section>}
      <FeatureLinks {...navigation} />
      {!action && <p id="node-error" role="alert">{error || catalogError}</p>}
    </section>
    {action && <section className="action-column" aria-label="Node action">
      {renderAction()}
      <p id="node-error" role="alert">{error || catalogError}</p>
    </section>}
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
