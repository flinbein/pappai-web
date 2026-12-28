import {browserDownload} from './file-transfers';
import {type CSSProperties, type RefObject, useCallback, useLayoutEffect, useRef, useState} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {TerminalView} from './view';
import {bindPanelSwipe, type TerminalSwipe} from './touch';
import {treeBranch, useTreeExpansion} from '../panel/tree-expansion';
import {restoreTerminal, type SavedTerminal} from './drawer-state';
import {canOpenTerminalPictureInPicture, openTerminalPictureInPicture} from './picture-in-picture';
import {rememberTheme, savedTheme, themeStyle, type ThemeName} from './themes';
import {LaunchForm} from './launch-form';
import {canLendAll} from '../logic/call-lease';
import {activeTerminalPort, connectTerminalWindow} from '../panel/shared-client';
import type {TerminalEntry, TerminalEvent, TerminalRequest, TerminalState} from './protocol';
import {call, errorMessage, type DirectoryNode} from '../panel/api';
import type {CliAction,TerminalStart} from './launch-input';
import {fileTerminalCommand, type FileTerminalRequest} from './file-terminal';
import {isRunAgainShortcut,isUnmodifiedEscape} from './keys';
import {TerminalHub} from './hub';
import {TreeMenu, useTreeContextMenu} from '../panel/tree-menu';
import {TreeChevron} from '../panel/tree-chevron';
import {TreeNodeIcon} from '../panel/tree-node-icon';
import '../panel/tree-entry.css';

export type {TerminalState} from './protocol';
type TerminalTab = {
  theme: ThemeName;
  id: number;
  cli?: {node: string; method: string};
  epoch?: number;
  owner?: boolean;
  group?: string;
  nodeName?: string;
  sandbox: boolean;
  program: string;
  title: string;
  state: TerminalState;
  detail: string;
  outputPrompt?:string;
  redirected?:boolean;
  canRunAgain?:boolean;
  run?:number;
};
export type TerminalUpdate = Partial<Pick<TerminalTab, 'program' | 'title' | 'state' | 'detail' | 'outputPrompt'>>;
function groupId(action: CliAction) { return JSON.stringify([action.node, action.method]); }
function live(tab: TerminalTab) { return tab.state === 'online' || tab.state === 'connecting'; }
function canRunAgain(tab:TerminalTab) { return !!tab.canRunAgain && !live(tab); }
function showsLaunchError(tab:TerminalTab) { return tab.state==='failed' && !tab.run; }
const rootGroup = 'terminals-root';

function groupStatus(tabs: TerminalTab[]): TerminalState {
  for (const state of ['online', 'connecting', 'failed', 'nonzero'] as const) {
    if (tabs.some(tab => tab.state === state)) return state;
  }
  return 'closed';
}

function TerminalStatusIcon({state, label}: {state: TerminalState; label: string}) {
  const icon = useRef<HTMLSpanElement>(null);
  const previous = useRef(state);
  useLayoutEffect(() => {
    if (previous.current === state) return;
    previous.current = state;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const pulse = icon.current!.animate([
      {transform:'scale(1)', boxShadow:'0 0 0 0 transparent'},
      {transform:'scale(1.4)', boxShadow:'0 0 0 2px currentColor', offset:0.25},
      {transform:'scale(1)', boxShadow:'0 0 0 6px transparent'},
    ], {duration:650, iterations:state === 'online' ? 1 : 2, easing:'ease-out'});
    return () => pulse.cancel();
  }, [state]);
  return <span ref={icon} className="terminal-tab-dot" role="img" title={label} aria-label={label}/>;
}

