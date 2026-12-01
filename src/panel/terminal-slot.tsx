import {createContext, lazy, Suspense, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useLocation} from 'react-router';
import type {DirectoryNode} from './api';
import {activeTerminalPort} from './shared-client';
import type {TerminalEvent} from '../terminal/protocol';
import type {CliAction} from '../terminal/launch-input';

const TerminalTabs = lazy(() => import('../terminal/tabs'));
type Attach = (element: HTMLElement, entryKey: string, action?: CliAction) => () => void;
const AttachTerminal = createContext<Attach | null>(null);

export function TerminalProvider({children, nodes, user, shellVisible, actionVisible, canChooseSandbox, onOnlineChange}: {
  children: ReactNode;
  nodes: DirectoryNode[];
  user: string | null;
  shellVisible: boolean;
  actionVisible: boolean;
  canChooseSandbox: boolean;
  onOnlineChange(online: boolean): void;
}) {
  const [host] = useState(() => Object.assign(document.createElement('div'), {className:'terminal-portal'}));
  const [slot, setSlot] = useState<{action?: CliAction; entryKey: string}>();
  const entryKey = useLocation().key;
  const port = activeTerminalPort();
  useLayoutEffect(() => {
    if (!port) return;
    function onRegistry({data}: MessageEvent<TerminalEvent>) {
      if (data.type === 'terminal.registry') onOnlineChange(data.entries.some(entry => entry.state === 'online'));
    }
    port.addEventListener('message', onRegistry);
    port.postMessage({type:'terminal.list'});
    return () => port.removeEventListener('message', onRegistry);
  }, [port, onOnlineChange]);
  const attach = useCallback<Attach>((element, entryKey, action) => {
    element.append(host);
    setSlot({action, entryKey});
    return () => {
      host.remove();
      setSlot(previous => previous && {...previous, entryKey:''});
    };
  }, [host]);
  return <AttachTerminal.Provider value={attach}>{children}{slot && createPortal(
    <Suspense fallback={<p>Loading terminal…</p>}><TerminalTabs nodes={nodes} user={user} action={slot.action} entryKey={slot.entryKey === entryKey ? entryKey : undefined}
      visible={slot.entryKey === entryKey && (slot.action ? actionVisible : shellVisible)}
      canChooseSandbox={canChooseSandbox} onOnlineChange={onOnlineChange}/></Suspense>, host
  )}</AttachTerminal.Provider>;
}

export function TerminalSlot({node, method, feature,input}: Partial<CliAction>) {
  const outlet = useRef<HTMLDivElement>(null);
  const attach = useContext(AttachTerminal)!;
  const entryKey = useLocation().key;
  useLayoutEffect(() => attach(outlet.current!, entryKey, node && method ? {node, method, feature,input} : undefined),
    [attach, entryKey, node, method, feature,input]);
  return <div className="terminal-outlet" ref={outlet}/>;
}
