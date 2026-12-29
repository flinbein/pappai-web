// A method call with streams, shaped like the terminal web socket the terminal hub drives (docs/apps.md, "Calls, streams
// and events"). The hub sends {start: {rows, cols, pixelWidth?, pixelHeight?}}; this sends `call` with a stream key on the identity's connection and
// opens one web socket per stream whose first message is {"stream": {key, channel}}. Keyboard bytes go to the terminal
// or stdin stream; output comes back as binary frames; the call's result ends the run with {exit} or {error}.
import { methodStreams, screenBytes, streamKey, type Declared, type Routing } from '../logic/method-streams.ts';
import type { Stdio } from './launch-input.ts';
import type { Size } from './protocol.ts';

export type MethodLaunch = {node: string; method: string; input: unknown; mode: 'terminal' | 'pipe'; declared: Declared;
  stdio?: Stdio; upload?: File; destination?: FileSystemFileHandle; lease?: unknown; version?: string};
export type MethodDeps = {
  // A request on the identity's connection: its ID (for resize) and its result. Aborting the signal cancels the call.
  request(method: string, params: unknown, signal: AbortSignal): {id: Promise<number>; result: Promise<unknown>};
  streamUrl(): string;
  fileUrl(path: string, extra?: Record<string, string>): string;
  headers(): Record<string, string>;
  download(blob: Blob, name: string): void;
  // The requests of `upload` and `download` in the terminal of a call; returns the end of listening. Absent where nobody answers.
  transfers?(call: number, frame: (frame: object) => void): () => void;
  WebSocket?: new (url: string) => WebSocket;
};
type Message = {data: unknown};

const encoder = new TextEncoder();

