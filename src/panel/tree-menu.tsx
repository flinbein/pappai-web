import {useEffect, useLayoutEffect, useRef} from 'react';
import type {HTMLAttributes, KeyboardEvent, ReactNode} from 'react';
import {trackTreeTouch} from './tree-touch';
import './tree-menu.css';

type Point = {x: number; y: number};
const holdDelay = 500;
const menuItems = '[role=menuitem]:not(:disabled):not([aria-disabled=true])';

export function useTreeContextMenu() {
  const press = useRef<ReturnType<typeof trackTreeTouch> | null>(null);
  const touchUntil = useRef(0);
  const suppressClick = useRef<{until: number; row: HTMLElement} | null>(null);
  useEffect(() => () => press.current?.(), []);
  return <T extends HTMLElement = HTMLDivElement>(open: (row: T, point?: Point) => void): HTMLAttributes<T> => ({
    onTouchStart(event) {
      const start = event.nativeEvent.changedTouches[0];
      if (event.touches.length !== 1 || !start) return;
      touchUntil.current = performance.now() + holdDelay;
      press.current?.();
      const row = event.currentTarget;
      press.current = trackTreeTouch(row,start,holdDelay,touch => {
        press.current = null;
        touchUntil.current = performance.now() + holdDelay;
        if (!touch || !row.isConnected) return;
        suppressClick.current = {until:touchUntil.current,row};
        open(row,{x:touch.clientX,y:touch.clientY});
      });
    },
    onDragStartCapture(event) {
      if (press.current && event.nativeEvent.isTrusted) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onClickCapture(event) {
      const suppressed = suppressClick.current;
      if (event.detail === 0 || !suppressed || suppressed.row !== event.currentTarget) return;
      suppressClick.current = null;
      if (performance.now() > suppressed.until) return;
      event.preventDefault();
      event.stopPropagation();
    },
    onContextMenu(event) {
      event.preventDefault();
      // Touch browsers dispatch a native contextmenu during the press. Wait for pointerup instead.
      if ((event.nativeEvent as PointerEvent).pointerType === 'touch' || press.current ||
          performance.now() < touchUntil.current) return;
      open(event.currentTarget, event.clientX || event.clientY ? {x: event.clientX, y: event.clientY} : undefined);
    },
    onKeyDown(event) {
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
      event.preventDefault();
      open(event.currentTarget);
    },
  });
}

export function TreeMenu({x, y, label, close, id, children}: {
  x: number; y: number; label: string; close: (restoreFocus: boolean) => void; id: string; children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) close(false);
    };
    const resize = () => close(true);
    const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close(false); };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [close]);

  useLayoutEffect(() => {
    const popup = menu.current;
    if (!popup) return;
    const bounds = popup.getBoundingClientRect();
    popup.style.left = Math.max(6, Math.min(x, window.innerWidth - bounds.width - 6)) + 'px';
    popup.style.top = Math.max(6, Math.min(y, window.innerHeight - bounds.height - 6)) + 'px';
    if (!popup.contains(document.activeElement) || document.activeElement === popup) {
      (popup.querySelector<HTMLElement>(menuItems) ?? popup).focus({preventScroll: true});
    }
  });

  function keyboard(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close(true);
      return;
    }
    const entries = Array.from(menu.current?.querySelectorAll<HTMLElement>(menuItems) ?? []);
    if (!entries.length) return;
    const current = entries.indexOf(document.activeElement as HTMLElement);
    const positions: Record<string, number> = {
      ArrowDown: (current + 1) % entries.length, ArrowRight: (current + 1) % entries.length,
      ArrowUp: (current < 0 ? entries.length - 1 : current + entries.length - 1) % entries.length,
      ArrowLeft: (current < 0 ? entries.length - 1 : current + entries.length - 1) % entries.length,
      Home: 0, End: entries.length - 1,
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    entries[positions[event.key]]?.focus();
  }

  return <div id={id} className="tree-menu" ref={menu} role="menu" tabIndex={-1} aria-label={label}
    onKeyDown={keyboard} onContextMenu={event => event.preventDefault()} style={{left: x, top: y}}>{children}</div>;
}
