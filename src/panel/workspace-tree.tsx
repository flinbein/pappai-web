import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { call, errorMessage, rpc } from './api';
import type { Catalog, DirectoryNode } from './api';
import { useMounted } from './controls';
import type { Feedback } from './controls';
import { commandRequest, deleteWarnings, NodeTreeMenu, transferLabels, treeActionChecks, TreeActionDialog, TreeHiddenToggle } from './tree-controls';
import type { AllowedTreeAction, LifecycleCommand, NodeDialogAction } from './tree-controls';
import {useTreeContextMenu} from './tree-menu';
import {lifecycleStatus, nodeStatusLabel, TreeNodeIcon} from './tree-node-icon';
import {TreeChevron} from './tree-chevron';
import './tree-entry.css';
import { transferMode, transferRequest } from './tree-actions';
import type { TransferMode, TreeRequest } from './tree-actions';
import {useMembershipTargets} from './tree-membership';
import type { Refresh } from './workspace';
import { canChangeNodeIcon, nodeIconMethod, type OpenNodeIcon } from './node-icon-dialog';

const nodeDragType = 'application/x-pappai-node';
const modes: TransferMode[] = ['move', 'clone', 'member'];
const dropEffects = {move: 'move', clone: 'copy', member: 'link'} as const;
type DropState = 'checking' | 'allowed' | 'denied';
interface DragPreview { id: string; mode: TransferMode; state: DropState; }
interface DragSession {
  source: string;
  hover?: DragPreview;
  requests: Map<string, Promise<AllowedTreeAction | undefined>>;
}
interface MenuPosition { id: string; x: number; y: number; }
const hiddenStorageKey = (user: string | null) => 'pappai.workspace.hidden.' + JSON.stringify(user);
function readHiddenNodes(user: string | null) {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(hiddenStorageKey(user)) ?? 'null');
    if (Array.isArray(stored) && stored.every(id => typeof id === 'string')) return new Set<string>(stored);
  } catch { /* Continue without persisted visibility. */ }
  return new Set<string>();
}
interface TreeProps {
  nodes: DirectoryNode[];
  selected?: string;
  folded: Set<string>;
  locationKey: string;
  permissionRevision: number;
  connection: number | null;
  userId: string | null;
  toggle: (id: string) => void;
  expand: (id: string) => void;
  choose: (id: string) => void;
  refresh: Refresh;
  feedback: Feedback;
  openIconEditor: OpenNodeIcon;
}