export class MethodSocket {
  readyState = 0;
  binaryType = 'arraybuffer';
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: Message) => void) | null = null;
  onclose: ((event: {code: number}) => void) | null = null;
  #launch: MethodLaunch;
  #deps: MethodDeps;
  #abort = new AbortController();
  #streams = new Map<string, WebSocket>();
  #pendingStdin: Uint8Array[] = [];
  #output: Uint8Array[] = [];
  #lastCR = false;
  #callId?: Promise<number>;
  #ended = false;
  #stopTransfers?: () => void;
  #routing: Routing;

  constructor(launch: MethodLaunch, deps: MethodDeps) {
    this.#launch = launch;
    this.#deps = deps;
    this.#routing = {stdin: launch.stdio?.stdin ?? 'keyboard', stdout: launch.stdio?.stdout ?? 'screen'};
    queueMicrotask(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.({}); } });
  }

  send(data: string | ArrayBufferLike | ArrayBufferView) {
    if (this.readyState !== 1) return;
    if (typeof data === 'string') {
      let message: any;
      try { message = JSON.parse(data); } catch { return; }
      if (message.start) this.#begin(message.start);
      else if (message.resize && this.#callId) void this.#callId.then(id => this.#deps.request('resize', {id, ...message.resize}, new AbortController().signal).result.catch(() => {}));
      else if ((message.transferFiles || message.transferCancel) && this.#callId) void this.#callId.then(request =>
        this.#deps.request('terminal.transfer.answer', {request, ...message}, new AbortController().signal).result.catch(() => {}));
      else if (message.eof) this.#streams.get('stdin')?.close();
      else if (message.stop) this.close();
      return;
    }
    const bytes = data instanceof Uint8Array ? data : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    const channel = this.#launch.mode === 'terminal' ? 'terminal' : this.#routing.stdin === 'keyboard' ? 'stdin' : undefined;
    if (!channel) return;
    const socket = this.#streams.get(channel);
    if (socket?.readyState === 1 && socket.bufferedAmount >= 0 && (socket as WebSocket & {accepted?: boolean}).accepted) socket.send(bytes.slice());
    else if (channel === 'stdin' || channel === 'terminal') this.#pendingStdin.push(bytes.slice());
  }

  close() {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.#stopTransfers?.();
    this.#abort.abort();
    for (const socket of this.#streams.values()) socket.close();
    this.onclose?.({code: 1000});
  }

  #emit(bytes: Uint8Array) {
    if (!bytes.length || this.readyState !== 1) return;
    this.onmessage?.({data: bytes.slice().buffer});
  }
  #text(text: string) { this.#emit(encoder.encode(text)); }
  #control(frame: object) { if (this.readyState === 1) this.onmessage?.({data: JSON.stringify(frame)}); }

  #begin(size: Size) {
    const {node, method, input, mode, declared, lease, version} = this.#launch;
    let channels: string[];
    try { channels = methodStreams(declared, mode, this.#routing); }
    catch (error) { this.#finish({error: {message: (error as Error).message}}); return; }
    const key = streamKey(), transfers = mode === 'terminal' ? this.#deps.transfers : undefined;
    const {id, result} = this.#deps.request('call', {node, method, input, streamKey: key, streams: channels,
      ...(mode === 'terminal' ? {terminal: size} : {}), ...(transfers ? {transfers: true} : {}), ...(lease ? {lease} : {}), ...(version ? {version} : {})}, this.#abort.signal);
    this.#callId = id;
    if (transfers) void id.then(call => {
      if (!this.#ended && this.readyState === 1) this.#stopTransfers = transfers(call, frame => this.#control(frame));
    });
    for (const channel of channels) this.#connect(key, channel, 0);
    result.then(async value => {
      await this.#saveOutput();
      if (value !== undefined && value !== null && !(typeof value === 'object' && !Array.isArray(value) && !Object.keys(value as object).length))
        this.#text('\r\nResult: ' + JSON.stringify(value) + '\r\n');
      this.#finish({exit: {exitCode: 0, signal: null}});
    }, error => {
      const failure = error as {code?: string; message: string; data?: {version?: string}};
      // A changed contract: say which version the method has now.
      const message = failure.code === 'pappai.version_mismatch' ? `This method changed (now version ${failure.data?.version ?? 'unknown'}). Reload.` : failure.message;
      this.#finish({error: {message, code: failure.code}});
    });
  }

  // The controller pairs a stream socket with the call once the call is registered; a socket that arrives first is
  // closed with 1008 and connects again shortly.
  #connect(key: string, channel: string, attempt: number) {
    if (this.#ended || this.#abort.signal.aborted) return;
    const Socket = this.#deps.WebSocket ?? WebSocket;
    const socket = new Socket(this.#deps.streamUrl()) as WebSocket & {accepted?: boolean};
    socket.binaryType = 'arraybuffer';
    this.#streams.set(channel, socket);
    let acceptTimer: ReturnType<typeof setTimeout> | undefined;
    socket.onopen = () => {
      socket.send(JSON.stringify({stream: {key, channel}}));
      // No acknowledgement exists: a socket still open shortly after its header was paired.
      acceptTimer = setTimeout(() => { socket.accepted = true; this.#opened(channel, socket); }, 150);
    };
    socket.onmessage = ({data}) => {
      socket.accepted = true;
      const bytes = new Uint8Array(data as ArrayBuffer);
      if (channel === 'terminal') this.#emit(bytes);
      else if (channel === 'stdout') {
        if (this.#routing.stdout === 'screen' || this.#launch.mode === 'terminal') {
          const shown = screenBytes(bytes, this.#lastCR);
          this.#lastCR = shown.lastCR;
          this.#emit(shown.bytes);
        } else this.#output.push(bytes.slice());
      }
    };
    socket.onclose = ({code}) => {
      clearTimeout(acceptTimer);
      if (this.#streams.get(channel) !== socket) return;
      if (!socket.accepted && code === 1008 && attempt < 20) setTimeout(() => this.#connect(key, channel, attempt + 1), 100 + attempt * 50);
    };
  }

  #opened(channel: string, socket: WebSocket) {
    if (channel === 'terminal' || (channel === 'stdin' && this.#routing.stdin === 'keyboard')) {
      for (const bytes of this.#pendingStdin.splice(0)) socket.send(bytes.slice());
    }
    if (channel === 'stdin' && this.#routing.stdin !== 'keyboard') void this.#sendInput(socket);
  }

  async #sendInput(socket: WebSocket) {
    try {
      let body: ReadableStream<Uint8Array> | null;
      if (this.#routing.stdin === 'file') body = this.#launch.upload?.stream() ?? null;
      else {
        const path = this.#launch.stdio?.inputPath ?? '';
        const response = await fetch(this.#deps.fileUrl(path), {credentials: 'same-origin', headers: this.#deps.headers(), signal: this.#abort.signal});
        if (!response.ok) throw Error(`Cannot read ${path} (HTTP ${response.status})`);
        body = response.body;
      }
      if (body) {
        const reader = body.getReader();
        for (;;) {
          const {done, value} = await reader.read();
          if (done || socket.readyState !== 1) break;
          for (let i = 0; i < value.length; i += 65536) socket.send(value.slice(i, i + 65536));
          while (socket.bufferedAmount > 1 << 20) await new Promise(r => setTimeout(r, 20));
        }
      }
    } catch (error) {
      if (!this.#abort.signal.aborted) this.#text('\r\n' + (error as Error).message + '\r\n');
    }
    // Closing the stream is the end of input.
    socket.close();
  }

  async #saveOutput() {
    if (this.#launch.mode === 'terminal' || this.#routing.stdout === 'screen') return;
    const blob = new Blob(this.#output as BlobPart[], {type: 'application/octet-stream'});
    try {
      if (this.#routing.stdout === 'server') {
        const path = this.#launch.stdio?.outputPath ?? '';
        const response = await fetch(this.#deps.fileUrl(path, {mode: 'replace'}), {method: 'PUT', credentials: 'same-origin', headers: this.#deps.headers(), body: blob});
        if (!response.ok) throw Error(`Cannot write ${path} (HTTP ${response.status})`);
        this.#text(`\r\nSaved ${blob.size} bytes to ${path}.\r\n`);
      } else if (this.#launch.destination) {
        const writable = await this.#launch.destination.createWritable();
        await writable.write(blob);
        await writable.close();
        this.#text(`\r\nSaved ${blob.size} bytes.\r\n`);
      } else {
        this.#deps.download(blob, this.#launch.method + '.out');
        this.#text(`\r\nDownloaded ${blob.size} bytes.\r\n`);
      }
    } catch (error) { this.#text('\r\n' + (error as Error).message + '\r\n'); }
  }

  #finish(frame: object) {
    if (this.#ended) return;
    this.#ended = true;
    this.#stopTransfers?.();
    this.#control(frame);
    for (const socket of this.#streams.values()) socket.close();
    if (this.readyState === 1) { this.readyState = 3; this.onclose?.({code: 1000}); }
  }
}
