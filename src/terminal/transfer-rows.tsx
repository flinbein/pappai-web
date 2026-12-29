import {useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react';
import {elementOf} from './realm';
import type {TerminalRequest} from './protocol';
import type {Transfer} from './transfers';

function formatBytes(bytes: number) {
  const unit = bytes < 1024 ? 0 : Math.min(4, Math.floor(Math.log2(bytes) / 10));
  const value = bytes / 1024 ** unit;
  return (unit && value < 10 ? value.toFixed(1) : Math.floor(value)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit];
}

const recentMs = 5000;

// One action of the person in the terminal starts one transfer without a question.
function useAction(root: RefObject<HTMLElement | null>) {
  const acted = useRef(-Infinity);
  useEffect(() => {
    const bindings = new AbortController();
    const options = {capture: true, signal: bindings.signal};
    const act = (event: Event) => { if (event.isTrusted && !elementOf(event.target)?.closest('.terminal-transfers')) acted.current = performance.now(); };
    for (const type of ['keydown', 'pointerup', 'paste']) root.current?.addEventListener(type, act, options);
    return () => bindings.abort();
  }, [root]);
  return () => {
    const view = root.current?.ownerDocument.defaultView;
    const allowed = performance.now() - acted.current < recentMs && !!view?.navigator.userActivation?.isActive;
    acted.current = -Infinity;
    return allowed;
  };
}

function Row({transfer, automatic, answer}: {transfer: Transfer; automatic: () => boolean;
  answer(action: 'cancel' | 'download' | File[]): void}) {
  const {kind, state, name, size, prompt, multiple, bytes, from} = transfer;
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const upload = kind === 'upload', waiting = state === 'waiting';
  const started = useRef(false);
  useLayoutEffect(() => {
    if (started.current) return;
    started.current = true;
    // An APP could wait for a key press to pass its request off as the person's.
    if (!waiting || from !== undefined || !automatic()) return;
    if (upload) input.current?.click();
    else answer('download');
  });
  const choose = (files: FileList) => {
    const list = Array.from(files);
    if (list.length) answer(multiple ? list : list.slice(0, 1));
  };
  const request = waiting && upload ? prompt : name;
  const label = from === undefined ? request : `${from}: ${waiting && !upload ? 'download ' : ''}${request}`;
  const percent = size ? Math.min(100, Math.floor(bytes / size * 100)) : undefined;
  return <li className="terminal-transfer" data-over={over || undefined}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = upload && waiting ? 'copy' : 'none';
      setOver(upload && waiting);
    }}
    onDragLeave={() => setOver(false)}
    onDrop={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setOver(false);
      if (upload && waiting) choose(event.dataTransfer.files);
    }}>
    <span aria-hidden="true">{upload ? '⇧' : '⇩'}</span>
    <span className="terminal-transfer-name" title={label}><bdi>{label}</bdi>
      {waiting && size !== undefined && ' · ' + formatBytes(size)}</span>
    {!waiting && (percent === undefined ? <span>{formatBytes(bytes)}</span> : <>
      <progress max={100} value={percent} aria-label={(upload ? 'Uploading ' : 'Downloading ') + name}/><span>{percent}%</span></>)}
    {waiting && upload && <>
      <input ref={input} type="file" multiple={multiple} hidden onChange={event => {
        if (event.target.files) choose(event.target.files);
        event.target.value = '';
      }}/>
      <button type="button" onClick={() => input.current?.click()}>{multiple ? 'Choose files' : 'Choose file'}</button></>}
    {waiting && !upload && <button type="button" onClick={() => answer('download')}>Download</button>}
    <button type="button" onClick={() => answer('cancel')}>Cancel</button>
  </li>;
}

// The transfers of a terminal that is on the screen, below its output.
export function TransferRows({id, port, transfers, root, answered}: {id: number; port: MessagePort; transfers?: Transfer[];
  root: RefObject<HTMLElement | null>; answered(): void}) {
  const automatic = useAction(root);
  if (!transfers?.length) return null;
  const post = (message: TerminalRequest) => port.postMessage(message);
  return <ul className="terminal-transfers" aria-label="File transfers">
    {transfers.map(transfer => <Row key={transfer.id} transfer={transfer} automatic={automatic} answer={action => {
      if (Array.isArray(action)) post({type: 'terminal.transferUpload', id, transfer: transfer.id, files: action});
      else post({type: action === 'cancel' ? 'terminal.transferCancel' : 'terminal.transferDownload', id, transfer: transfer.id});
      answered();
    }}/>)}
  </ul>;
}
