import {browserDownload,fileTransfers,launchPayload,redirects,terminalKeyboard} from './file-transfers';
import {bindSharedScreen, type SharedScreen} from './shared-screen';
import {activeTerminalPort} from '../panel/shared-client';
import {panelConnectionKey, panelRequestWithId} from '../panel/api';
import {methodDeps, openMethod} from './method-deps';
import {startFields} from './start-frame';
import type {TerminalStart} from './launch-input';
import {terminalPixels, type OutputChoice} from './protocol';
import {FitAddon} from '@xterm/addon-fit';
import {ImageAddon} from '@xterm/addon-image';
import {WebLinksAddon} from '@xterm/addon-web-links';
import {Terminal} from '@xterm/xterm';
import {kittyImages} from './kitty';
import {zeroWidthMarks} from './kitty-cells';
import {kittyLayer} from './kitty-layer';
import {terminalSize} from './size';
import {encodeKey, escape, isNewLineKey, isSpecialKey, noModifiers, type Modifiers} from './keys';

export type TerminalEnd = {error: string} | {exitCode: number} | {disconnected: true};
type SessionEvents = {
  started(program?: string): void;
  title(value: string): void;
  closed(result: TerminalEnd): void;
  confirmOutput?(path:string):void;
  output?(bytes: Uint8Array): void;
  modifiers(value: Modifiers): void;
  copy(): void;
  paste(): void;
};

export const defaultFontSize = 16;

