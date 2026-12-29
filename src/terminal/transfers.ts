// The panel's part of `upload` and `download` (docs/transports.md): the controller announces a transfer on the
// terminal's socket, and any page that shows the terminal answers it. The first answer wins.
import type {TerminalEntry} from './protocol';

export type Transfer = {
  id: string;
  kind: 'upload' | 'download';
  // waiting: for an answer; starting: a page fetches the download; running: bytes flow.
  state: 'waiting' | 'starting' | 'running';
  name?: string;
  size?: number;
  prompt?: string;
  // The node whose program asks, when it is not the one that has the terminal.
  from?: string;
  multiple?: boolean;
  bytes: number;
};
// A computer file that was dropped on a program: `upload --id ID` takes it once.
export type Offer = {id: string; file: File};

type Host = {
  // The text frames of the terminal's socket.
  send(frame: object): void;
  // A socket for the bytes of a chosen file.
  stream(): WebSocket;
  changed(transfers: Transfer[] | undefined): void;
};
const chunkBytes = 256 * 1024, bufferedBytes = 1024 * 1024;
// A page that answered may still fail to start, for example when the browser blocks a second download.
const startingMs = 5000;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Sends a file and closes the socket. An early close tells the controller that the content is incomplete.
export async function sendFile(socket: WebSocket, key: string, file: File, signal: AbortSignal) {
  const stop = () => socket.close();
  signal.addEventListener('abort', stop, {once: true});
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = socket.onclose = () => reject(Error('The connection closed'));
      if (signal.aborted) reject(Error('Cancelled'));
    });
    socket.send(JSON.stringify({stream: {key, channel: 'browser'}}));
    for (let at = 0; at < file.size && !signal.aborted; at += chunkBytes) {
      const data = await file.slice(at, at + chunkBytes).arrayBuffer();
      while (socket.bufferedAmount > bufferedBytes && socket.readyState === 1 && !signal.aborted) await pause(20);
      if (socket.readyState !== 1 || signal.aborted) break;
      socket.send(data);
    }
  } catch { /* The controller compares the number of bytes and reports the failure. */ }
  finally {
    signal.removeEventListener('abort', stop);
    socket.close();
  }
}

// The transfers of one run of a terminal.
export function terminalTransfers(host: Host, takeOffer: (id: string) => File | undefined) {
  type Item = Transfer & {files?: File[]; abort: AbortController; timer?: ReturnType<typeof setTimeout>};
  const items = new Map<string, Item>();
  const changed = () => host.changed(items.size
    ? Array.from(items.values(), ({files: _files, abort: _abort, timer: _timer, ...transfer}) => transfer) : undefined);
  function end(item: Item) {
    clearTimeout(item.timer);
    item.abort.abort();
    items.delete(item.id);
  }
  function choose(item: Item, files: File[]) {
    item.files = files;
    item.state = 'running';
    item.name = files.length === 1 ? files[0].name : files.length + ' files';
    item.size = files.reduce((sum, file) => sum + file.size, 0);
    host.send({transferFiles: {id: item.id, files: files.map(({name, size}) => ({name, size}))}});
  }
  return {
    // A frame of the controller; false when it is about something else.
    frame(info: any): boolean {
      if (info.transfer) {
        const {id, kind, name, size, prompt, multiple, fileId, from} = info.transfer;
        const item: Item = {id, kind, state: 'waiting', bytes: 0, abort: new AbortController(),
          ...(name !== undefined && {name}), ...(size !== undefined && {size}), ...(prompt !== undefined && {prompt}), ...(multiple && {multiple}), ...(from !== undefined && {from})};
        items.set(id, item);
        const offered = kind === 'upload' && typeof fileId === 'string' && from === undefined ? takeOffer(fileId) : undefined;
        if (!offered) { changed(); return true; }
        // The file may be gone since it was dropped; then the person chooses again.
        void offered.slice(0, 1).arrayBuffer().then(() => { if (items.get(id) === item) choose(item, [offered]); }, () => {}).then(changed);
        return true;
      }
      const m = info.transferSend ?? info.transferProgress ?? info.transferEnd;
      if (!m) return false;
      const item = items.get(m.id);
      if (!item) return true;
      if (info.transferEnd) end(item);
      else if (info.transferProgress) {
        clearTimeout(item.timer);
        item.state = 'running';
        item.bytes = m.bytes;
      } else {
        const file = item.files?.[m.index];
        if (file) void sendFile(host.stream(), m.key, file, item.abort.signal);
        return true;
      }
      changed();
      return true;
    },
    cancel(id: string) { if (items.has(id)) host.send({transferCancel: {id}}); },
    upload(id: string, files: File[]) {
      const item = items.get(id);
      if (item?.kind !== 'upload' || item.state !== 'waiting' || !files.length || (files.length > 1 && !item.multiple)) return;
      choose(item, files);
      changed();
    },
    // Whether the asking page is the one that fetches the download.
    download(id: string): {url: string; name: string} | undefined {
      const item = items.get(id);
      if (item?.kind !== 'download' || item.state !== 'waiting') return;
      item.state = 'starting';
      item.timer = setTimeout(() => {
        if (item.state === 'starting') item.state = 'waiting';
        changed();
      }, startingMs);
      changed();
      return {url: '/api/transfers/' + id, name: item.name ?? 'download'};
    },
    stop() {
      if (!items.size) return;
      for (const item of [...items.values()]) end(item);
      changed();
    },
  };
}

export const waitingTransfers = (entry: Pick<TerminalEntry, 'transfers'>) =>
  entry.transfers?.filter(transfer => transfer.state === 'waiting').length ?? 0;
