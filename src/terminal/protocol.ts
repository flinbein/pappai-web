import type {Terminal} from '@xterm/xterm';
import type {TerminalStart} from './launch-input';
import type {ThemeName} from './themes';
import type {Transfer} from './transfers';
import type {KittyChange} from './kitty';

export type TerminalState = 'connecting' | 'online' | 'closed' | 'nonzero' | 'failed';
export type OutputChoice = 'replace'|'append';
export interface TerminalEntry {
  id: number;
  cli?: {node: string; method: string};
  nodeName?: string;
  sandbox: boolean;
  program: string;
  title: string;
  state: TerminalState;
  detail: string;
  theme: ThemeName;
  owner: boolean;
  epoch: number;
  outputPrompt?:string;
  redirected?:boolean;
  canRunAgain?:boolean;
  // The identity's shell failed right after its start: the panel offers /bin/sh with the same folder and typed command.
  shellFailed?:{cwd?:string; typed?:string};
  // `upload` and `download` commands that wait for an answer or run.
  transfers?:Transfer[];
  run?:number;
}

export interface TerminalPixels {pixelWidth?: number; pixelHeight?: number}
export interface Size extends TerminalPixels {cols: number; rows: number}

export function terminalPixels(term: Terminal, cols: number, rows: number): TerminalPixels {
  const grid = term.element?.querySelector<HTMLElement>('.xterm-screen');
  if (!grid?.offsetWidth || !grid.offsetHeight) return {};
  return {
    pixelWidth: Math.min(65535, Math.round(grid.offsetWidth * cols / term.cols)),
    pixelHeight: Math.min(65535, Math.round(grid.offsetHeight * rows / term.rows)),
  };
}
interface Address {id: number; epoch: number}
type Frame = Address & {seq: number};

export type TerminalRequest =
  | {type: 'terminal.list'}
  | {type: 'terminal.registryAck'; seq: number}
  | ({type: 'terminal.launch'; requestId: string; command: TerminalStart; sandbox: boolean; theme: ThemeName; nodeName?: string} & Partial<Size>)
  | {type: 'terminal.watch' | 'terminal.unwatch'; id: number}
  | ({type: 'terminal.take'; id: number} & Partial<Size>)
  | ({type: 'terminal.input'; data: Uint8Array} & Address)
  | ({type: 'terminal.size'} & Address & Size)
  | {type: 'terminal.ack'; id: number; seq: number}
  | {type: 'terminal.theme'; id: number; theme: ThemeName}
  | {type: 'terminal.outputChoice'; id:number; choice:OutputChoice}
  | {type: 'terminal.stop'; id:number}
  | {type: 'terminal.runAgain'; id:number; force?:boolean}
  | {type: 'terminal.transferCancel' | 'terminal.transferDownload'; id:number; transfer:string}
  | {type: 'terminal.transferUpload'; id:number; transfer:string; files:File[]}
  | {type: 'terminal.remove'; ids: number[]};

export type TerminalEvent =
  | {type:"terminal.download"; url:string; name?:string}
  | {type: 'terminal.registry'; worker: string; entries: TerminalEntry[]; seq: number}
  | {type: 'terminal.created'; id: number; requestId: string}
  // An image for cells with placeholders. It has no place among the frames: the cells are drawn again when it comes.
  | {type: 'terminal.image'; id: number; change: KittyChange}
  | ({type: 'terminal.snapshot'; owner: boolean; data: string} & Frame & Size)
  | ({type: 'terminal.output'; data: Uint8Array} & Frame)
  | ({type: 'terminal.resize'} & Frame & Size);

// The worker answers these queries from its canonical parser even when every
// page is hidden. Let the owner handle browser-only reports such as OSC colors.
export function useWorkerDeviceReplies(term: Pick<Terminal, 'parser'>) {
  for (const final of ['n', 'c']) {
    term.parser.registerCsiHandler({final}, () => true);
    term.parser.registerCsiHandler({prefix: final === 'n' ? '?' : '>', final}, () => true);
  }
  term.parser.registerCsiHandler({intermediates:'$', final:'p'}, () => true);
  term.parser.registerCsiHandler({prefix:'?', intermediates:'$', final:'p'}, () => true);
  term.parser.registerCsiHandler({final:'t'}, params => params[0] === 18);
  term.parser.registerDcsHandler({intermediates:'$', final:'q'}, () => true);
}
