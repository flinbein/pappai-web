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
import {useTeamMemberships, visibleMembers} from './tree-membership';
import type { Refresh } from './workspace';

const modes: TransferMode[] = ['move', 'clone', 'member'];
const dropEffects = {move: 'move', clone: 'copy', member: 'link'} as const;
type DropState = 'checking' | 'allowed' | 'denied';
interface DragPreview { id: string; mode: TransferMode; state: DropState; memberGroup: boolean; }
interface DragSession {
  source: string;
  hover?: DragPreview;
  requests: Map<string, Promise<AllowedTreeAction | undefined>>;
}
interface MenuPosition { id: string; memberTeamId?: string; x: number; y: number; }
interface TreeProps {
  nodes: DirectoryNode[];
  selected?: string;
  folded: Set<string>;
  locationKey: string;
  permissionRevision: number;
  membershipRevision: number;
  userId: string | null;
  toggle: (id: string) => void;
  expand: (id: string) => void;
  choose: (id: string) => void;
  refresh: Refresh;
  feedback: Feedback;
}

function openMemberGroups(key: string) {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set<string>();
  }
}

export function WorkspaceTree({ nodes, selected, folded, locationKey, permissionRevision, membershipRevision, userId,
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
  const memberships = useTeamMemberships(nodes, userId, permissionRevision, membershipRevision);
  const storageKey = 'pappai.workspace.members.' + userId;
  const [open, setOpen] = useState(() => ({key: storageKey, ids: openMemberGroups(storageKey)}));
  const openMembers = open.key === storageKey ? open.ids : openMemberGroups(storageKey);
  function toggleMembers(id: string) {
    const ids = new Set(openMembers);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    setOpen({key: storageKey, ids});
    try { sessionStorage.setItem(storageKey, JSON.stringify([...ids])); }
    catch { /* Keep the in-memory disclosure state if storage is unavailable. */ }
  }

  const checks = useMemo(treeActionChecks, [nodes, permissionRevision]);
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  const [dialog, setDialog] = useState<{source: DirectoryNode; action: NodeDialogAction; memberTeam?: DirectoryNode} | null>(null);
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
  const memberTeam = menu?.memberTeamId ? index.get(menu.memberTeamId) : undefined;
  const menuTransfers = useMemo(() => menuNode && !memberTeam ? modes.filter(mode => nodes.some(target =>
    transferRequest(mode, menuNode, target, index))) : [], [menuNode, memberTeam, nodes, index]);

  function openMenu(node: DirectoryNode, button: HTMLElement, point?: {x: number; y: number}, team?: DirectoryNode) {
    if (operation.current) return;
    trigger.current = button;
    setMenu({ id: node.id, memberTeamId: team?.id, ...(point ?? {x: button.getBoundingClientRect().left, y: button.getBoundingClientRect().bottom}) });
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
    if (mode === 'move') expand(target.id);
    setNotice(mode === 'move' ? `Moved ${source.name} to ${target.name}.`
      : mode === 'clone' ? `Cloned ${source.name} into ${target.name}.` : `Added ${source.name} to ${target.name}.`);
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
  function hoverTarget(event: DragEvent, target: DirectoryNode, memberGroup = false) {
    const session = drag.current;
    const source = session && index.get(session.source);
    if (!session || !source) return;
    const mode = memberGroup ? 'member' : transferMode(event);
    const request = transferRequest(mode, source, target, index);
    // Keep delivering drop when a different modifier makes this row become eligible.
    if (request || (!memberGroup && modes.some(candidate => candidate !== mode && transferRequest(candidate, source, target, index)))) {
      event.preventDefault();
      event.dataTransfer.dropEffect = dropEffects[mode];
    }
    if (session.hover?.id === target.id && session.hover.mode === mode && session.hover.memberGroup === memberGroup) return;
    const hover: DragPreview = {id: target.id, mode, state: request ? 'checking' : 'denied', memberGroup};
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
  function leaveTarget(event: DragEvent, target: DirectoryNode, memberGroup = false) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    if (drag.current?.hover?.id !== target.id || drag.current.hover.memberGroup !== memberGroup) return;
    drag.current.hover = undefined;
    setPreview(undefined);
  }
  function drop(event: DragEvent, target: DirectoryNode, memberGroup = false) {
    const session = drag.current;
    if (!session) return;
    event.preventDefault();
    const source = index.get(session.source);
    const mode = memberGroup ? 'member' : transferMode(event);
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

  function memberGroup(team: DirectoryNode) {
    const members = visibleMembers(memberships.get(team.id), index);
    if (!members.length) return;
    const expanded = openMembers.has(team.id);
    const hint = preview?.id === team.id && preview.memberGroup ? preview : undefined;
    return <section className="tree-members" data-team-id={team.id} data-drop-state={hint?.state}
      aria-label={'Members of ' + team.name}
      onDragOver={event => hoverTarget(event, team, true)} onDragLeave={event => leaveTarget(event, team, true)}
      onDrop={event => drop(event, team, true)}>
      <button className="tree-members-toggle" aria-expanded={expanded} onClick={() => toggleMembers(team.id)}>
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> Members <span className="tree-members-count">{members.length}</span>
      </button>
      {hint && <span className="tree-drop-preview">Add to {team.name}{hint.state === 'denied' ? ' unavailable' : ''}</span>}
      {expanded && <ul>{members.map(member => {
        const menuOpen = menu?.id === member.id && menu.memberTeamId === team.id;
        const status = member.status && statusLabel[member.status];
        return <li key={member.id}>
          <div className="tree-member-row" onContextMenu={event => {
            event.preventDefault();
            const button = event.currentTarget.querySelector<HTMLButtonElement>('.tree-more');
            if (button) openMenu(member, button,
              event.clientX || event.clientY ? {x: event.clientX, y: event.clientY} : undefined, team);
          }}>
            <Link className="tree-member-link" data-member-id={member.id} to={'/nodes/' + encodeURIComponent(member.id)}
              title={status} draggable={false} aria-current={selected === member.id || undefined} onClick={event => {
                if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
                event.preventDefault();
                choose(member.id);
              }}>
              <span aria-hidden="true" className={'node-symbol type-' + member.type} data-state={member.status} />
              {member.name}{status && <span className="tree-sr">, {status}</span>}
            </Link>
            <button type="button" className="tree-more" aria-label={'Actions for ' + member.name + ' in ' + team.name}
              aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? 'node-tree-menu' : undefined}
              onClick={event => menuOpen ? closeMenu(false) : openMenu(member, event.currentTarget, undefined, team)}>⋯</button>
          </div>
        </li>;
      })}</ul>}
    </section>;
  }

  function row(node: DirectoryNode): ReactNode {
    const branch = children.get(node.id);
    const expanded = !folded.has(node.id);
    const draggable = !busy && !['workspace', 'client'].includes(node.type);
    const hint = preview?.id === node.id && !preview.memberGroup ? preview : undefined;
    const selectedMenu = menu?.id === node.id && !menu.memberTeamId;
    const nodeStatus = node.status && statusLabel[node.status];
    return <li key={node.id}>
      <div className={'tree-row' + (branch ? '' : ' leaf')} draggable={draggable}
        data-drop-state={hint?.state} onDragStart={event => startDrag(event, node)} onDragEnd={endDrag}
        onDragOver={event => hoverTarget(event, node)} onDragLeave={event => leaveTarget(event, node)} onDrop={event => drop(event, node)}
        onContextMenu={event => {
          event.preventDefault();
          const button = event.currentTarget.querySelector<HTMLButtonElement>('.tree-more');
          if (button) openMenu(node, button, event.clientX || event.clientY ? {x: event.clientX, y: event.clientY} : undefined);
        }}>
        {branch && <button className="disclosure" aria-expanded={expanded}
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
      {node.type === 'team' && expanded && memberGroup(node)}
    </li>;
  }
  return <>
    <p className="tree-notice" role="status">{notice || (busy && !dialog ? 'Working…' : '')}</p>
    <ul id="nodes" aria-label="Nodes">{children.get(null)?.map(row)}</ul>
    <p id="tree-empty" hidden={nodes.length > 0}>No nodes available.</p>
    {menu && menuNode && (!menu.memberTeamId || memberTeam) && <NodeTreeMenu
      key={menu.id + (menu.memberTeamId ?? '')} node={menuNode} memberTeam={memberTeam} x={menu.x} y={menu.y} checks={checks}
      transfers={menuTransfers} close={closeMenu} openDialog={action => {
        setDialog({source: menuNode, action, memberTeam});
        closeMenu(false);
      }} lifecycle={(request, command) => {
        closeMenu(true);
        run(async () => {
          await call(request.node, request.method, request.data, request.version);
          setNotice((command === 'start' ? 'Started ' : 'Stopped ') + menuNode.name + '.');
          await refreshAfterAction();
        });
      }} />}
    {dialog && <TreeActionDialog source={index.get(dialog.source.id) ?? dialog.source} action={dialog.action} memberTeam={dialog.memberTeam && (index.get(dialog.memberTeam.id) ?? dialog.memberTeam)}
      index={index} checks={checks}
      busy={busy} close={closeDialog} run={run} transfer={transfer} refresh={refreshAfterAction}
      memberRemoved={async (member, team) => {
        setNotice(`Removed ${member.name} from ${team.name}.`);
        await refreshAfterAction();
      }}
      deleted={async (source, {warnings}) => {
        setNotice(warnings.length ? deleteWarnings(warnings, source) : 'Deleted ' + source.name + '.');
        await refreshAfterAction();
      }} />}
  </>;
}