interface Props {
  nodes: DirectoryNode[];
  user: string | null;
  sidebar: HTMLElement | null;
  drawer: HTMLElement | null;
  drawerRequested: boolean;
  narrow: boolean;
  cliVisible: boolean;
  terminalRoute: boolean;
  slot?: {action: CliAction; element: HTMLElement; entryKey: string};
  canChooseSandbox: boolean;
  fileRequest?: FileTerminalRequest;
  onFileRequestHandled():void;
  onNavigateToTerminal(): void;
  onNewCommand(node:string,method:string):void;
  onShowTree(): void;
  onHide(): void;
  feedback(message: string): void;
  routeKey: string;
  navigationIntent: RefObject<number>;
}

function readSaved(key: string): SavedTerminal | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (typeof value?.worker === 'string' && Number.isSafeInteger(value.id)) return value;
  } catch { /* Storage is optional. */ }
}

export default function TerminalTabs({nodes, user, sidebar, drawer, drawerRequested, narrow, cliVisible, terminalRoute, slot, fileRequest, onFileRequestHandled,
  canChooseSandbox, onNavigateToTerminal, onNewCommand, onShowTree, onHide, feedback, routeKey, navigationIntent}: Props) {
  const sharedPort = activeTerminalPort();
  const [localPort,setLocalPort] = useState<MessagePort>();
  const port = sharedPort ?? localPort;
  useLayoutEffect(() => {
    if (sharedPort) return;
    const channel = new MessageChannel();
    const hub = new TerminalHub();
    channel.port2.onmessage=({data}:MessageEvent<TerminalRequest>) => hub.receive(channel.port2,data);
    hub.attach(channel.port2);
    channel.port1.onmessage=({data}:MessageEvent<TerminalEvent>) => {
      if (data.type==='terminal.registry') channel.port1.postMessage({type:'terminal.registryAck',seq:data.seq});
    };
    const dispose = () => {
      hub.dispose();
      channel.port1.close();
      channel.port2.close();
    };
    window.addEventListener('pagehide',dispose,{once:true});
    setLocalPort(channel.port1);
    return () => {window.removeEventListener('pagehide',dispose); dispose();};
  },[sharedPort]);
  const storageKey = 'pappai.terminal.drawer.' + user;
  const [worker, setWorker] = useState<string>();
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [selected, setSelected] = useState<number>();
  const [restored, setRestored] = useState(false);
  const [expanded, setExpanded] = useTreeExpansion(user, 'terminals');
  const [launchTheme, setLaunchTheme] = useState(savedTheme);
  const [launchVisible, setLaunchVisible] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const [preset, setPreset] = useState<{argv:string[];cwd?:string;stdin?:File|string}>();
  const [pipId, setPipId] = useState<number>();
  const [sidebarMenu, setSidebarMenu] = useState<({id:number;group?:never}|{id?:never;group:string})&{x:number;y:number;row:HTMLElement}>();
  const contextHandlers = useTreeContextMenu();
  const pip = useRef<{id:number; close():void} | null>(null);
  const pipRequest = useRef(0);
  const frame = useRef<HTMLDivElement>(null);
  const exiting = useRef<Animation | null>(null);
  const launches = useRef(new Map<string,{routeKey: string; navigation: number; interaction: number}>());
  const interaction = useRef(0);
  const active = tabs.find(tab => tab.id === selected);
  const drawerOpen = drawerRequested && (launchVisible || !!active);
  const pipSupported = !!sharedPort && !narrow && canOpenTerminalPictureInPicture();
  const mac = navigator.platform.startsWith('Mac');
  const runAgainHint = mac ? '⌘+Enter' : 'Ctrl+Enter';

  function post(message: TerminalRequest) { port?.postMessage(message); }

  function expand(group?: string) {
    if (group) setExpanded(previous => treeBranch(previous, group, true));
  }

  function hide() {
    setLaunchVisible(false);
    onHide();
  }

  function animateExit(after: () => void) {
    const panel = frame.current;
    if (!drawerOpen || !panel || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      after();
      return;
    }
    exiting.current?.finish();
    panel.dataset.exiting = '';
    const animation = panel.animate(
      [{transform:'translateX(0)',opacity:1}, {transform:'translateX(-1.25rem)',opacity:0}],
      {duration:150,easing:'ease-in',fill:'forwards'},
    );
    exiting.current = animation;
    void animation.finished.then(() => {
      if (exiting.current === animation) {
        exiting.current = null;
        delete panel.dataset.exiting;
      }
      animation.cancel();
      after();
    }, () => {});
  }

  useLayoutEffect(() => () => exiting.current?.cancel(), []);

  function closePictureInPicture() {
    pipRequest.current++;
    const current = pip.current;
    pip.current = null;
    setPipId(undefined);
    current?.close();
  }

  function chooseTab(tab: TerminalTab) {
    interaction.current++;
    if (pip.current?.id === tab.id) closePictureInPicture();
    if (live(tab)) post({type:'terminal.take',id:tab.id});
    setSelected(tab.id);
    expand(tab.group);
    setLaunchVisible(false);
    onNavigateToTerminal();
  }

  function showLaunch() {
    interaction.current++;
    if (preset) {
      setPreset(undefined);
      setFormVersion(value => value + 1);
    }
    setLaunchVisible(true);
    onNavigateToTerminal();
  }

  function runAgain(tab:TerminalTab) {
    if (!canRunAgain(tab)) return;
    chooseTab(tab);
    post({type:'terminal.runAgain',id:tab.id});
  }

  function chooseTheme(theme: ThemeName, id?: number) {
    setLaunchTheme(theme);
    rememberTheme(theme);
    if (port && id !== undefined) post({type:'terminal.theme',id,theme});
    else if (id !== undefined) setTabs(items => items.map(tab => tab.id === id ? {...tab, theme} : tab));
  }

  const update = useCallback((id: number, change: TerminalUpdate) => {
    setTabs(previous => previous.map(tab => tab.id === id ? {...tab, ...change} : tab));
  }, []);

  function finishLaunch(id: number) {
    setSelected(id);
    setLaunchVisible(false);
    setPreset(undefined);
    setFormVersion(value => value + 1);
    onNavigateToTerminal();
  }

  function launch(command: TerminalStart, sandbox: boolean) {
    if (!port) return;
    interaction.current++;
    const group = 'cli' in command ? groupId(command.cli) : undefined;
    const nodeName = 'cli' in command ? nodes.find(node => node.id === command.cli.node)?.name : undefined;
    const requestId = crypto.randomUUID();
    launches.current.set(requestId,{routeKey,navigation:navigationIntent.current,interaction:interaction.current});
    post({type:'terminal.launch',requestId,command,sandbox,theme:launchTheme,nodeName});
    expand(group);
  }

  const handledFileRequest = useRef<FileTerminalRequest>(undefined);
  useLayoutEffect(() => {
    if (!fileRequest || fileRequest === handledFileRequest.current) return;
    handledFileRequest.current = fileRequest;
    onFileRequestHandled();
    if (fileRequest.action === 'run') {
      showLaunch();
      setPreset({...fileTerminalCommand(fileRequest),stdin:fileRequest.stdin});
      setFormVersion(value => value + 1);
      return;
    }
    const intent = ++interaction.current;
    const navigation = navigationIntent.current;
    // The effective environment of the identity (EDITOR, SHELL) comes from $.env.state.
    const settings = user ? call<{vars?:Record<string,string>}>(user,'$.env.state').then(result => ({env: result.vars})) : Promise.resolve(undefined);
    void settings.then(result => {
      if (intent === interaction.current && navigation === navigationIntent.current)
        launch(fileTerminalCommand(fileRequest,result?.env),true);
    }).catch(error => {
      if (intent === interaction.current && navigation === navigationIntent.current) feedback(errorMessage(error));
    });
  });

  function removeTabs(items: TerminalTab[], confirmation?: string) {
    if (confirmation && items.some(live) && !window.confirm(confirmation)) return;
    const ids = new Set(items.map(item => item.id));
    const wasSelected = selected !== undefined && ids.has(selected);
    const intent = interaction.current;
    function finish() {
      if (pip.current && ids.has(pip.current.id)) closePictureInPicture();
      post({type:'terminal.remove',ids:[...ids]});
      if (wasSelected && intent === interaction.current) {
        setSelected(undefined);
        hide();
      }
    }
    if (wasSelected && !launchVisible) animateExit(finish);
    else finish();
  }

  const remove = (tab: TerminalTab, skipConfirmation: boolean) =>
    removeTabs([tab],skipConfirmation ? undefined : 'Close this terminal and end its running process?');

  useLayoutEffect(() => {
    if (!worker || restored) return;
    const id = restoreTerminal(readSaved(storageKey),worker,tabs);
    setSelected(id);
    if (terminalRoute && id === undefined) setLaunchVisible(true);
    setRestored(true);
  }, [worker, restored, tabs, storageKey, terminalRoute]);

  useLayoutEffect(() => {
    if (!restored) return;
    try {
      if (drawerOpen && !launchVisible && active) sessionStorage.setItem(storageKey,JSON.stringify({worker,id:active.id}));
      else sessionStorage.removeItem(storageKey);
    } catch { /* The drawer still works without storage. */ }
  }, [drawerOpen, launchVisible, active, worker, restored, storageKey]);

  const receive = useRef<(event: TerminalEvent) => void>(() => {});
  useLayoutEffect(() => {
    receive.current = event => {
      if (event.type === 'terminal.download') browserDownload(event.url, event.name);
      else if (event.type === 'terminal.created') {
        const request = launches.current.get(event.requestId);
        launches.current.delete(event.requestId);
        if (request?.routeKey === routeKey && request.navigation === navigationIntent.current &&
            request.interaction === interaction.current) finishLaunch(event.id);
      } else if (event.type === 'terminal.registry') {
        const incoming = event.entries.map((entry: TerminalEntry) => ({
          ...entry, group:entry.cli ? groupId(entry.cli) : undefined,
        }));
        setTabs(incoming);
        setWorker(event.worker);
      }
    };
  });

  useLayoutEffect(() => {
    if (!port) return;
    const listener = ({data}: MessageEvent<TerminalEvent>) => receive.current(data);
    port.addEventListener('message',listener);
    post({type:'terminal.list'});
    return () => port.removeEventListener('message',listener);
  }, [port]);

  useLayoutEffect(() => () => {
    pipRequest.current++;
    pip.current?.close();
  }, []);

  const reopenInline = useRef<(id: number) => void>(() => {});
  useLayoutEffect(() => {
    reopenInline.current = id => {
      const current = tabs.find(item => item.id === id);
      if (current) chooseTab(current);
    };
  });

  async function showPictureInPicture(tab: TerminalTab) {
    if (pip.current?.id === tab.id) return;
    closePictureInPicture();
    const request = pipRequest.current;
    try {
      const result = await openTerminalPictureInPicture(tab.id,connectTerminalWindow,returnedToTab => {
        if (request !== pipRequest.current) return;
        pip.current = null;
        setPipId(undefined);
        if (returnedToTab) reopenInline.current(tab.id);
      });
      if (request !== pipRequest.current) { result.close(); return; }
      pip.current = {id:tab.id,close:result.close};
      setPipId(tab.id);
      hide();
    } catch {
      feedback('Could not open the terminal in Picture-in-Picture.');
    }
  }

  const swipe = useRef<TerminalSwipe | null>(null);
  const swipeActions = useRef({hide,onShowTree});
  useLayoutEffect(() => {swipeActions.current = {hide,onShowTree};});
  useLayoutEffect(() => {
    let displacement = 0;
    let animation: Animation | undefined;
    function clear() {
      displacement = 0;
      animation?.cancel();
      animation = undefined;
      frame.current?.style.removeProperty('--terminal-swipe');
      if (frame.current) delete frame.current.dataset.swipe;
    }
    swipe.current = narrow ? {
      get canSwipe() { return !document.fullscreenElement && !animation; },
      touch(delta) {
        const panel = frame.current;
        if (!panel) return;
        displacement = delta;
        panel.dataset.swipe = delta > 0 ? 'page' : 'tree';
        panel.style.setProperty('--terminal-swipe',-delta+'px');
      },
      release() {
        const direction = displacement;
        const panel = frame.current;
        if (!panel || Math.abs(direction) <= 40) {clear(); return;}
        const finish = () => {
          clear();
          if (direction > 0) swipeActions.current.hide();
          else swipeActions.current.onShowTree();
        };
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) {finish(); return;}
        animation = panel.animate([
          {transform:'translateX('+ -direction +'px)'},
          {transform:'translateX('+ (direction > 0 ? -panel.clientWidth : panel.clientWidth) +'px)'},
        ], {duration:150,easing:'ease-out',fill:'forwards'});
        void animation.finished.then(finish,() => {});
      },
      cancel: clear,
    } : null;
    return clear;
  }, [narrow,drawerOpen,selected]);
  useLayoutEffect(() => {
    const controller = swipe.current;
    const fallback = frame.current?.querySelector<HTMLElement>('.terminal-failed-frame:not([hidden]), #terminal-launch:not([hidden])');
    if (active?.state === 'failed' && drawerOpen && !launchVisible) fallback?.focus({preventScroll:true});
    if (!controller || !fallback) return;
    const bindings = new AbortController();
    bindPanelSwipe(fallback,controller,bindings.signal);
    return () => bindings.abort();
  }, [active?.state,drawerOpen,launchVisible,narrow,selected]);

  const groups = new Map<string, TerminalTab[]>();
  for (const tab of tabs) {
    if (!tab.group) continue;
    const items = groups.get(tab.group) ?? [];
    items.push(tab);
    groups.set(tab.group,items);
  }

  function groupLabel(tab: TerminalTab) {
    return tab.cli ? tab.cli.method + ' · ' + (nodes.find(node => node.id === tab.cli!.node)?.name ?? tab.nodeName ?? 'Unknown node') : 'Shell';
  }

  function pipButton(tab: TerminalTab) {
    return pipSupported && tab.state !== 'failed' && !tab.outputPrompt && <button type="button" className="terminal-pip-button"
      title="Open in Picture-in-Picture" aria-label="Open in Picture-in-Picture" aria-pressed={pipId === tab.id}
      onClick={() => void showPictureInPicture(tab)}>⧉</button>;
  }

  function closeSidebarMenu(restoreFocus: boolean) {
    if (restoreFocus) sidebarMenu?.row.querySelector<HTMLButtonElement>('.tree-entry-name')?.focus({preventScroll:true});
    setSidebarMenu(undefined);
  }

  const menuTab = tabs.find(tab => tab.id === sidebarMenu?.id);
  const canFullscreen = !!menuTab && document.fullscreenEnabled && !showsLaunchError(menuTab);
  const canPiP = !!menuTab && pipSupported && !showsLaunchError(menuTab) && !menuTab.outputPrompt;
  const menuCanRunAgain = !!menuTab && canRunAgain(menuTab);
  const menuGroup = sidebarMenu?.group;
  const rootMenu = menuGroup === rootGroup;
  const groupItems = rootMenu ? tabs : menuGroup ? groups.get(menuGroup) : undefined;
  const inactive = groupItems?.filter(tab => !live(tab)) ?? [];
  const groupCommand = rootMenu ? undefined : groupItems?.[0]?.cli;
  const groupMenu = sidebarMenu && groupItems && createPortal(
    <TreeMenu id="terminal-group-menu" x={sidebarMenu.x} y={sidebarMenu.y}
      label={rootMenu ? 'Terminals' : groupLabel(groupItems[0])} close={closeSidebarMenu}>
      {groupItems.length > 0 && <button type="button" role="menuitem" tabIndex={-1}
        onClick={() => {
          closeSidebarMenu(true);
          removeTabs(groupItems,'Close all terminals in this group and end their running processes?');
        }}>Close all</button>}
      {inactive.length > 0 && <button type="button" role="menuitem" tabIndex={-1}
        onClick={() => {closeSidebarMenu(true); removeTabs(inactive);}}>Close inactive</button>}
      {rootMenu && <button type="button" role="menuitem" tabIndex={-1}
        onClick={() => {closeSidebarMenu(false); showLaunch();}}>New terminal</button>}
      {groupCommand && nodes.some(node => node.id === groupCommand.node) && <button type="button" role="menuitem" tabIndex={-1}
        onClick={() => {
          closeSidebarMenu(false);
          hide();
          onNewCommand(groupCommand.node,groupCommand.method);
        }}>New command</button>}
    </TreeMenu>,document.body);
  const terminalMenu = sidebarMenu && menuTab && (canFullscreen || canPiP || menuCanRunAgain) && createPortal(
    <TreeMenu id="terminal-tree-menu" x={sidebarMenu.x} y={sidebarMenu.y} label={menuTab.title || menuTab.program}
      close={closeSidebarMenu}>
      <div className="tree-quick-actions">
        {menuCanRunAgain && <button type="button" role="menuitem" tabIndex={-1} aria-label="Run again" title="Run again"
          onClick={() => {closeSidebarMenu(false); runAgain(menuTab);}}>↻</button>}
        {canPiP && <button type="button" role="menuitem" tabIndex={-1} aria-label="Picture-in-Picture" title="Picture-in-Picture"
          onClick={() => {closeSidebarMenu(false); void showPictureInPicture(menuTab);}}>⧉</button>}
        {canFullscreen && <button type="button" role="menuitem" tabIndex={-1} aria-label="Fullscreen" title="Fullscreen"
          onClick={() => {
            flushSync(() => {closeSidebarMenu(false); chooseTab(menuTab);});
            frame.current?.querySelector<HTMLButtonElement>('.terminal-frame:not([hidden]) [data-control="fullscreen"]')?.click();
          }}>⛶</button>}
      </div>
    </TreeMenu>,document.body);

  function row(tab: TerminalTab, inSidebar: boolean) {
    const title = tab.title || tab.program;
    const hasMenu = canRunAgain(tab) || !showsLaunchError(tab) && (document.fullscreenEnabled || pipSupported && !tab.outputPrompt);
    return <li key={tab.id} className="terminal-tree-row tree-entry" data-selected={drawerOpen && !launchVisible && selected === tab.id}
      {...(hasMenu && contextHandlers((row,point) => {
        const bounds = row.getBoundingClientRect();
        setSidebarMenu({id:tab.id,row,x:point?.x ?? bounds.left,y:point?.y ?? bounds.bottom});
      }))}>
      <button id={inSidebar ? 'terminal-tab-' + tab.id : undefined} type="button" className="terminal-tab tree-entry-name" data-terminal={tab.id}
        data-state={tab.state} title={title} aria-current={drawerOpen && !launchVisible && selected === tab.id || undefined}
        aria-haspopup={hasMenu ? 'menu' : undefined}
        onClick={() => chooseTab(tab)}>
        {inSidebar ? <span className="tree-entry-leading"><TerminalStatusIcon state={tab.state} label={tab.detail}/></span>
          : <TerminalStatusIcon state={tab.state} label={tab.detail}/>}
        <span className="terminal-tab-title tree-entry-label">{title}</span>
      </button>
      {!inSidebar && pipButton(tab)}
      <button type="button" className="terminal-tab-close tree-entry-action" data-close-terminal={tab.id}
        aria-label={'Close terminal ' + title} title="Close terminal" onClick={event => remove(tab,event.shiftKey)}>×</button>
    </li>;
  }

  function groupContext(group:string) {
    return contextHandlers((row,point) => {
      const bounds = row.getBoundingClientRect();
      setSidebarMenu({group,row,x:point?.x ?? bounds.left,y:point?.y ?? bounds.bottom});
    });
  }
  const rootOpen = !expanded.has(rootGroup);
  const tree = sidebar && createPortal(<>
    <div className="terminal-tree-toolbar terminal-tree-group-header tree-entry" {...groupContext(rootGroup)}>
      <button type="button" className="tree-entry-name" aria-expanded={rootOpen} aria-haspopup="menu"
        onClick={() => setExpanded(previous => treeBranch(previous,rootGroup))}>
        <span className="tree-entry-leading" aria-hidden="true"><TreeChevron/><TreeNodeIcon type="app"/></span>
        <span className="tree-entry-label">Terminals{tabs.length > 0 && ' (' + tabs.length + ')'}</span>
      </button>
      <button id="new-terminal" className="tree-entry-action" type="button" aria-label="New terminal" title="New terminal" onClick={showLaunch}>+</button>
    </div>
    <ul className="terminal-tree tree-entry-list" aria-label="Terminals" hidden={!rootOpen}>
      {tabs.filter(tab => !tab.group).map(tab => row(tab,true))}
      {[...groups].map(([group,items]) => {
        const open = expanded.has(group);
        const label = groupLabel(items[0]);
        return <li className="terminal-tree-group" key={group}>
          <div className="terminal-tree-group-header tree-entry" {...groupContext(group)}><button type="button" className="cli-group-toggle tree-entry-name" data-cli-group={group} aria-expanded={open} aria-haspopup="menu"
            data-state={groupStatus(items)} title={label} onClick={() => setExpanded(previous => treeBranch(previous, group))}>
            <span className="tree-entry-leading" aria-hidden="true"><TreeChevron/>
              <svg className="node-symbol" viewBox="0 0 24 24"><path d="M3 6h7l2 2h9v12H3z"/></svg>
            </span>
            <span className="tree-entry-label">{label}</span>
          </button>
          <button type="button" className="terminal-tab-close tree-entry-action" data-close-group={group} aria-label={'Close group ' + label} title="Close group"
            onClick={event => removeTabs(items,event.shiftKey ? undefined : 'Close all terminals in ' + label + ' and end their running processes?')}>×</button></div>
          <ul className="tree-entry-list" hidden={!open}>{items.map(tab => row(tab,true))}</ul>
        </li>;
      })}
    </ul>
  </>,sidebar);

  const action = slot?.action;
  const lendAllTo = action && canLendAll(action.feature,nodes.find(node => node.id === user)) ? nodes.find(node => node.id === action.node)?.name ?? action.node : undefined;
  const cliForm = slot && action && createPortal(<div className="terminal-cli-form">
    <LaunchForm action={action} idPrefix={launchVisible ? 'cli-' : ''} startLabel="Run" visible={cliVisible && !drawerOpen}
      user={user} theme={launchTheme} chooseTheme={chooseTheme} canRunAsAdministrator={canChooseSandbox} lendAllTo={lendAllTo} start={launch}/>
    {!!groups.get(groupId(action))?.length && <ul className="terminal-tree" aria-label="Sessions for this method">
      {groups.get(groupId(action))!.map(tab => row(tab,false))}
    </ul>}
  </div>,slot.element,slot.entryKey);

  const sessionShown = !!active && !launchVisible;
  const showFullscreen = sessionShown && document.fullscreenEnabled && !showsLaunchError(active);
  const showRunAgain = sessionShown && canRunAgain(active);
  const actionCount = 1 + Number(sessionShown) + Number(showFullscreen) + Number(showRunAgain) +
    Number(sessionShown && pipSupported && active.state !== 'failed' && !active.outputPrompt);
  const drawerView = drawer && createPortal(<div ref={frame} className="terminal-workspace drawer-terminal" hidden={!drawerOpen}
    onKeyDownCapture={event => {
      if (!drawerOpen || !active || launchVisible || live(active) || exiting.current ||
          event.target instanceof Element && event.target.closest('.terminal-copy-mode')) return;
      const repeat = canRunAgain(active) && isRunAgainShortcut(event.nativeEvent,mac);
      if (!repeat && (document.fullscreenElement || !isUnmodifiedEscape(event.nativeEvent))) return;
      event.preventDefault();
      event.stopPropagation();
      if (repeat) runAgain(active);
      else remove(active,true);
    }}>
    <header className="terminal-drawer-header" style={{
      ...themeStyle(launchVisible ? launchTheme : active?.theme ?? launchTheme),
      '--terminal-actions-width':actionCount*2+'rem',
    } as CSSProperties}>
      <div className="terminal-drawer-leading">
      {narrow && <button type="button" aria-label="Show terminal list" title="Show terminal list" onClick={onShowTree}>‹</button>}
      {sessionShown && <span className="terminal-tab terminal-drawer-status" data-state={active.state}>
        <TerminalStatusIcon key={active.id} state={active.state} label={active.detail}/>
      </span>}
      <span className="terminal-drawer-group">{sessionShown ? groupLabel(active) : 'Shell'}</span></div>
      <strong title={active?.title || active?.program}>{active && !launchVisible ? active.title || active.program : 'New terminal'}</strong>
      <div className="terminal-drawer-actions">
        <button type="button" aria-label="Hide terminal" title="Hide terminal" onClick={() => {
          const intent = interaction.current;
          animateExit(() => { if (intent === interaction.current) hide(); });
        }}>_</button>
        {active && !launchVisible && <>{pipButton(active)}
          {showFullscreen && <button type="button" aria-label="Enter fullscreen" title="Enter fullscreen"
            onClick={() => frame.current?.querySelector<HTMLButtonElement>('.terminal-frame:not([hidden]) [data-control="fullscreen"]')?.click()}>⛶</button>}
          {showRunAgain && <button type="button" aria-label="Run again" title={'Run again · '+runAgainHint}
            aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'} onClick={() => runAgain(active)}>↻</button>}
          <button type="button" aria-label="Close terminal" title="Close terminal" onClick={event => remove(active,event.shiftKey)}>×</button>
        </>}
      </div>
    </header>
    <div className="drawer-terminal-content">
      {tabs.map(tab => {
        const visible = drawerOpen && !launchVisible && selected === tab.id;
        if (showsLaunchError(tab)) return <div key={tab.id} className="terminal-frame terminal-failed-frame"
          style={themeStyle(tab.theme)} inert={!visible} hidden={!visible} tabIndex={-1} id={'terminal-panel-' + tab.id}>
          <pre className="terminal-launch-error" role="alert">{tab.detail}</pre></div>;
        return <TerminalView key={tab.id} id={tab.id} port={port} owner={tab.owner} epoch={tab.epoch}
          position={0} sandbox={tab.sandbox} theme={tab.theme} redirected={tab.redirected} outputPrompt={tab.outputPrompt}
          cancelLaunch={() => removeTabs([tab])} onThemeChange={theme => chooseTheme(theme,tab.id)} connection={tab.state}
          visible={visible} update={update} carousel={swipe}/>;
      })}
      {launchVisible && <div id="terminal-launch" style={themeStyle(launchTheme)} hidden={!drawerOpen}>
        <LaunchForm key={formVersion} preset={preset} startLabel="Run" visible={drawerOpen && launchVisible} theme={launchTheme}
          chooseTheme={chooseTheme} user={user} canRunAsAdministrator={canChooseSandbox} start={launch}/>
      </div>}
    </div>
  </div>,drawer);
  return <>{tree}{terminalMenu}{groupMenu}{cliForm}{drawerView}</>;
}
