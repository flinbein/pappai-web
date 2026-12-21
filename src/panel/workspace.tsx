import { Link, useLocation, useMatch, useNavigate } from 'react-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { call, errorMessage, observePanelConnection, rpc, setPanelWindowPath } from './api';
import type { DirectoryNode } from './api';
import { useMounted } from './controls';
import type { Feedback } from './controls';
import { NodePanel } from './node-panel';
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
import { pruneNodeDrafts } from './session-drafts';
import { NodeIconDialog } from './node-icon-dialog';
import { IdentityMenu } from './identity-menu';
import { AccountPage, AccountsPage } from './account-pages';
import type { Session } from './session';

type Pane = 'tree' | 'node' | 'action';
const narrowScreen = matchMedia('(max-width: 45rem)');
function subscribeWidth(notify: () => void) {
  narrowScreen.addEventListener('change', notify);
  return () => narrowScreen.removeEventListener('change', notify);
}
function nodePath(id: string) { return '/nodes/' + encodeURIComponent(id); }
function actionName(action: string) {
  const names: Record<string, string> = {
    create: 'Create', children: 'Children', memberships: 'Memberships', permissions: 'Permissions', files: 'Files',
    environment: 'Environment', limits: 'Limits', members: 'Members', lease: 'Lease',
  };
  const [group, ...parts] = action.split('/');
  let name = parts.join('/');
  try { name = decodeURIComponent(name); } catch { /* Display an invalid path literally. */ }
  return group === 'create' ? 'Create ' + name.toUpperCase() : name || names[group] || group;
}
export type Refresh = (preferred?: string) => Promise<void>;



