import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {browserDownload} from './file-transfers';
import {elementOf} from './realm';
import {themeStyle, type ThemeName} from './themes';
import {TerminalView} from './view';
import {isRunAgainShortcut,isUnmodifiedEscape} from './keys';
import type {TerminalEvent, TerminalRequest} from './protocol';

const update = () => {};

type PictureInPicture = {requestWindow(options: {width: number; height: number}): Promise<Window>};

function pictureInPicture() {
  return (window as Window & {documentPictureInPicture?: PictureInPicture}).documentPictureInPicture;
}

export function canOpenTerminalPictureInPicture() {
  return !matchMedia('(pointer: coarse)').matches && !!pictureInPicture();
}

// The window shows the view of the page, so that whatever a terminal offers works in both.
export async function openTerminalPictureInPicture(id: number, connect: () => MessagePort | undefined, onClose: (returnedToTab: boolean) => void,
  onThemeChange: (theme: ThemeName) => void) {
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
  doc.body.append(screen);
  const root = createRoot(screen);
  let requestedEpoch: number | undefined;
  let owner = false;
  let stopped = false;
  let canRunAgain = false;
  let closed = false;
  const post = (message: TerminalRequest) => connection.postMessage(message);
  let closingFromApp = false;
  function close() {
    closingFromApp = true;
    pip.close();
  }
  function remove() {
    post({type:'terminal.remove',ids:[id]});
    close();
  }
  function cleanup() {
    if (closed) return;
    // Chromium focuses the opener before Back to tab. The opener can still
    // report focus while the PiP terminal has input focus, so check both
    // documents synchronously before cleanup changes focus.
    const returnedToTab = !closingFromApp && document.hasFocus() && !doc.hasFocus();
    closed = true;
    window.removeEventListener('pagehide', close);
    root.unmount();
    connection.postMessage({type:'panel.detach'});
    connection.close();
    onClose(returnedToTab);
  }
  window.addEventListener('pagehide', close, {once:true});
  pip.addEventListener('pagehide', cleanup, {once:true});
  screen.addEventListener('keydown', event => {
    if (!stopped || elementOf(event.target)?.closest('.terminal-copy-mode')) return;
    const repeat = canRunAgain && isRunAgainShortcut(event,navigator.platform.startsWith('Mac'));
    if (!repeat && !isUnmodifiedEscape(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (repeat) post({type:'terminal.runAgain',id});
    else remove();
  },{capture:true});
  connection.onmessage = ({data}: MessageEvent<TerminalEvent | {type:'panel.expired'}>) => {
    if (data.type === 'panel.expired') { close(); return; }
    if (data.type === 'terminal.download') { browserDownload(data.url, data.name); return; }
    if (data.type !== 'terminal.registry') return;
    post({type:'terminal.registryAck',seq:data.seq});
    const entry = data.entries.find(item => item.id === id);
    if (!entry || entry.state === 'failed' || entry.outputPrompt) { close(); return; }
    const live = entry.state === 'online' || entry.state === 'connecting';
    stopped = !live;
    canRunAgain = !!entry.canRunAgain;
    if (live && !entry.owner && (owner || (requestedEpoch !== undefined && entry.epoch > requestedEpoch + 1))) { close(); return; }
    if (requestedEpoch === undefined && live) {
      requestedEpoch = entry.epoch;
      post({type:'terminal.take',id});
    }
    owner = entry.owner;
    for (const [key, value] of Object.entries(themeStyle(entry.theme))) {
      if (key.startsWith('--')) doc.body.style.setProperty(key,String(value));
    }
    doc.title = entry.title || entry.program;
    // The first take makes this window the owner; until then there is nothing to draw.
    if (live && !owner) return;
    flushSync(() => root.render(<TerminalView id={id} port={connection} owner={owner} epoch={entry.epoch} position={0} visible canFullscreen={false}
      sandbox={entry.sandbox} theme={entry.theme} onThemeChange={onThemeChange} connection={entry.state} redirected={entry.redirected}
      transfers={entry.transfers} cancelLaunch={remove} update={update}/>));
  };
  connection.addEventListener('close', close, {once:true});
  connection.start();
  post({type:'terminal.list'});
  return {close};
}
