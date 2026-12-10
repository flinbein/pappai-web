import { Link, useLocation, useMatch, useNavigate } from 'react-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { errorMessage, observePanelConnection, rpc, setPanelWindowPath } from './api';
import { DebugConsole } from './debug-console';
import type { Catalog, DirectoryNode, Session } from './api';
import { Action, useMounted } from './controls';
import type { Feedback } from './controls';
import { NodePanel } from './node-panel';
import { RunnerInstallerProvider } from './runner-installer-slot';
import { snapshotReader } from './refresh-snapshot';
import { TerminalProvider } from './terminal-slot';
import {FilesTree} from './files-tree';
import {treeBranch, useTreeExpansion} from './tree-expansion';
import {workspaceSelection} from '../terminal/drawer-state';
import type {FileTerminalRequest} from '../terminal/file-terminal';
import { usePappaiEvent } from './use-pappai-event';
import { useEntryState } from './entry-state';
import { WorkspaceTree } from './workspace-tree';
import { compactSidebarWidth, readSidebarWidth, saveSidebarWidth, WorkspacePath, workspacePath, WorkspaceSplitter } from './workspace-sidebar';
import { pruneMethodDrafts, pruneNodeDrafts } from './session-drafts';
import { chatAction } from './chat-selection';
import { ThemeSetting } from './theme-setting';
import { NodeIconDialog, nodeIconEvent } from './node-icon-dialog';

type Pane = 'tree' | 'node' | 'action';
const draftSweepInterval = 30 * 60 * 1000;
const narrowScreen = matchMedia('(max-width: 45rem)');
function subscribeWidth(notify: () => void) {
  narrowScreen.addEventListener('change', notify);
  return () => narrowScreen.removeEventListener('change', notify);
}
function nodePath(id: string) { return '/nodes/' + encodeURIComponent(id); }
function actionName(action: string) {
  const names: Record<string, string> = {
    create: 'Create', chat: 'Chat', manage: 'Manage', profile: 'Profile', runners: 'Manage runners', permissions: 'Edit permissions',
  };
  const [group, ...parts] = action.split('/');
  let name = parts.join('/');
  try { name = decodeURIComponent(name); } catch { /* Display an invalid path literally. */ }
  return group === 'create' ? 'Create ' + name.toUpperCase() : name || names[group] || group;
}
export type Refresh = (preferred?: string) => Promise<void>;



