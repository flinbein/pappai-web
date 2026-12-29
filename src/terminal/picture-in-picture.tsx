import {openTerminal, defaultFontSize, type TerminalSession} from './session';
import {dragOverTerminal, dropOnTerminal} from './file-terminal';
import {themeStyle, themes} from './themes';
import {isRunAgainShortcut,isUnmodifiedEscape} from './keys';
import type {TerminalEvent, TerminalRequest} from './protocol';

type PictureInPicture = {requestWindow(options: {width: number; height: number}): Promise<Window>};

function pictureInPicture() {
  return (window as Window & {documentPictureInPicture?: PictureInPicture}).documentPictureInPicture;
}

export function canOpenTerminalPictureInPicture() {
  return !matchMedia('(pointer: coarse)').matches && !!pictureInPicture();
}

export async function openTerminalPictureInPicture(id: number, connect: () => MessagePort | undefined, onClose: (returnedToTab: boolean) => void) {
  const pip = await pictureInPicture()!.requestWindow({width: 660, height: 360});
  let port: MessagePort | undefined;
  try {
    port = connect();
    if (!port) throw new Error('The shared terminal connection is unavailable.');
  } catch (error) {
    pip.close();
    throw error;
  }
  const connection = port;
  const doc = pip.document;
  for (const style of document.querySelectorAll('link[rel=stylesheet], style')) {
    const copy = doc.importNode(style, true);
    if (style instanceof HTMLLinkElement) copy.setAttribute('href', style.href);
    doc.head.append(copy);
  }
  doc.body.className = 'terminal-pip';
  const screen = doc.createElement('div');
  screen.className = 'terminal-pip-screen';
  const notice = doc.createElement('span');
  notice.className = 'terminal-screen-notice';
  notice.setAttribute('role','status');
  doc.body.append(screen,notice);
  let terminal: TerminalSession | undefined;
  let epoch: number | undefined;
  let requestedEpoch: number | undefined;
  let owner = false;
  let online = false;
  let stopped = false;
  let canRunAgain = false;
  let closed = false;
  const post = (message: TerminalRequest) => connection.postMessage(message);
  let closingFromApp = false;
  function close() {
    closingFromApp = true;
    pip.close();
  }
  function cleanup() {
    if (closed) return;
    // Chromium focuses the opener before Back to tab. The opener can still
    // report focus while the PiP terminal has input focus, so check both
    // documents synchronously before cleanup changes focus.
    const returnedToTab = !closingFromApp && document.hasFocus() && !doc.hasFocus();
    closed = true;
    window.removeEventListener('pagehide', close);
    terminal?.dispose();
    connection.postMessage({type:'panel.detach'});
    connection.close();
    onClose(returnedToTab);
  }
  window.addEventListener('pagehide', close, {once:true});
  pip.addEventListener('pagehide', cleanup, {once:true});
  pip.addEventListener('resize', () => terminal?.resize());
  screen.addEventListener('keydown', event => {
    if (!stopped) return;
    const repeat = canRunAgain && isRunAgainShortcut(event,navigator.platform.startsWith('Mac'));
    if (!repeat && !isUnmodifiedEscape(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (repeat) post({type:'terminal.runAgain',id});
    else {
      post({type:'terminal.remove',ids:[id]});
      close();
    }
  },{capture:true});
  screen.addEventListener('dragover', event => { notice.textContent = ''; dragOverTerminal(event,online && owner); });
  screen.addEventListener('drop', event => dropOnTerminal(event,online && owner,text => {
    terminal?.paste(text);
    // The panel has the focus after a drag from its tree.
    pip.focus();
    terminal?.term.focus();
  },message => { notice.textContent = message; }));
  connection.onmessage = ({data}: MessageEvent<TerminalEvent | {type:'panel.expired'}>) => {
    if (data.type === 'panel.expired') { close(); return; }
    if (data.type !== 'terminal.registry') return;
    post({type:'terminal.registryAck',seq:data.seq});
    const entry = data.entries.find(item => item.id === id);
    if (!entry || entry.state === 'failed' || entry.outputPrompt) { close(); return; }
    const live = entry.state === 'online' || entry.state === 'connecting';
    online = entry.state === 'online';
    stopped = !live;
    canRunAgain = !!entry.canRunAgain;
    if (live && !entry.owner && (owner || (requestedEpoch !== undefined && entry.epoch > requestedEpoch + 1))) { close(); return; }
    if (requestedEpoch === undefined && live) {
      requestedEpoch = entry.epoch;
      post({type:'terminal.take',id});
    }
    const changed = !terminal || epoch !== entry.epoch || owner !== entry.owner;
    epoch = entry.epoch;
    owner = entry.owner;
    if (changed) {
      terminal?.dispose();
      terminal = openTerminal(screen, defaultFontSize, {id, port:connection, epoch, owner}, entry.sandbox, {
        started() {}, title() {}, closed() {}, modifiers() {},
        copy() {
          const selection = terminal?.term.getSelection();
          if (selection) void pip.navigator.clipboard?.writeText(selection).catch(() => undefined);
        },
        paste() {
          void pip.navigator.clipboard?.readText().then(value => terminal?.paste(value), () => undefined);
        },
      });
      if (owner && live) terminal.term.focus();
    }
    if (!terminal) return;
    terminal.term.options.theme = themes[entry.theme];
    for (const [key, value] of Object.entries(themeStyle(entry.theme))) {
      if (key.startsWith('--')) doc.body.style.setProperty(key,String(value));
    }
    doc.title = entry.title || entry.program;
    terminal.updateRunning?.(live);
  };
  connection.addEventListener('close', close, {once:true});
  connection.start();
  post({type:'terminal.list'});
  return {close};
}
