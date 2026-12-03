import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { Link } from 'react-router';
import { call, errorMessage, statusLabel } from './api';
import type { DirectoryNode } from './api';
import { useMounted } from './controls';
import type { Feedback } from './controls';
import { deleteWarnings, NodeTreeMenu, transferLabels, treeActionChecks, TreeActionDialog } from './tree-controls';
import type { AllowedTreeAction, NodeDialogAction } from './tree-controls';
import { transferMode, transferRequest } from './tree-actions';
import type { TransferMode } from './tree-actions';
import {useMembershipTargets} from './tree-membership';
import type { Refresh } from './workspace';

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
interface TreeProps {
  nodes: DirectoryNode[];
  selected?: string;
  folded: Set<string>;
  locationKey: string;
  permissionRevision: number;
  userId: string | null;
  toggle: (id: string) => void;
  expand: (id: string) => void;
  choose: (id: string) => void;
  refresh: Refresh;
  feedback: Feedback;
}

export function WorkspaceTree({ nodes, selected, folded, locationKey, permissionRevision, userId,
  toggle, expand, choose, refresh, feedback }: TreeProps) {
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
  const targets = useMembershipTargets(nodes, userId, permissionRevision);

  const checks = useMemo(treeActionChecks, [nodes, permissionRevision]);
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  const [dialog, setDialog] = useState<{source: DirectoryNode; action: NodeDialogAction} | null>(null);
  const [preview, setPreview] = useState<DragPreview>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const operation = useRef(false);
  const drag = useRef<DragSession | null>(null);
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

  const menuNode = menu && index.get(menu.id);
  const menuTransfers = useMemo(() => menuNode ? modes.filter(mode => nodes.some(target =>
    transferRequest(mode, menuNode, target, index))) : [], [menuNode, nodes, index]);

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
  async function transfer(mode: TransferMode, source: DirectoryNode, target: DirectoryNode, request: AllowedTreeAction) {
    const result = await call<{id?: string}>(request.node, request.method, request.data, request.version);
    if (!mounted.current) return;
    if (mode !== 'clone') expand(target.id);
    setNotice(mode === 'move' ? `Moved ${source.name} to ${target.name}.`
      : mode === 'clone' ? `Cloned ${source.name} into ${target.name}.` : `Created a stopped membership for ${source.name} in ${target.name}.`);
    await refreshAfterAction(result?.id);
  }

  function endDrag() {
    drag.current = null;
    setPreview(undefined);
  }
  function startDrag(event: DragEvent, source: DirectoryNode) {
    if (operation.current) { event.preventDefault(); return; }
    closeMenu(false);
    event.dataTransfer.effectAllowed = 'all';
    event.dataTransfer.setData('application/x-pappai-node', source.id);
    drag.current = {source: source.id, requests: new Map()};
  }
  function hoverTarget(event: DragEvent, target: DirectoryNode) {
    const session = drag.current;
    const source = session && index.get(session.source);
    if (!session || !source) return;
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
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    if (drag.current?.hover?.id !== target.id) return;
    drag.current.hover = undefined;
    setPreview(undefined);
  }
  function drop(event: DragEvent, target: DirectoryNode) {
    const session = drag.current;
    if (!session) return;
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

  function row(node: DirectoryNode): ReactNode {
    const branch = children.get(node.id);
    const targetId = targets.get(node.id);
    const target = targetId ? index.get(targetId) : undefined;
    const expanded = !folded.has(node.id);
    const draggable = !busy && !['workspace', 'client'].includes(node.type);
    const hint = preview?.id === node.id ? preview : undefined;
    const selectedMenu = menu?.id === node.id;
    const nodeStatus = node.status && statusLabel[node.status];
    return <li key={node.id}>
      <div className={'tree-row' + (branch || target ? '' : ' leaf')} draggable={draggable}
        data-drop-state={hint?.state} onDragStart={event => startDrag(event, node)} onDragEnd={endDrag}
        onDragOver={event => hoverTarget(event, node)} onDragLeave={event => leaveTarget(event, node)} onDrop={event => drop(event, node)}
        onContextMenu={event => {
          event.preventDefault();
          const button = event.currentTarget.querySelector<HTMLButtonElement>('.tree-more');
          if (button) openMenu(node, button, event.clientX || event.clientY ? {x: event.clientX, y: event.clientY} : undefined);
        }}>
        {(branch || target) && <button className="disclosure" aria-expanded={expanded}
          aria-label={(expanded ? 'Collapse ' : 'Expand ') + node.name} onClick={() => toggle(node.id)}>
          {expanded ? '▾' : '▸'}
        </button>}
        <button className="tree-node" data-node={node.id} title={[node.type.toUpperCase(), nodeStatus, node.id].filter(Boolean).join(' · ')}
          aria-current={selected === node.id || undefined} aria-describedby={nodeStatus ? 'tree-status-' + node.id : undefined}
          onClick={() => choose(node.id)}>
          <span aria-hidden="true" className={'node-symbol type-' + node.type} data-state={node.status} />
          {node.name}
        </button>
        {nodeStatus && <span id={'tree-status-' + node.id} className="tree-sr">{nodeStatus}</span>}
        <button type="button" className="tree-more" aria-label={'Actions for ' + node.name}
          aria-haspopup="menu" aria-expanded={selectedMenu} aria-controls={selectedMenu ? 'node-tree-menu' : undefined}
          onClick={event => {
            if (selectedMenu) closeMenu(false);
            else openMenu(node, event.currentTarget);
          }}>⋯</button>
        {hint && <span className="tree-drop-preview">{transferLabels[hint.mode].action}{hint.state === 'denied' ? ' unavailable' : ''}</span>}
      </div>
      {branch && expanded && <ul>{branch.map(row)}</ul>}
      {target && expanded && <ul><li>
        <Link className="tree-target-link" to={'/nodes/' + encodeURIComponent(target.id)}
          draggable={false} aria-label={'Open target ' + target.name} onClick={event => {
            if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
            event.preventDefault();
            let parent = target.parentId;
            while (parent) {
              expand(parent);
              parent = index.get(parent)?.parentId ?? null;
            }
            choose(target.id);
          }}>
          <span aria-hidden="true" className={'node-symbol type-' + target.type} data-state={target.status} />
          {target.name}
        </Link>
      </li></ul>}
    </li>;
  }
  return <>
    <p className="tree-notice" role="status">{notice || (busy && !dialog ? 'Working…' : '')}</p>
    <ul id="nodes" aria-label="Nodes">{children.get(null)?.map(row)}</ul>
    <p id="tree-empty" hidden={nodes.length > 0}>No nodes available.</p>
    {menu && menuNode && <NodeTreeMenu
      key={menu.id} node={menuNode} x={menu.x} y={menu.y} checks={checks}
      transfers={menuTransfers} close={closeMenu} openDialog={action => {
        setDialog({source: menuNode, action});
        closeMenu(false);
      }} lifecycle={(request, command) => {
        closeMenu(true);
        run(async () => {
          await call(request.node, request.method, request.data, request.version);
          setNotice((command === 'start' ? 'Started ' : 'Stopped ') + menuNode.name + '.');
          await refreshAfterAction();
        });
      }} />}
    {dialog && <TreeActionDialog source={index.get(dialog.source.id) ?? dialog.source} action={dialog.action}
      index={index} checks={checks}
      busy={busy} close={closeDialog} run={run} transfer={transfer} refresh={refreshAfterAction}
      deleted={async (source, {warnings}) => {
        setNotice(warnings.length ? deleteWarnings(warnings, source) : 'Deleted ' + source.name + '.');
        await refreshAfterAction();
      }} />}
  </>;
}