export function openTerminal(screen: HTMLElement, fontSize: number, command: TerminalStart | SharedScreen, sandbox: boolean, events: SessionEvents) {
  const term = new Terminal({
    allowProposedApi: true, cursorBlink: true, fontSize, fontFamily: 'monospace', scrollback: 3000,
    theme: {background: '#12191b', foreground: '#e5eeec', selectionBackground: '#387466'},
  });
  zeroWidthMarks(term);
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(screen);
  term.loadAddon(new ImageAddon());
  term.loadAddon(new WebLinksAddon());
  const layer = kittyLayer(term);
  const shared = 'port' in command ? bindSharedScreen(screen,term,fit,command,layer.change) : undefined;
  // Without a shared worker the tab talks to the terminal socket itself (and calls methods on its own connection).
  function openSocket(): WebSocket {
    const key = panelConnectionKey();
    if (launch && 'cli' in launch && key) return openMethod(launch, methodDeps(key, panelRequestWithId,
      (blob, name) => browserDownload(URL.createObjectURL(blob), name))) as unknown as WebSocket;
    const url = new URL('/api/ws/terminal', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (key) url.searchParams.set('as', key.actingAs ?? key.identity);
    if (key?.elevation) url.searchParams.set('elevation', key.elevation);
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    return socket;
  }
  const launch:TerminalStart|undefined = 'port' in command ? undefined :
    command;
  const files=launch && fileTransfers(launch,message=>term.writeln(message),browserDownload);
  const socket = shared ? undefined : openSocket();
  const encoder = new TextEncoder();
  let modifiers = noModifiers;
  let lastSize = '';
  let started = false;
  let finished = false;

  const online = () => shared ? shared.online() : started && !finished && socket?.readyState === WebSocket.OPEN;
  const visible = () => screen.clientWidth > 0 && screen.clientHeight > 0 && !screen.closest('.terminal-frame[hidden]');
  const sizeNow = () => ({rows: term.rows, cols: term.cols, ...terminalPixels(term, term.cols, term.rows)});
  function resize() {
    if (shared) return shared.resize();
    if (!visible()) return;
    const size = terminalSize(term, fit);
    if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
    term.resize(Math.min(1000, size.cols), Math.min(1000, size.rows));
    const message = JSON.stringify({resize: sizeNow()});
    if (socket && online() && message !== lastSize) {
      socket.send(message);
      lastSize = message;
    }
  }
  function send(data: Uint8Array<ArrayBuffer>) {
    if (shared) return shared.send(data);
    if (!socket || launch && !terminalKeyboard(launch)) return;
    if (launch && (redirects(launch) || 'cli' in launch && launch.cli.mode==='pipe') &&
        data.length === 1 && data[0] === 4 && online()) { socket.send(JSON.stringify({eof:true})); return; }
    for (let i = 0; online() && i < data.length; i += 16384) socket.send(data.subarray(i, i + 16384));
  }
  function setModifiers(next: Modifiers) {
    modifiers = next;
    events.modifiers(next);
  }
  function clearModifiers() {
    if (modifiers.ctrl || modifiers.alt || modifiers.shift) setModifiers(noModifiers);
  }
  function key(value: string, special = true, shift = false) {
    const data = encodeKey(value, modifiers, term.modes.applicationCursorKeysMode, special, shift);
    send(encoder.encode(data));
  }
  let pasting = false;
  function paste(text: string) {
    pasting = true;
    try { term.paste(text); } finally { pasting = false; }
  }
  term.onData(data => {
    // A mobile IME can commit a letter without a keydown. Keep terminal replies intact.
    if (!pasting && (modifiers.ctrl || modifiers.alt || modifiers.shift) && data && !data.startsWith(escape)) {
      key(data, false);
      clearModifiers();
    }
    else send(encoder.encode(data));
  });
  term.onBinary(data => send(Uint8Array.from(data, ch => ch.charCodeAt(0))));
  term.onTitleChange(events.title);
  screen.addEventListener('paste', clearModifiers, true);
  term.attachCustomKeyEventHandler(event => {
    if (event.type !== 'keydown') return true;
    if (event.ctrlKey && event.shiftKey && ['KeyC', 'KeyV'].includes(event.code)) {
      event.preventDefault();
      if (event.code === 'KeyC') events.copy();
      else if (online()) { clearModifiers(); events.paste(); }
      return false;
    }
    if (isNewLineKey(event) && !modifiers.ctrl && !modifiers.alt) {
      event.preventDefault();
      send(encoder.encode('\n'));
      clearModifiers();
      return false;
    }
    if ((modifiers.ctrl || modifiers.alt || modifiers.shift) && isSpecialKey(event.key)) {
      event.preventDefault();
      key(event.key, true, event.shiftKey);
      clearModifiers();
      return false;
    }
    // xterm encodes these keys as escape sequences distinct from printable IME input.
    if (/^F\d+$/.test(event.key) || ['Delete', 'Insert'].includes(event.key)) clearModifiers();
    return true;
  });
  const view = (screen.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  let resizeFrame = 0;
  const observer = new view.ResizeObserver(() => {
    if (resizeFrame) return;
    resizeFrame = view.requestAnimationFrame(() => {resizeFrame = 0; resize();});
  });
  observer.observe(screen);
  resize();
  // {start: {rows, cols, argv}} begins the terminal; there is no separate start acknowledgement.
  if (socket && launch) socket.onopen = () => {
    lastSize = JSON.stringify({resize: sizeNow()});
    socket.send(JSON.stringify({start: {...sizeNow(), ...startFields(launch)}}));
    started = true;
    events.started('argv' in launch ? launch.argv[0] : launch.cli.method);
  };
  function finish(result: TerminalEnd) {
    if (finished) return;
    finished = true;
    term.options.disableStdin = true;
    term.options.cursorBlink = false;
    term.write('\x1b[?25l'); // Hide the cursor after the last queued PTY output.
    clearModifiers();
    events.closed(result);
  }
  const kitty = kittyImages(layer.change, text => send(encoder.encode(text)));
  if (socket) socket.onmessage = ({data}: MessageEvent<unknown>) => {
    if (data instanceof ArrayBuffer) {
      const bytes = kitty.feed(new Uint8Array(data));
      events.output?.(bytes);
      term.write(bytes);
    } else if (typeof data === 'string') {
      const info = JSON.parse(data);
      if (info.exit) { finish(typeof info.exit.exitCode === 'number' ? {exitCode: info.exit.exitCode} : {error: 'Killed by ' + info.exit.signal}); return; }
      if (info.error) { finish({error: info.error.message ?? info.error.code ?? 'Could not start terminal'}); return; }
      files?.receive(info);
      if (typeof info.ioError==='string') term.writeln('\r\n'+info.ioError);
      if (typeof info.confirmOutput==='string') events.confirmOutput?.(info.confirmOutput);
      if (info.startFailed === true && !started) {
        finish({error: info.error || 'Could not start terminal'});
      } else if (info.started === true && !started && !finished) {
        started = true;
        resize();
        events.started(info.program);
      } else if (typeof info.exitCode === 'number') {
        finish({exitCode: info.exitCode});
      }
    }
  };
  if (socket) socket.onclose = () => finish({disconnected: true});
  function close() {
    files?.abort();
    socket?.close();
  }
  if (socket) window.addEventListener('pagehide', close);
  return {
    term, resize, key, paste, online, visible,
    confirmOutput(choice:OutputChoice) {
      if (socket?.readyState===WebSocket.OPEN) socket.send(JSON.stringify({outputChoice:choice}));
    },
    stop() {if (socket?.readyState===WebSocket.OPEN) socket.send(JSON.stringify({stop:true}));},
    take: shared?.take, updateRunning: shared?.updateRunning,
    modifier(name: keyof Modifiers) { setModifiers({...modifiers, [name]: !modifiers[name]}); },
    dispose() {
      window.removeEventListener('pagehide', close);
      screen.removeEventListener('paste', clearModifiers, true);
      shared?.dispose();
      if (socket) socket.onopen = socket.onclose = socket.onmessage = null;
      close();
      observer.disconnect();
      view.cancelAnimationFrame(resizeFrame);
      layer.dispose();
      term.dispose();
    },
  };
}

export type TerminalSession = ReturnType<typeof openTerminal>;