export function WorkspaceTree({ nodes, selected, folded, locationKey, permissionRevision, connection, userId,
  toggle, expand, choose, refresh, feedback, openIconEditor }: TreeProps) {
  const { index, children } = useMemo(() => {
    const index = new Map<string, DirectoryNode>();
    const children = new Map<string | null, DirectoryNode[]>();
    for (const node of nodes) {
      index.set(node.id, node);
      const branch = children.get(node.parentId);
      if (branch) branch.push(node);
      else children.set(node.parentId, [node]);
    }
    return {index, children};
  }, [nodes]);
  const targets = useMembershipTargets(nodes);

  const checks = useMemo(treeActionChecks, [nodes, permissionRevision]);
  const contextHandlers = useTreeContextMenu();
  const [hiddenState, setHiddenState] = useState(() => ({user: userId, nodes: readHiddenNodes(userId)}));
  const hidden = useMemo(() => hiddenState.user === userId ? hiddenState.nodes : readHiddenNodes(userId), [hiddenState, userId]);
  const [revealHidden, setRevealHidden] = useState(false);
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  const [iconCapability, setIconCapability] = useState<{menu: MenuPosition; revision: number; version: string; connection: number}>();
  const [dialog, setDialog] = useState<{source: DirectoryNode; action: NodeDialogAction} | null>(null);
  const [preview, setPreview] = useState<DragPreview>();
  const [dragSource, setDragSource] = useState<{id:string;membership?:string}>();
  const draggingAncestors = useMemo(() => {
    const ancestors = new Set<string>();
    let parent = dragSource?.membership ?? index.get(dragSource?.id ?? '')?.parentId;
    while (parent && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = index.get(parent)?.parentId;
    }
    return ancestors;
  }, [dragSource, index]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const operation = useRef(false);
  const drag = useRef<DragSession | null>(null);
  const hoverZone = useRef<{id: string; timer: number} | null>(null);
  const trigger = useRef<HTMLElement>(null);
  const mounted = useMounted();

  function restoreFocus() {
    requestAnimationFrame(() => {
      if (!mounted.current) return;
      const button = trigger.current?.isConnected ? trigger.current
        : document.querySelector<HTMLElement>('#nodes [aria-current=true]') ?? document.querySelector<HTMLElement>('#nodes .tree-node');
      button?.focus({preventScroll: true});
    });
  }
  const closeMenu = useCallback((focus: boolean) => {
    setMenu(null);
    if (focus) restoreFocus();
  }, [mounted]);
  useEffect(() => { closeMenu(false); }, [locationKey, closeMenu]);
  useEffect(() => {
    if (!menu || connection === null) return;
    let active = true;
    // Keep the existing menu interactive while checking this optional method.
    void rpc<Catalog>('help', {node: menu.id, features: nodeIconMethod, description: false}).then(async catalog => {
      const feature = catalog[nodeIconMethod];
      if (!active || feature?.type !== 'method') return;
      const allowed = await canChangeNodeIcon(menu.id);
      if (active && allowed) setIconCapability({menu, revision: permissionRevision, version: feature.version, connection});
    }).catch(() => {});
    return () => {active = false;};
  }, [menu, permissionRevision, connection]);

  const menuNode = menu && index.get(menu.id);
  const source = selected ? index.get(selected) : undefined;
  const menuTransfers = menuNode && source ? modes.filter(mode => transferRequest(mode, source, menuNode, index)) : [];

  function updateHidden(node: DirectoryNode) {
    const next = new Set(hidden);
    if (next.has(node.id)) next.delete(node.id);
    else next.add(node.id);
    setHiddenState({user: userId, nodes: next});
    try { localStorage.setItem(hiddenStorageKey(userId), JSON.stringify([...next])); }
    catch { /* Keep the current visibility in memory. */ }
  }

  function openMenu(node: DirectoryNode, button: HTMLElement, point?: {x: number; y: number}) {
    if (operation.current) return;
    trigger.current = button;
    setMenu({ id: node.id, ...(point ?? {x: button.getBoundingClientRect().left, y: button.getBoundingClientRect().bottom}) });
  }
  function closeDialog() {
    setDialog(null);
    restoreFocus();
  }

  function run(perform: () => Promise<void>, fail: Feedback = feedback) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    feedback('');
    setNotice('');
    void perform().catch(error => { if (mounted.current) fail(errorMessage(error)); }).finally(() => {
      operation.current = false;
      if (mounted.current) setBusy(false);
    });
  }

  async function refreshAfterAction(newId?: string) {
    try { await refresh(newId); }
    catch (error) { feedback('The action completed. Could not refresh the tree. ' + errorMessage(error)); }
  }
  async function transfer(mode: TransferMode, source: DirectoryNode, target: DirectoryNode, request: TreeRequest & {version?: string}) {
    await call(request.node, request.method, request.data, request.version);
    if (!mounted.current) return;
    expand(target.id);
    setNotice(mode === 'move' ? `Moved ${source.name} to ${target.name}.`
      : mode === 'clone' ? `Copied ${source.name} into ${target.name}.` : `Created a stopped membership for ${source.name} in ${target.name}.`);
    await refreshAfterAction();
  }

  const cancelBranchHover = useCallback(() => {
    if (hoverZone.current) window.clearTimeout(hoverZone.current.timer);
    hoverZone.current = null;
  }, []);
  useEffect(() => {
    window.addEventListener('dragend', cancelBranchHover);
    window.addEventListener('drop', cancelBranchHover);
    return () => {
      cancelBranchHover();
      window.removeEventListener('dragend', cancelBranchHover);
      window.removeEventListener('drop', cancelBranchHover);
    };
  }, [cancelBranchHover]);
  function hoverBranch(node: DirectoryNode) {
    if (!drag.current || hoverZone.current?.id === node.id) return;
    cancelBranchHover();
    const timer = window.setTimeout(() => toggle(node.id), 400);
    hoverZone.current = {id: node.id, timer};
  }
  function endDrag() {
    cancelBranchHover();
    drag.current = null;
    setDragSource(undefined);
    setPreview(undefined);
  }
  function startDrag(event: DragEvent, source: DirectoryNode, membership?:string) {
    if (operation.current) { event.preventDefault(); return; }
    closeMenu(false);
    event.dataTransfer.effectAllowed = 'all';
    event.dataTransfer.setData(nodeDragType, source.id);
    event.dataTransfer.setData('text/plain', source.id);
    drag.current = {source: source.id, requests: new Map()};
    setDragSource({id:source.id,membership});
  }
  function hoverTarget(event: DragEvent, target: DirectoryNode) {
    const session = drag.current;
    const source = session && index.get(session.source);
    if (!session || !source || !event.dataTransfer.types.includes(nodeDragType)) return;
    if (event.target instanceof Element && event.target.closest('button.tree-entry-disclosure')) hoverBranch(target);
    else cancelBranchHover();
    const mode = transferMode(event);
    const request = transferRequest(mode, source, target, index);
    // Keep delivering drop when a different modifier makes this row become eligible.
    if (request || modes.some(candidate => candidate !== mode && transferRequest(candidate, source, target, index))) {
      event.preventDefault();
      event.dataTransfer.dropEffect = dropEffects[mode];
    }
    if (session.hover?.id === target.id && session.hover.mode === mode) return;
    const hover: DragPreview = {id: target.id, mode, state: request ? 'checking' : 'denied'};
    session.hover = hover;
    setPreview(hover);
    if (!request) return;
    const key = JSON.stringify(request);
    const allowed = session.requests.get(key) ?? checks(request, true);
    session.requests.set(key, allowed);
    const show = (state: DropState) => {
      if (drag.current !== session || session.hover !== hover) return;
      session.hover = {...hover, state};
      setPreview(session.hover);
    };
    void allowed.then(result => show(result ? 'allowed' : 'denied'), () => show('denied'));
  }
  function leaveTarget(event: DragEvent, target: DirectoryNode) {
    const disclosure = event.target instanceof Element && event.target.closest('.tree-entry-disclosure');
    if (disclosure && (!(event.relatedTarget instanceof Node) || !disclosure.contains(event.relatedTarget))) {
      cancelBranchHover();
    }
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    if (drag.current?.hover?.id !== target.id) return;
    drag.current.hover = undefined;
    setPreview(undefined);
  }
  function drop(event: DragEvent, target: DirectoryNode) {
    const session = drag.current;
    if (!session || event.dataTransfer.getData(nodeDragType) !== session.source) return;
    event.preventDefault();
    const source = index.get(session.source);
    const mode = transferMode(event);
    endDrag();
    if (!source) return;
    const request = transferRequest(mode, source, target, index);
    if (!request) return;
    run(async () => {
      const allowed = await checks(request, true);
      if (!allowed) throw Error('You do not have permission for this destination.');
      await transfer(mode, source, target, allowed);
    });
  }

  function row(node: DirectoryNode, membership?: string): ReactNode {
    if (!revealHidden && hidden.has(node.id)) return null;
    const branch = membership ? undefined : children.get(node.id)?.filter(child => revealHidden || !hidden.has(child.id));
    const targetId = membership ? undefined : targets.get(node.id);
    const target = targetId ? index.get(targetId) : undefined;
    const expanded = !folded.has(node.id);
    const canToggle = !!branch?.length || !!target;
    const icon = <TreeNodeIcon {...node}/>;
    const draggable = !busy;
    const hint = preview?.id === node.id ? preview : undefined;
    const selectedMenu = menu?.id === node.id && (trigger.current?.dataset.alias ?? undefined) === membership;
    const nodeStatus = nodeStatusLabel(node.type, lifecycleStatus(node.type, node.status));
    const statusId = 'tree-status-' + (membership ? membership + '-' : '') + node.id;
    return <li key={node.id}>
      <div className="tree-row tree-entry" draggable={draggable} data-membership-target={membership} data-hidden={hidden.has(node.id) || undefined}
        data-selected={selected === node.id || undefined}
        data-drop-state={hint?.state} onDragStart={event => startDrag(event, node, membership)} onDragEnd={endDrag}
        onDragOver={event => hoverTarget(event, node)} onDragLeave={event => leaveTarget(event, node)} onDrop={event => drop(event, node)}
        {...contextHandlers((row, point) => {
          const button = row.querySelector<HTMLButtonElement>('.tree-node');
          if (button) openMenu(node, button, point);
        })}>
        {canToggle ? <button className="disclosure tree-entry-disclosure" type="button" aria-expanded={expanded}
          aria-label={(expanded ? 'Collapse ' : 'Expand ') + node.name} onClick={() => toggle(node.id)}>
          <TreeChevron/>{icon}
        </button> : <span aria-hidden="true" className="tree-entry-disclosure">{icon}</span>}
        <button className="tree-node tree-entry-name" data-node={node.id} data-alias={membership}
          title={[node.type.toUpperCase(), nodeStatus, node.id].filter(Boolean).join(' · ')}
          aria-current={selected === node.id || undefined} aria-describedby={nodeStatus ? statusId : undefined}
          aria-haspopup="menu" aria-expanded={selectedMenu} aria-controls={selectedMenu ? 'node-tree-menu' : undefined}
          onClick={() => {
            if (membership) {
              let parent = node.parentId;
              while (parent) {
                expand(parent);
                parent = index.get(parent)?.parentId ?? null;
              }
            }
            choose(node.id);
          }}>
          <span className="tree-entry-label">{node.name}</span>
        </button>
        {nodeStatus && <span id={statusId} className="tree-sr">{nodeStatus}</span>}
        {node.type === 'workspace' && <TreeHiddenToggle pressed={revealHidden} label="Show hidden nodes"
          toggle={() => setRevealHidden(value => !value)}/>}
        {hint && <span className="tree-drop-preview">{transferLabels[hint.mode].action}{hint.state === 'denied' ? ' unavailable' : ''}</span>}
      </div>
      {/* Keep the native drag source connected if its ancestor is folded during the drag. */}
      {!!branch?.length && (expanded || draggingAncestors.has(node.id)) &&
        <ul className="tree-entry-list" hidden={!expanded}>{branch.map(child => row(child))}</ul>}
      {target && (revealHidden || !hidden.has(target.id)) && (expanded || draggingAncestors.has(node.id)) &&
        <ul className="tree-entry-list" hidden={!expanded}>{row(target,node.id)}</ul>}
    </li>;
  }
  return <>
    <p className="tree-notice" role="status">{notice || (busy && !dialog ? 'Working…' : '')}</p>
    <ul id="nodes" className="tree-entry-list tree-entry-root" aria-label="Nodes">{children.get(null)?.map(node => row(node))}</ul>
    <p id="tree-empty" hidden={nodes.length > 0}>No nodes available.</p>
    {menu && menuNode && <NodeTreeMenu
      key={menu.id} node={menuNode} source={source} x={menu.x} y={menu.y} hidden={hidden.has(menuNode.id)}
      changeIcon={iconCapability?.menu === menu && iconCapability.revision === permissionRevision && iconCapability.connection === connection ? () => {
        if (trigger.current) openIconEditor(menuNode, iconCapability.version, trigger.current);
        closeMenu(false);
      } : undefined}
      transfers={menuTransfers} close={closeMenu} toggleHidden={() => {
        updateHidden(menuNode);
        closeMenu(true);
      }} openDialog={action => {
        setDialog({source: menuNode, action});
        closeMenu(false);
      }} lifecycle={(command: LifecycleCommand) => {
        closeMenu(true);
        run(async () => {
          const request = commandRequest(menuNode.id, command);
          await call(request.node, request.method, request.data);
          const verbs = {start: 'Started ', stop: 'Stopped ', restart: 'Requested restart for '};
          setNotice(verbs[command] + menuNode.name + '.');
          await refreshAfterAction();
        });
      }} transfer={mode => {
        const request = source && transferRequest(mode, source, menuNode, index);
        if (!source || !request) return;
        closeMenu(true);
        run(() => transfer(mode, source, menuNode, request));
      }} />}
    {dialog && <TreeActionDialog source={index.get(dialog.source.id) ?? dialog.source} action={dialog.action}
      busy={busy} close={closeDialog} run={run} refresh={refreshAfterAction}
      created={async (parent, id) => {
        expand(parent.id);
        await refreshAfterAction(id);
      }}
      deleted={async (source, {warnings}) => {
        setNotice(warnings.length ? deleteWarnings(warnings, source) : 'Deleted ' + source.name + '.');
        await refreshAfterAction();
      }} />}
  </>;
}
