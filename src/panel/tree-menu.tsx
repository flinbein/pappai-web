import {useEffect, useLayoutEffect, useRef} from 'react';
import type {HTMLAttributes, KeyboardEvent, ReactNode} from 'react';
import './tree-menu.css';

type Point = {x: number; y: number};
const holdDelay = 500;
const holdRadius = 10;
const menuItems = '[role=menuitem]:not(:disabled):not([aria-disabled=true])';

export function useTreeContextMenu() {
  const press = useRef<{id: number; time: number; x: number; y: number; row: HTMLElement} | null>(null);
  const touchUntil = useRef(0);
  const suppressClick = useRef<{until: number; row: HTMLElement} | null>(null);
  return <T extends HTMLElement = HTMLDivElement>(open: (row: T, point?: Point) => void): HTMLAttributes<T> => ({
    onPointerDown(event) {
      if (event.pointerType !== 'touch') return;
      touchUntil.current = performance.now() + holdDelay;
      if (!event.isPrimary) { press.current = null; return; }
      press.current = {id: event.pointerId, time: performance.now(), x: event.clientX, y: event.clientY, row: event.currentTarget};
    },
    onPointerMove(event) {
      const start = press.current;
      if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > holdRadius) {
        press.current = null;
      }
    },
    onPointerCancel(event) {
      if (press.current?.id === event.pointerId) press.current = null;
    },
    onPointerUp(event) {
      if (event.pointerType !== 'touch') return;
      const start = press.current;
      press.current = null;
      touchUntil.current = performance.now() + holdDelay;
      if (start?.id !== event.pointerId || start.row !== event.currentTarget || performance.now() - start.time < holdDelay ||
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > holdRadius) return;
      event.preventDefault();
      suppressClick.current = {until: touchUntil.current, row: event.currentTarget};
      open(event.currentTarget, {x: event.clientX, y: event.clientY});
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
