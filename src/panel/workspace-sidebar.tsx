import {useLayoutEffect, useRef, useState} from 'react';
import type {DirectoryNode} from './api';
import {TreeChevron} from './tree-chevron';
import {TreeNodeIcon} from './tree-node-icon';

const storageKey = 'pappai.workspace.sidebarWidth';
const minimumWidth = 80;
export const compactSidebarWidth = 150;

export function readSidebarWidth() {
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (Number.isSafeInteger(saved) && saved >= minimumWidth) return saved;
  } catch { /* Storage is optional. */ }
}

export function saveSidebarWidth(width?: number) {
  try {
    if (width === undefined) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, String(width));
  } catch { /* The current width still applies. */ }
}

export function WorkspaceSplitter({hasDetailsColumn, resize, save}: {
  hasDetailsColumn:boolean; resize(width:number):void; save(width:number):void;
}) {
  const separator = useRef<HTMLDivElement>(null);
  const drag = useRef<{id:number; x:number; start:number; width?:number} | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const [size, setSize] = useState({current:minimumWidth, max:minimumWidth});

  function measure() {
    const sidebar = separator.current?.parentElement;
    const workspace = sidebar?.parentElement;
    if (!sidebar || !workspace) return;
    const contentRem = Number(getComputedStyle(workspace).getPropertyValue('--workspace-min-content-rem'));
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return {
      current: Math.round(sidebar.getBoundingClientRect().width),
      max: Math.max(minimumWidth, Math.floor(workspace.clientWidth - contentRem * rem)),
    };
  }

  useLayoutEffect(() => {
    const sidebar = separator.current?.parentElement;
    if (!sidebar?.parentElement) return;
    function updateSize() {
      const next = measure();
      if (next) setSize(previous => previous.current === next.current && previous.max === next.max ? previous : next);
    }
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(sidebar);
    observer.observe(sidebar.parentElement);
    return () => observer.disconnect();
  }, [hasDetailsColumn]);

  const clamp = (width:number, max:number) => Math.min(max, Math.max(minimumWidth, width));

  return <div ref={separator} className="workspace-splitter" role="separator" aria-label="Resize sidebar"
    aria-orientation="vertical" aria-controls="workspace-sidebar" aria-valuemin={minimumWidth}
    aria-valuemax={size.max} aria-valuenow={size.current} tabIndex={0} data-dragging={dragging || undefined}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current) return;
      const bounds = measure();
      if (!bounds) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {id:event.pointerId, x:event.clientX, start:bounds.current};
      setDragging(true);
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (!active || active.id !== event.pointerId) return;
      const bounds = measure();
      if (!bounds) return;
      const width = clamp(Math.round(active.start + event.clientX - active.x), bounds.max);
      if (width === (active.width ?? active.start)) return;
      active.width = width;
      resize(width);
    }}
    onLostPointerCapture={event => {
      const active = drag.current;
      if (!active || active.id !== event.pointerId) return;
      drag.current = undefined;
      setDragging(false);
      if (active.width !== undefined) save(active.width);
    }}
    onKeyDown={event => {
      const bounds = measure();
      if (!bounds) return;
      let width: number;
      if (event.key === 'ArrowLeft') width = bounds.current - 10;
      else if (event.key === 'ArrowRight') width = bounds.current + 10;
      else if (event.key === 'Home') width = minimumWidth;
      else if (event.key === 'End') width = bounds.max;
      else return;
      event.preventDefault();
      save(clamp(width, bounds.max));
    }}
  />;
}

export function workspacePath(nodes: DirectoryNode[], selected?: DirectoryNode) {
  const index = new Map(nodes.map(node => [node.id, node]));
  const path: DirectoryNode[] = [];
  for (let node = selected; node && node.type !== 'workspace'; node = index.get(node.parentId ?? '')) {
    if (!index.delete(node.id)) break;
    path.push(node);
  }
  return path.reverse();
}

export function WorkspacePath({root, path, restore, choose}: {
  root?: DirectoryNode; path: DirectoryNode[]; restore():void; choose(node:DirectoryNode):void;
}) {
  return <nav className="workspace-path" aria-label="Selected workspace node path">
    <ol>
      <li><button type="button" aria-label="Restore default sidebar width" title="Restore default sidebar width" onClick={restore}>
        <TreeNodeIcon type="workspace" icon={root?.icon}/>
      </button></li>
      {path.map((node, index) => <li key={node.id}>
        <TreeChevron/>
        <button type="button" aria-current={index === path.length - 1 ? 'page' : undefined}
          title={node.name} onClick={() => choose(node)}>
          <TreeNodeIcon {...node}/>
          <span>{node.name}</span>
        </button>
      </li>)}
    </ol>
  </nav>;
}