export function Workspace({ session, feedback, signOut }: { session: Session; feedback: Feedback; signOut: () => Promise<void> }) {
  const [nodes, setNodes] = useState<DirectoryNode[]>([]);
  const [permissionRevision, setPermissionRevision] = useState(0);
  const [connection, setConnection] = useState<number | null>(null);
  const [directoryLoaded, setDirectoryLoaded] = useState(false);
  const location = useLocation();
  useEffect(() => setPanelWindowPath(location.pathname), [location.pathname]);
  const navigate = useNavigate();
  const match = useMatch('/nodes/:nodeId/*');
  const selected = match?.params.nodeId ?? ((location.pathname === '/' || location.pathname === '/terminal') ? nodes[0]?.id : undefined);
  const pathAction = match ? location.pathname.split('/').slice(3).join('/').replace(/\/$/, '') : '';
  const legacyFeature = /^methods\/[^/]+$/.test(pathAction);
  const action = legacyFeature ? 'features/' + pathAction.slice('methods/'.length) : pathAction;
  const paneAction = /^create\/(team|profile|app|user|client)$/.test(action) ? '' : action;
  useEffect(() => {
    if (!legacyFeature || !selected || (history.state?.key ?? 'default') !== location.key) return;
    void navigate({pathname:nodePath(selected) + '/' + action, search:location.search, hash:location.hash},
      {replace:true, state:location.state});
  }, [action, legacyFeature, selected, location, navigate]);
  const terminalRoute = location.pathname === '/terminal';
  const [sidebarTab, setSidebarTab] = useState<'workspace' | 'files' | 'terminals'>(terminalRoute ? 'terminals' : 'workspace');
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth);
  const [filesVisited, setFilesVisited] = useState(false);
  const [fileRequest, setFileRequest] = useState<FileTerminalRequest>();
  const [sidebar, setSidebar] = useState<HTMLDivElement | null>(null);
  const [drawer, setDrawer] = useState<HTMLElement | null>(null);
  const [drawerRequested, setDrawerRequested] = useState(true);
  const [terminalTree, setTerminalTree] = useState(false);
  const navigationIntent = useRef(0);
  const [view, patchView] = useEntryState();
  const narrow = useSyncExternalStore(subscribeWidth, () => narrowScreen.matches);
  const compactSidebar = !narrow && sidebarWidth !== undefined && sidebarWidth < compactSidebarWidth;
  function rememberSidebarWidth(width?: number) {
    setSidebarWidth(width);
    saveSidebarWidth(width);
  }
  const defaultPane = paneAction ? 'action' : location.pathname === '/' ? 'tree' : 'node';
  const pane = view.pane === 'tree' || view.pane === 'node' ||
    (view.pane === 'action' && paneAction) ? view.pane : defaultPane;
  const openDefaultChat = useCallback((session: string) => {
    // React may still be committing an older help result after a navigation.
    // Compare the live history entry, including breadcrumb changes and Back.
    const entry = history.state;
    if (!selected || (entry?.key ?? 'default') !== location.key) return;
    const node = nodePath(selected);
    const path = location.pathname.replace(/\/$/, '');
    if (path !== node + '/chat' && (path !== node || entry?.pappaiView?.pane)) return;
    void navigate(node + '/' + chatAction(session), {replace:true});
  }, [location.key, location.pathname, selected, navigate]);
  const breadcrumbs = useRef<HTMLElement>(null);
  useEffect(() => {
    if (narrow) breadcrumbs.current?.querySelector('[aria-current="step"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }, [narrow, pane, location.key]);
  const showPane = (next: Pane) => patchView({pane: next});
  const returnPane = useRef<{key: string; pane: Pane} | undefined>(undefined);
  useEffect(() => {
    if (pane !== 'tree') returnPane.current = {key:location.key,pane};
  }, [pane, location.key]);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (menu.current) menu.current.open = false; }, [location.key]);
  const [expanded, setExpanded] = useTreeExpansion(session.user, 'workspace', ['~']);
  const folded = useMemo(() => new Set(nodes.filter(node => !expanded.has(node.id)).map(node => node.id)), [expanded, nodes]);
  const directory = useRef<DirectoryNode[]>([]);
  const directoryReads = useRef(0);
  const [iconEditor, setIconEditor] = useState<{node: DirectoryNode; version: string; trigger: HTMLElement}>();
  const preferred = useRef<string | undefined>(undefined);
  const [creationNotice, setCreationNotice] = useState('');
  const mounted = useMounted();
  const selectCreated = useCallback((snapshot: DirectoryNode[]) => {
    const created = snapshot.find(node => node.id === preferred.current);
    if (!created) return false;
    preferred.current = undefined;
    setCreationNotice('');
    void navigate(nodePath(created.id));
    setExpanded(previous => {
      const next = new Set(previous);
      let parent = created.parentId;
      while (parent) {
        next.add(parent);
        parent = snapshot.find(node => node.id === parent)?.parentId ?? null;
      }
      return next;
    });
    return true;
  }, [navigate, setExpanded]);
  const readDirectory = useMemo(() => snapshotReader(
    async () => {
      directoryReads.current++;
      try {
        return await rpc<DirectoryNode[]>('discover', {});
      } finally {
        directoryReads.current--;
      }
    },
    snapshot => {
      if (!mounted.current) return;
      directory.current = snapshot;
      if (session.user) pruneNodeDrafts(session.user, new Set(snapshot.map(node => node.id)));
      setNodes(snapshot);
      setDirectoryLoaded(true);
      if (preferred.current && selectCreated(snapshot)) return;
      if (preferred.current) {
        preferred.current = undefined;
        setCreationNotice('The node was created but is currently unavailable in the tree.');
      }
    },
  ), [mounted, selectCreated, session.user]);
  useEffect(() => {
    const user = session.user;
    if (!directoryLoaded || !user) return;
    let active = true;
    let running = false;
    async function sweep(account: string) {
      if (running) return;
      running = true;
      try {
        const nodes = new Set(directory.current.map(node => node.id));
        for (const node of pruneNodeDrafts(account, nodes)) {
          if (!active) return;
          try {
            const requestedAt = Date.now();
            const catalog = await rpc<Catalog>('help', {node, features:true, description:false});
            if (active) pruneMethodDrafts(account, node, catalog, requestedAt);
          } catch { /* Retry cleanup after a successful catalog read. */ }
        }
      } finally {
        running = false;
      }
    }
    void sweep(user);
    const timer = setInterval(() => {
      void readDirectory().catch(() => {}).then(() => { if (active) void sweep(user); });
    }, draftSweepInterval);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [directoryLoaded, readDirectory, session.user]);
  const refresh = useCallback(async (createdId?: string) => {
    if (!createdId) return readDirectory();
    if (!mounted.current) return;
    preferred.current = createdId;
    if (selectCreated(directory.current)) return;
    try {
      await readDirectory();
    } catch (error) {
      if (mounted.current && preferred.current === createdId) {
        setCreationNotice('The node was created. Could not refresh the tree: ' + errorMessage(error));
      }
    }
  }, [readDirectory, selectCreated, mounted]);

  const synchronize = useCallback(() => {
    void readDirectory().catch(error => { if (mounted.current) feedback(errorMessage(error)); });
  }, [readDirectory, feedback, mounted]);
  usePappaiEvent({ events: ['$.node.created', '$.node.deleted', '$.node.nameChanged', '$.permissions.changed',
    '$.effectivePermissions.invalidated', '$.lifecycle.statusChanged', nodeIconEvent] },
    event => {
      if (event.event === nodeIconEvent) {
        const {from, data} = event;
        if (!data || typeof data !== 'object' || !('icon' in data) ||
          (typeof data.icon !== 'string' && data.icon !== null)) return;
        const icon = data.icon ?? undefined;
        if (directory.current.some(node => node.id === from && node.icon !== icon)) {
          directory.current = directory.current.map(node => node.id === from ? {...node, icon} : node);
          setNodes(directory.current);
        }
        // A read already underway may have captured the previous icon.
        if (directoryReads.current) synchronize();
        return;
      }
      if (event.event === '$.effectivePermissions.invalidated' && event.from === session.user) {
        setPermissionRevision(revision => revision + 1);
      }
      synchronize();
    }, { onError: error => {
      feedback('Could not subscribe to node tree updates: ' + errorMessage(error));
    } });
  useEffect(() => observePanelConnection(connection => {
    setConnection(connection);
    if (connection !== null) synchronize();
  }), [synchronize]);

  function chooseNode(id: string) {
    const selection = workspaceSelection(selected, id);
    if (selection.hideTerminal) {navigationIntent.current++; setDrawerRequested(false); setTerminalTree(false);}
    if (!selection.navigate) {
      if (pane === 'tree') showPane(paneAction ? 'action' : 'node');
      return;
    }
    preferred.current = undefined;
    setCreationNotice('');
    feedback('');
    void navigate(nodePath(id));
  }
  function openIconEditor(node: DirectoryNode, version: string, trigger: HTMLElement) {
    setIconEditor({node, version, trigger});
  }
  const selectedNode = nodes.find(node => node.id === selected);
  const hasAction = Boolean(paneAction && selectedNode);
  const compactPath = compactSidebar ? workspacePath(nodes, selectedNode) : [];
  const account = nodes.find(node => node.id === session.user)?.name || session.user;
  const consoleRoute = location.pathname === '/console' || location.pathname === '/rpc';
  const nodeRoute = !!match || location.pathname === '/' || terminalRoute;
  const title = terminalRoute ? 'Terminal' : consoleRoute ? 'Console' : selectedNode?.name ?? selected;
  return <TerminalProvider nodes={nodes} user={session.user} canChooseSandbox={session.canChooseSandbox}
    fileRequest={fileRequest} onFileRequestHandled={() => setFileRequest(undefined)}
    sidebar={sidebar} drawer={drawer} drawerRequested={drawerRequested} narrow={narrow}
    cliVisible={nodeRoute && (!narrow || pane === 'action')} terminalRoute={terminalRoute} feedback={feedback} navigationIntent={navigationIntent}
    onNavigateToTerminal={() => {
      if (narrow && pane === 'tree' && returnPane.current?.key === location.key) showPane(returnPane.current.pane);
      setTerminalTree(false);
      setDrawerRequested(true);
    }}
    onNewCommand={(node,method) => {
      navigationIntent.current++;
      setDrawerRequested(false);
      setTerminalTree(false);
      const path = nodePath(node) + '/features/' + encodeURIComponent(method);
      if (location.pathname === path) showPane('action');
      else void navigate(path);
    }}
    onShowTree={() => {setSidebarTab('terminals'); setTerminalTree(true); navigationIntent.current++; setDrawerRequested(false);}}
    onHide={() => {navigationIntent.current++; setDrawerRequested(false);}}>
    <RunnerInstallerProvider><div id="workspace" data-pane={narrow && terminalTree ? 'tree' : pane} data-action={hasAction} data-layout={nodeRoute ? 'nodes' : undefined}
      style={sidebarWidth === undefined ? undefined : {'--workspace-sidebar-width':sidebarWidth + 'px'} as CSSProperties}>
    <nav ref={breadcrumbs} className="breadcrumbs" aria-label="Workspace panes">
      <button aria-current={pane === 'tree' ? 'step' : undefined} onClick={() => {setTerminalTree(false); showPane('tree');}}>Workspace</button>
      {title && <><span aria-hidden="true">›</span><button aria-current={pane === 'node' ? 'step' : undefined}
        onClick={() => {setTerminalTree(false); showPane('node');}}>{title}</button></>}
      {paneAction && <><span aria-hidden="true">›</span><button aria-current={pane === 'action' ? 'step' : undefined}
        onClick={() => {setTerminalTree(false); showPane('action');}}>{actionName(action)}</button></>}
    </nav>
    <aside id="workspace-sidebar" className="directory" aria-label="Workspace navigation">
      {compactSidebar && <WorkspacePath root={nodes.find(node => node.type === 'workspace')} path={compactPath} restore={() => rememberSidebarWidth()} choose={node => {
        rememberSidebarWidth();
        setSidebarTab('workspace');
        setExpanded(previous => {
          const next = new Set(previous);
          next.add('~');
          for (const ancestor of compactPath) {
            if (ancestor.id === node.id) break;
            next.add(ancestor.id);
          }
          return next;
        });
        chooseNode(node.id);
      }}/>}
      <nav className="sidebar-tabs" aria-label="Sidebar" hidden={compactSidebar}>
        <button id="nav-workspace" aria-label="Workspace" title="Workspace" aria-pressed={sidebarTab === 'workspace'} onClick={() => setSidebarTab('workspace')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="6" height="6" rx="1"/><path d="M7 9v9h5m-5-5h5"/><rect x="12" y="10" width="7" height="5" rx="1"/><rect x="12" y="16" width="7" height="5" rx="1"/></svg><span>Workspace</span>
        </button>
        <button id="nav-files" aria-label="Files" title="Files" aria-pressed={sidebarTab === 'files'} onClick={() => {setFilesVisited(true); setSidebarTab('files');}}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h7l2 2h9v11H3z"/></svg><span>Files</span>
        </button>
        <button id="nav-terminal" aria-label="Terminals" title="Terminals" aria-pressed={sidebarTab === 'terminals'} onClick={() => setSidebarTab('terminals')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m6 9 3 3-3 3m5 0h5"/></svg><span>Terminals</span>
        </button>
      </nav>
      <div className="tree-scroll" hidden={compactSidebar || sidebarTab !== 'workspace'}><WorkspaceTree nodes={nodes} selected={selected} folded={folded} locationKey={location.key}
        permissionRevision={permissionRevision} connection={connection} userId={session.user}
        refresh={refresh} feedback={feedback} openIconEditor={openIconEditor} toggle={id => setExpanded(previous => treeBranch(previous, id))}
        expand={id => setExpanded(previous => treeBranch(previous, id, true))} choose={chooseNode} />
      {creationNotice && <p role="status">{creationNotice}</p>}</div>
      {filesVisited && <div className="tree-scroll" hidden={compactSidebar || sidebarTab !== 'files'}><FilesTree user={session.user} onTerminal={setFileRequest}/></div>}
      <div ref={setSidebar} className="tree-scroll terminal-tree-slot" hidden={compactSidebar || sidebarTab !== 'terminals'}/>
      <details ref={menu} className="account-menu" hidden={compactSidebar}>
        <summary aria-label={'Account ' + account}><span className="avatar" aria-hidden="true">{account?.slice(0,1).toUpperCase()}</span>
          <strong>{account}</strong><span className="chevron" aria-hidden="true">⌃</span></summary>
        <div className="account-items">
          <ThemeSetting />
          <Link id="nav-rpc" to="/console" onClick={() => {navigationIntent.current++; setDrawerRequested(false);}}>Console</Link>
          <Action id="logout" feedback={feedback} run={signOut}>Sign out</Action>
        </div>
      </details>
      {!narrow && <WorkspaceSplitter hasDetailsColumn={nodeRoute} resize={setSidebarWidth} save={rememberSidebarWidth}/>}
    </aside>
    {nodeRoute && (selected
      ? <NodePanel key={selected} id={selected} node={selectedNode} directoryLoaded={directoryLoaded} nodes={nodes} user={session.user!}
          action={action} chooseAction={next => {
            if (!action) patchView({pane:'node'});
            void navigate(nodePath(selected) + (next ? '/' + next : ''));
          }} chooseNode={chooseNode} openDefaultChat={openDefaultChat} openIconEditor={openIconEditor} refresh={refresh} permissionRevision={permissionRevision} />
      : <section className={pane === 'action' ? 'action-column' : 'node-column'}><p id="pick-node" role="status">{
        !directoryLoaded ? 'Loading node tree…' : 'Select a node in the tree.'
      }</p></section>)}
    {nodeRoute && !hasAction && <div className="node-detail-placeholder" aria-hidden="true"/>}
    {consoleRoute && <section id="rpc-panel" className="node-column"><DebugConsole initial={location.pathname==='/rpc' ? 'RPC' : 'Log'}
      refresh={refresh} feedback={feedback}/></section>}
    <section ref={setDrawer} className="terminal-column terminal-drawer" aria-label="Terminal"/>
    {!nodeRoute && !terminalRoute && !consoleRoute && <section className="node-column"><p>Page not found.</p><Link to="/">Workspace</Link></section>}
    {iconEditor && <NodeIconDialog node={nodes.find(node => node.id === iconEditor.node.id) ?? iconEditor.node}
      version={iconEditor.version} refresh={refresh} feedback={feedback} close={() => {
        setIconEditor(undefined);
        requestAnimationFrame(() => iconEditor.trigger.focus({preventScroll:true}));
      }}/>}
  </div></RunnerInstallerProvider></TerminalProvider>;
}