export function Workspace({ session, feedback }: { session: Session; feedback: Feedback }) {
  // Storage keys (expanded branches, hidden nodes, drafts) belong to the node the tab acts as.
  const viewer = session.key.actingAs ?? session.identity;
  const [nodes, setNodes] = useState<DirectoryNode[]>([]);
  const [permissionRevision, setPermissionRevision] = useState(0);
  const [connection, setConnection] = useState<number | null>(null);
  const [directoryLoaded, setDirectoryLoaded] = useState(false);
  const location = useLocation();
  useEffect(() => setPanelWindowPath(location.pathname), [location.pathname]);
  const navigate = useNavigate();
  const match = useMatch('/nodes/:nodeId/*');
  const selected = match?.params.nodeId ?? ((location.pathname === '/' || location.pathname === '/terminal')
    ? (nodes.find(node => node.id === viewer) ?? nodes.find(node => node.parentId === null) ?? nodes[0])?.id : undefined);
  const pathAction = match ? location.pathname.split('/').slice(3).join('/').replace(/\/$/, '') : '';
  const legacyFeature = /^methods\/[^/]+$/.test(pathAction);
  const action = legacyFeature ? 'features/' + pathAction.slice('methods/'.length) : pathAction;
  const paneAction = /^create\/(team|app|user|lease)$/.test(action) ? '' : action;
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
  const breadcrumbs = useRef<HTMLElement>(null);
  useEffect(() => {
    if (narrow) breadcrumbs.current?.querySelector('[aria-current="step"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }, [narrow, pane, location.key]);
  const showPane = (next: Pane) => patchView({pane: next});
  const returnPane = useRef<{key: string; pane: Pane} | undefined>(undefined);
  useEffect(() => {
    if (pane !== 'tree') returnPane.current = {key:location.key,pane};
  }, [pane, location.key]);
  const [expanded, setExpanded] = useTreeExpansion(viewer, 'workspace', ['~']);
  const folded = useMemo(() => new Set(nodes.filter(node => !expanded.has(node.id)).map(node => node.id)), [expanded, nodes]);
  const directory = useRef<DirectoryNode[]>([]);
  const directoryReads = useRef(0);
  const [iconEditor, setIconEditor] = useState<{node: DirectoryNode; trigger: HTMLElement}>();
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
        const {nodes} = await rpc<{nodes: DirectoryNode[]}>('discover', {description: true});
        // The tree shows the status of APPs and LEASEs; discover does not carry it.
        return Promise.all(nodes.map(async node => node.type !== 'app' && node.type !== 'lease' ? node
          : {...node, status: await call<{status: DirectoryNode['status']}>(node.id, '$.lifecycle.get').then(r => r.status, () => undefined)}));
      } finally {
        directoryReads.current--;
      }
    },
    snapshot => {
      if (!mounted.current) return;
      directory.current = snapshot;
      pruneNodeDrafts(viewer, new Set(snapshot.map(node => node.id)));
      setNodes(snapshot);
      setDirectoryLoaded(true);
      if (preferred.current && selectCreated(snapshot)) return;
      if (preferred.current) {
        preferred.current = undefined;
        setCreationNotice('The node was created but is currently unavailable in the tree.');
      }
    },
  ), [mounted, selectCreated, viewer]);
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
  // Discover follows the tree and the viewer's rights: $.access.changed tells a node its rights may have changed.
  usePappaiEvent({ events: ['$.node.created', '$.node.deleted', '$.node.changed', '$.access.changed', '$.lifecycle.changed'] },
    event => {
      if (event.name === '$.access.changed') {
        if (event.from !== viewer) return;
        setPermissionRevision(revision => revision + 1);
      }
      if (event.name === '$.lifecycle.changed') {
        const status = (event.data as {status?: DirectoryNode['status']})?.status;
        directory.current = directory.current.map(node => node.id === event.from ? {...node, status} : node);
        setNodes(directory.current);
        return;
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
  function openIconEditor(node: DirectoryNode, trigger: HTMLElement) {
    setIconEditor({node, trigger});
  }
  const selectedNode = nodes.find(node => node.id === selected);
  // /account and /accounts(/ID): the account pages share the node columns (an account's card is the detail column).
  const accountMatch = useMatch('/accounts/:accountId');
  const accountRoute = location.pathname === '/account' ? 'account' : location.pathname === '/accounts' || accountMatch ? 'accounts' : undefined;
  const hasAction = Boolean(paneAction && selectedNode) || !!accountMatch;
  const compactPath = compactSidebar ? workspacePath(nodes, selectedNode) : [];
  const nodeRoute = !!match || location.pathname === '/' || terminalRoute;
  const title = terminalRoute ? 'Terminal' : accountRoute === 'account' ? 'Account' : accountRoute ? 'Accounts' : selectedNode?.name ?? selected;
  return <TerminalProvider nodes={nodes} user={viewer} canChooseSandbox={false}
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
    <div id="workspace" data-pane={narrow && terminalTree ? 'tree' : pane} data-action={hasAction} data-layout={nodeRoute || accountRoute ? 'nodes' : undefined}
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
        permissionRevision={permissionRevision} connection={connection} userId={viewer} session={session}
        refresh={refresh} feedback={feedback} openIconEditor={openIconEditor} toggle={id => setExpanded(previous => treeBranch(previous, id))}
        expand={id => setExpanded(previous => treeBranch(previous, id, true))} choose={chooseNode} />
      {creationNotice && <p role="status">{creationNotice}</p>}</div>
      {filesVisited && <div className="tree-scroll" hidden={compactSidebar || sidebarTab !== 'files'}><FilesTree user={viewer} onTerminal={setFileRequest}/></div>}
      <div ref={setSidebar} className="tree-scroll terminal-tree-slot" hidden={compactSidebar || sidebarTab !== 'terminals'}/>
      <IdentityMenu session={session} feedback={feedback} hidden={compactSidebar}/>
      {!narrow && <WorkspaceSplitter hasDetailsColumn={nodeRoute || !!accountRoute} resize={setSidebarWidth} save={rememberSidebarWidth}/>}
    </aside>
    {nodeRoute && (selected
      ? <NodePanel key={selected} id={selected} node={selectedNode} directoryLoaded={directoryLoaded} nodes={nodes} user={viewer} session={session}
          action={action} chooseAction={next => {
            if (!action) patchView({pane:'node'});
            void navigate(nodePath(selected) + (next ? '/' + next : ''));
          }} chooseNode={chooseNode} openIconEditor={openIconEditor} refresh={refresh} permissionRevision={permissionRevision}
          openAccounts={() => void navigate('/accounts')} />
      : <section className={pane === 'action' ? 'action-column' : 'node-column'}><p id="pick-node" role="status">{
        !directoryLoaded ? 'Loading node tree…' : 'Select a node in the tree.'
      }</p></section>)}
    {nodeRoute && !hasAction && <div className="node-detail-placeholder" aria-hidden="true"/>}
    <section ref={setDrawer} className="terminal-column terminal-drawer" aria-label="Terminal"/>
    {accountRoute === 'account' && <AccountPage session={session} nodes={nodes} choose={chooseNode}/>}
    {accountRoute === 'accounts' && <AccountsPage session={session} nodes={nodes} choose={chooseNode} selected={accountMatch?.params.accountId}
      select={id => void navigate(id ? '/accounts/' + encodeURIComponent(id) : '/accounts')}/>}
    {accountRoute && !accountMatch && <div className="node-detail-placeholder" aria-hidden="true"/>}
    {!nodeRoute && !terminalRoute && !accountRoute && <section className="node-column"><p>Page not found.</p><Link to="/">Workspace</Link></section>}
    {iconEditor && <NodeIconDialog node={nodes.find(node => node.id === iconEditor.node.id) ?? iconEditor.node}
      refresh={refresh} feedback={feedback} close={() => {
        setIconEditor(undefined);
        requestAnimationFrame(() => iconEditor.trigger.focus({preventScroll:true}));
      }}/>}
  </div></TerminalProvider>;
}
