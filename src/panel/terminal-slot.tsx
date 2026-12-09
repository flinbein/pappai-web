import {createContext, lazy, Suspense, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject} from 'react';
import {useLocation} from 'react-router';
import type {DirectoryNode} from './api';
import type {CliAction} from '../terminal/launch-input';
import type {FileTerminalRequest} from '../terminal/file-terminal';

const TerminalTabs = lazy(() => import('../terminal/tabs'));
type Slot = {element: HTMLElement; action: CliAction; entryKey: string};
const AttachTerminal = createContext<((slot?: Slot) => void) | null>(null);

export function TerminalProvider({children, ...props}: {
  children: ReactNode;
  nodes: DirectoryNode[];
  user: string | null;
  sidebar: HTMLElement | null;
  drawer: HTMLElement | null;
  drawerRequested: boolean;
  narrow: boolean;
  cliVisible: boolean;
  terminalRoute: boolean;
  canChooseSandbox: boolean;
  fileRequest?: FileTerminalRequest;
  onFileRequestHandled():void;
  onNavigateToTerminal(): void;
  onNewCommand(node:string,method:string):void;
  onShowTree(): void;
  onHide(): void;
  feedback(message: string): void;
  navigationIntent: RefObject<number>;
}) {
  const [slot, setSlot] = useState<Slot>();
  const {key} = useLocation();
  return <AttachTerminal.Provider value={setSlot}>
    {children}
    <Suspense fallback={null}><TerminalTabs {...props} routeKey={key} slot={slot?.entryKey === key ? slot : undefined}/></Suspense>
  </AttachTerminal.Provider>;
}

export function TerminalSlot({node, method, feature, input}: Partial<CliAction>) {
  const outlet = useRef<HTMLDivElement>(null);
  const attach = useContext(AttachTerminal)!;
  const {key} = useLocation();
  useLayoutEffect(() => {
    if (!node || !method) return;
    attach({element:outlet.current!, entryKey:key, action:{node, method, feature, input}});
    return () => attach(undefined);
  }, [attach, key, node, method, feature, input]);
  return <div className="terminal-outlet" ref={outlet}/>;
}
