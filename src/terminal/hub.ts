import {fileTransfers,launchPayload,redirects,terminalKeyboard} from './file-transfers.ts';
import {startFields} from './start-frame.ts';
import headless, {type ITerminalAddon, type Terminal} from '@xterm/headless';
import {SerializeAddon} from '@xterm/addon-serialize';
import type {Size, TerminalEntry, TerminalEvent, TerminalPixels, TerminalRequest, TerminalState} from './protocol';
import type {TerminalStart} from './launch-input';
import type {ConsoleRecord, ConsoleTerminal} from '../panel/console-log';
import {socketUrl, type ConnectionKey} from '../panel/connection-key.ts';
import {terminalTransfers, type Offer} from './transfers.ts';
import {kittyImages} from './kitty.ts';
import {zeroWidthMarks} from './kitty-cells.ts';

type Port = {postMessage(message: TerminalEvent): void};
type Launch = Extract<TerminalRequest, {type: 'terminal.launch'}>;
type ScreenFrame = Extract<TerminalEvent, {epoch: number}>;
type Content = {type: 'terminal.output'; data: Uint8Array} | {type: 'terminal.resize'; cols: number; rows: number};
interface Watch {
  ready: boolean;
  epoch: number;
  partial: boolean;
  scheduling: boolean;
  bytes: number;
  pending: Map<number, number>;
  imageSeq?: number;
}
// One run of the program. A shell gets an ID, so that a new socket can attach to it after the connection was lost.
interface Run {
  keep?: string;
  // The position in what the controller sent: a text frame counts one, binary data its length.
  received: number;
  over: boolean;
  lostAt?: number;
  timer?: ReturnType<typeof setTimeout>;
  reconnect?(): void;
}
interface Session {
  current?: Run;
  pipeKeyboard?:boolean;
  keyboard:boolean;
  entry: Omit<TerminalEntry, 'owner'>;
  owner?: Port;
  socket: WebSocket;
  command: TerminalStart;
  requestSandbox: boolean;
  model: Terminal;
  imageOutput: {seen: boolean};
  kitty?: ReturnType<typeof kittyImages>;
  serializer: SerializeAddon;
  files?: ReturnType<typeof fileTransfers>;
  transfers?: ReturnType<typeof terminalTransfers>;
  offer?: Offer;
  retiredTransfers: Set<ReturnType<typeof fileTransfers>>;
  restoring?: boolean;
  watches: Map<Port, Watch>;
  release?: Uint8Array<ArrayBuffer>;
  startSize?: string;
  typing?: ReturnType<typeof setTimeout>;
  pixels?: TerminalPixels;
  diagnostic: {time:number; initiator:string; status?: TerminalState};
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const validSize = (n?: number): n is number => n !== undefined && Number.isInteger(n) && n >= 1 && n <= 1000;
const validPixels = (n?: number) => n !== undefined && Number.isInteger(n) && n >= 1 && n <= 65535;
const open = (s: Session) => s.socket.readyState === 1;
const live = (s: Session) => s.entry.state === 'connecting' || s.entry.state === 'online';
const programName = (command: Extract<TerminalStart,{argv:string[]}>) => command.argv[0]?.split('/').pop() || 'shell';
// A prompt is taken as ready when the shell has been quiet for this long.
const promptQuietMs = 100;
const shellFailedMs = 3000;
// The controller keeps a terminal without a socket for this long.
const keptMs = 30 * 60_000;
const attemptMs = 15_000;
const maxFrames = 32, maxBytes = 131072;
const maxImageFrames = 8192, maxImageBytes = 32 * 1024 * 1024;

function trackImageOutput(model: Terminal) {
  const image = {seen:false};
  const mark = () => { image.seen = true; return false; };
  // The pinned parser exposes streaming hooks before the full sequence is available.
  const {_parser} = (model as unknown as {_core:{_inputHandler:{_parser:{
    registerOscHandler(id:number, handler:{start:typeof mark; put:typeof mark; end:typeof mark}):void;
    registerDcsHandler(id:{final:string}, handler:{hook:typeof mark; put:typeof mark; unhook:typeof mark}):void;
  }}}})._core._inputHandler;
  _parser.registerOscHandler(1337,{start:mark,put:mark,end:mark});
  _parser.registerDcsHandler({final:'q'},{hook:mark,put:mark,unhook:mark});
  return image;
}

// xterm 6's serializer omits scroll margins, cursor visibility, mouse encoding
// and partial parser state. These fields belong to the pinned headless build.
function screenState(model: Terminal) {
  const core = (model as unknown as {_core: {
    coreService: {isCursorHidden: boolean};
    coreMouseService: {activeEncoding: string};
    _bufferService: {buffer: {scrollTop: number; scrollBottom: number}};
    _inputHandler: {_parser: {currentState: number; initialState: number}; _utf8Decoder: {interim: Uint8Array}};
  }})._core;
  const {_parser, _utf8Decoder} = core._inputHandler;
  const partial = _parser.currentState !== _parser.initialState || Boolean(_utf8Decoder.interim[0]);
  const encoding = core.coreMouseService.activeEncoding;
  const {scrollTop, scrollBottom} = core._bufferService.buffer;
  let region = '';
  if (scrollTop || scrollBottom !== model.rows - 1 || model.modes.originMode) {
    const {cursorX, cursorY} = model.buffer.active;
    const row = cursorY - (model.modes.originMode ? scrollTop : 0) + 1;
    // DECSTBM homes the cursor. CUP takes a row relative to the margin in DECOM.
    region = '\x1b[' + (scrollTop + 1) + ';' + (scrollBottom + 1) + 'r\x1b[' + row + ';' + (cursorX + 1) + 'H';
  }
  const modes = region + (encoding === 'SGR' ? '\x1b[?1006h' : encoding === 'SGR_PIXELS' ? '\x1b[?1016h' : '') +
    (core.coreService.isCursorHidden ? '\x1b[?25l' : '\x1b[?25h');
  return {partial, modes};
}

// /api/ws/terminal?as=ID (docs/transports.md): a terminal in the sandbox of the worker's identity.
function terminalSocket(key: ConnectionKey | undefined, _sandbox: boolean) {
  const url = new URL('/api/ws/terminal', location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (key) url.searchParams.set('as', key.actingAs ?? key.identity);
  if (key?.elevation) url.searchParams.set('elevation', key.elevation);
  return new WebSocket(url);
}

// The bytes of an uploaded file travel on a socket of the same identity.
function streamSocket(key: ConnectionKey | undefined) {
  if (!key) throw Error('Uploads need the workspace connection');
  return new WebSocket(socketUrl(key, location.href));
}

// xterm emits one mouse report per input event. Keep the latest coordinates
// so the application receives a matching button-up before another page types.
function trackMouse(s: Session, data: Uint8Array) {
  if (s.model.modes.mouseTrackingMode === 'none' || s.model.modes.mouseTrackingMode === 'x10' ||
      data[0] !== 27 || data[1] !== 91) return;
  if (data[2] === 77 && data.length === 6) {
    const code = data[3] - 32;
    if (code & 64) return;
    s.release = (code & 3) === 3 ? undefined : Uint8Array.of(27, 91, 77, 32 + (code & 28) + 3, data[4], data[5]);
  } else if (data[2] === 60 && data.length <= 64) {
    const m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(decoder.decode(data));
    if (!m || Number(m[1]) & 64) return;
    const code = Number(m[1]);
    s.release = m[4] === 'm' || (code & 3) === 3 ? undefined :
      encoder.encode('\x1b[<' + (code & ~32) + ';' + m[2] + ';' + m[3] + 'm');
  }
}
function releaseMouse(s: Session) {
  if (s.release && open(s) && s.entry.state === 'online') s.socket.send(s.release);
  s.release = undefined;
}

export class TerminalHub {
  private readonly worker = crypto.randomUUID();
  private sessions = new Map<number, Session>();
  private ports = new Map<Port, {pending: number; dirty: boolean}>();
  private nextId = 1;
  private nextSeq = 1;
  private browserSession?: ConnectionKey;
  private connect: typeof terminalSocket;
  private stream: typeof streamSocket;

  private observe?: {identify(port:Port):string; record(row:ConsoleRecord):void; changed():void;
    // A method call with streams (a CLI command): a socket-shaped call on the identity's connection.
    method?(command:Extract<TerminalStart,{cli:unknown}>, download:(blob:Blob,name:string)=>void):WebSocket};

  constructor(browserSession?: ConnectionKey, connect = terminalSocket,
    observe?: TerminalHub['observe'], stream = streamSocket) {
    this.browserSession = browserSession;
    this.connect = connect;
    this.stream = stream;
    this.observe = observe;
  }
  attach(port: Port) {
    if (this.ports.has(port)) return;
    this.ports.set(port, {pending:0, dirty:false});
    this.registry(port);
  }
  detach(port: Port) {
    if (!this.ports.delete(port)) return;
    for (const s of this.sessions.values()) {
      s.watches.delete(port);
      if (s.owner === port) this.transfer(s, undefined);
    }
  }
  // A page became visible or the network came back: do not wait for the next attempt. An attempt that began while the
  // system blocked the network of the browser may hang for minutes.
  wake() {
    for (const s of this.sessions.values()) if (live(s) && s.current?.lostAt) s.current.reconnect?.();
  }
  dispose() {
    this.ports.clear();
    for (const id of this.sessions.keys()) this.remove(id);
  }
  private registry(port: Port, force = false) {
    const state = this.ports.get(port)!;
    if (state.pending && !force) { state.dirty = true; return; }
    state.dirty = false;
    state.pending = this.nextSeq++;
    const entries = Array.from(this.sessions.values(), s => ({...s.entry, owner:s.owner === port}));
    port.postMessage({type:'terminal.registry', worker:this.worker, entries, seq:state.pending});
  }
  private terminalInfo(s:Session) {
    return 'cli' in s.command ? s.command.cli.method : s.command.argv.join(' ') || 'shell';
  }

  private terminalId(s:Session) {
    return 'terminal-' + s.entry.id + '-' + (s.entry.run ?? 1);
  }

  consoleTerminals():ConsoleTerminal[] {
    return Array.from(this.sessions.values()).filter(live).map(s=>({
      id:this.terminalId(s), initiator:s.diagnostic.initiator,
      owner:s.owner && this.observe?.identify(s.owner),
      node:s.entry.cli?.node,info:this.terminalInfo(s),
      status:s.entry.state==='online' ? 'active' : 'pending',
    }));
  }

  private traceTerminal(s:Session) {
    if (!this.observe || s.diagnostic.status===s.entry.state) return;
    s.diagnostic.status=s.entry.state;
    const {state,detail}=s.entry;
    const status=state==='connecting' ? 'pending' : state==='online' ? 'active' :
      state==='closed' && (detail==='exit code 0'||detail==='removed') ? 'done' : 'error';
    this.observe.record({
      id:this.terminalId(s),type:'terminal',time:s.diagnostic.time,initiator:s.diagnostic.initiator,
      node:s.entry.cli?.node,info:this.terminalInfo(s),status,
      ...(status==='done'||status==='error' ? {end:Date.now()} : {}),
      details:{input:launchPayload(s.command),detail,socketState:s.socket.readyState},
    });
  }

  private changed() {
    for (const port of this.ports.keys()) this.registry(port);
    if (!this.observe) return;
    for (const session of this.sessions.values()) this.traceTerminal(session);
    this.observe.changed();
  }
  private sendFrame(port: Port, watch: Watch, frame: ScreenFrame) {
    const bytes = frame.type === 'terminal.output' ? frame.data.byteLength :
      frame.type === 'terminal.snapshot' ? frame.data.length * 2 : 0;
    watch.bytes += bytes;
    watch.pending.set(frame.seq, bytes);
    port.postMessage(frame);
  }
  private snapshot(s: Session, port: Port, watch: Watch) {
    watch.ready = false;
    if (s.restoring || watch.scheduling || watch.pending.size) return;
    watch.scheduling = true;
    // The write callback is a boundary in the canonical parser's input queue.
    // Output before it is in the snapshot; output after it will be forwarded.
    s.model.write('', () => {
      if (s.watches.get(port) !== watch) return;
      watch.scheduling = false;
      if (s.restoring) return;
      const {modes, partial} = screenState(s.model);
      this.sendFrame(port, watch, {type:'terminal.snapshot', id:s.entry.id, epoch:s.entry.epoch, seq:this.nextSeq++,
        owner:s.owner === port, cols:s.model.cols, rows:s.model.rows, data:s.serializer.serialize() + modes});
      watch.partial = partial;
      watch.epoch = s.entry.epoch;
      watch.ready = true;
    });
  }
  private publish(s: Session, content: Content) {
    const image = content.type === 'terminal.output' && s.imageOutput.seen;
    if (image) s.imageOutput.seen = false;
    if (s.restoring) return;
    for (const [port, watch] of s.watches) {
      if (!watch.ready) continue;
      // A Unicode character or VT sequence can span WebSocket frames. A new
      // viewer starts with the visible grid, then gets the completed result
      // from the canonical parser before switching to incremental updates.
      if (watch.partial) {
        if (!screenState(s.model).partial) this.snapshot(s, port, watch);
        continue;
      }
      // Text snapshots omit images. Let a viewer consume the pending image
      // sequence before falling back to the ordinary backlog limit.
      const imagePending = image || (watch.imageSeq !== undefined && watch.pending.has(watch.imageSeq));
      if (watch.pending.size >= (imagePending ? maxImageFrames : maxFrames) ||
          watch.bytes >= (imagePending ? maxImageBytes : maxBytes)) {
        this.snapshot(s, port, watch);
        continue;
      }
      const seq = this.nextSeq++;
      if (image) watch.imageSeq = seq;
      this.sendFrame(port, watch, {...content, id:s.entry.id, epoch:s.entry.epoch, seq});
    }
  }
  private ack(s: Session, port: Port, seq: number) {
    const watch = s.watches.get(port);
    const bytes = watch?.pending.get(seq);
    if (!watch || bytes === undefined) return;
    watch.pending.delete(seq);
    watch.bytes -= bytes;
    if (!watch.ready) this.snapshot(s, port, watch);
  }
  private transfer(s: Session, next: Port | undefined) {
    releaseMouse(s);
    s.owner = next;
    s.entry.epoch++;
    this.changed();
    for (const [port, watch] of s.watches) this.snapshot(s, port, watch);
  }
  private size(s: Session, port: Port, {cols,rows,pixelWidth,pixelHeight}: Partial<Size>) {
    if (!validSize(cols) || !validSize(rows)) return;
    if ((pixelWidth !== undefined || pixelHeight !== undefined) &&
        (!validPixels(pixelWidth) || !validPixels(pixelHeight))) return;
    const epoch = s.entry.epoch;
    s.model.write('', () => {
      if (s.owner !== port || s.entry.epoch !== epoch || !live(s)) return;
      const state=JSON.stringify({cols:s.model.cols,rows:s.model.rows,...s.pixels});
      const next=JSON.stringify({cols,rows,pixelWidth,pixelHeight});
      if (state===next) return;
      s.pixels={pixelWidth,pixelHeight};
      if (s.model.cols !== cols || s.model.rows !== rows) {
        s.model.resize(cols, rows);
        this.publish(s, {type:'terminal.resize', cols:s.model.cols, rows:s.model.rows});
      }
      if (s.entry.state === 'online' && open(s)) s.socket.send(JSON.stringify({resize:{rows,cols,pixelWidth,pixelHeight}}));
    });
  }
  receive(port: Port, m: TerminalRequest) {
    const client = this.ports.get(port);
    if (!client) return;
    if (m.type === 'terminal.list') { this.registry(port, true); return; }
    if (m.type === 'terminal.registryAck') {
      if (m.seq === client.pending) {
        client.pending = 0;
        if (client.dirty) this.registry(port);
      }
      return;
    }
    if (m.type === 'terminal.launch') { this.launch(port, m); return; }
    if (m.type === 'terminal.remove') {
      for (const id of m.ids) this.remove(id);
      this.changed();
      return;
    }
    const s = this.sessions.get(m.id);
    if (!s) return;
    switch (m.type) {
      case 'terminal.watch': {
        if (s.watches.has(port)) return;
        const watch: Watch = {ready:false, epoch:0, partial:false, scheduling:false, bytes:0, pending:new Map()};
        s.watches.set(port, watch);
        for (const image of s.kitty?.images.values() ?? []) port.postMessage({type:'terminal.image', id:s.entry.id, change:{set:image}});
        this.snapshot(s, port, watch);
        return;
      }
      case 'terminal.unwatch':
        if (s.owner === port) releaseMouse(s);
        s.watches.delete(port);
        return;
      case 'terminal.ack': this.ack(s, port, m.seq); return;
      case 'terminal.theme':
        if (s.entry.theme !== m.theme) { s.entry.theme = m.theme; this.changed(); }
        return;
      case 'terminal.take':
        if (!live(s)) return;
        if (s.owner !== port) this.transfer(s, port);
        this.size(s, port, m);
        return;
      case 'terminal.outputChoice':
        if (s.entry.outputPrompt && open(s) && (m.choice==='replace' || m.choice==='append')) {
          s.entry.outputPrompt=undefined;
          s.socket.send(JSON.stringify({outputChoice:m.choice}));
          this.changed();
        }
        return;
      case 'terminal.stop':
        if (s.entry.redirected && s.entry.state==='online' && open(s)) s.socket.send(JSON.stringify({stop:true}));
        return;
      case 'terminal.transferCancel': s.transfers?.cancel(m.transfer); return;
      case 'terminal.transferUpload': s.transfers?.upload(m.transfer,m.files); return;
      case 'terminal.transferDownload': {
        const download = s.transfers?.download(m.transfer);
        if (download) port.postMessage({type:'terminal.download',...download});
        return;
      }
      case 'terminal.runAgain':
        this.runAgain(s,port,m.force);
        return;
    }
    if (s.owner !== port || s.entry.epoch !== m.epoch || s.watches.get(port)?.epoch !== m.epoch || !live(s)) return;
    if (m.type === 'terminal.size') this.size(s, port, m);
    else if (m.type === 'terminal.input' && s.keyboard && s.entry.state === 'online' && open(s)) {
      if (s.pipeKeyboard && m.data.length === 1 && m.data[0] === 4) {s.socket.send(JSON.stringify({eof:true})); return;}
      trackMouse(s, m.data);
      for (let i = 0; i < m.data.length; i += 16384) s.socket.send(new Uint8Array(m.data.subarray(i, i + 16384)));
    }
  }
  private remove(id: number) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (live(s)) {
      Object.assign(s.entry,{state:'closed',detail:'removed'});
      this.traceTerminal(s);
    }
    this.sessions.delete(id);
    s.files?.abort();
    s.transfers?.stop();
    for (const files of s.retiredTransfers) files.abort();
    s.retiredTransfers.clear();
    s.watches.clear();
    s.owner = undefined;
    clearTimeout(s.typing);
    this.endRun(s);
    s.model.dispose();
  }
  private closeSocket(socket:WebSocket) {
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close();
  }
  // Closing the socket alone would leave the program running in the controller.
  private endRun(s:Session) {
    const run = s.current;
    s.current = undefined;
    clearTimeout(run?.timer);
    if (run?.keep && !run.over) {
      const end = JSON.stringify({end:true});
      if (run.lostAt) {
        try {
          const socket = this.connect(this.browserSession, s.requestSandbox);
          socket.onopen = () => {
            socket.send(JSON.stringify({attach:{id:run.keep, received:run.received}}));
            socket.send(end);
          };
        } catch { /* The controller ends it later. */ }
      } else if (open(s)) s.socket.send(end);
    }
    this.closeSocket(s.socket);
  }

  // force: the person agreed to end the running process. The new one does not wait for its end.
  private runAgain(s:Session, port:Port, force = false) {
    if (s.restoring || live(s) && !force || !s.entry.canRunAgain) return;
    if (live(s)) {
      s.files?.abort();
      Object.assign(s.entry,{state:'closed',detail:'removed'});
      this.traceTerminal(s);
    }
    clearTimeout(s.typing);
    s.transfers?.stop();
    this.endRun(s);
    if (s.files) {
      const previous = s.files;
      s.retiredTransfers.add(previous);
      void previous.settled().finally(() => s.retiredTransfers.delete(previous));
      s.files = undefined;
    }
    s.restoring = true;
    s.startSize = undefined;
    s.release = undefined;
    s.diagnostic={time:Date.now(),initiator:this.observe?.identify(port) ?? 'Shared worker'};
    Object.assign(s.entry,{state:'connecting',detail:'starting',title:'',outputPrompt:undefined,shellFailed:undefined,run:(s.entry.run ?? 1)+1});
    this.transfer(s,port);
    s.model.write('', () => {
      if (this.sessions.get(s.entry.id) !== s) return;
      const history = s.serializer.serialize({excludeModes:true,excludeAltBuffer:true});
      const buffer = s.model.buffer.active;
      const alternate = buffer.type==='alternate'
        ? Array.from({length:s.model.rows},(_,i) => buffer.getLine(i)?.translateToString(true) ?? '').join('\r\n').trimEnd()
        : '';
      const normal = s.model.buffer.normal;
      let end = s.model.rows;
      while (end > 1 && !normal.getLine(normal.baseY+end-1)?.translateToString(true)) end--;
      s.model.reset();
      s.model.write(history + '\x1b[0m\x1b[' + end + ';1H\r\n' +
        (alternate ? alternate + '\r\n' : '') + '--- Run again ---\r\n', () => {
        if (this.sessions.get(s.entry.id) !== s) return;
        // Move the completed run and separator above the viewport. The new
        // program starts on a blank screen and can clear it normally.
        const usedRows=s.model.buffer.active.cursorY;
        s.model.write('\x1b['+s.model.rows+';1H'+'\r\n'.repeat(usedRows)+'\x1b[H',() => {
          if (this.sessions.get(s.entry.id) !== s) return;
          s.restoring = false;
          for (const [viewer, watch] of s.watches) this.snapshot(s,viewer,watch);
          try { this.bindRun(s,this.open(s.command,s.requestSandbox,s)); }
          catch {
            Object.assign(s.entry,{state:'failed',detail:'Could not connect to the terminal'});
            this.report(s,s.entry.detail);
            this.changed();
          }
        });
      });
    });
  }
  private open(command:TerminalStart, sandbox:boolean, s?:Session):WebSocket {
    if ('cli' in command) {
      if (!this.observe?.method) throw Error('Method terminals need the workspace connection');
      return this.observe.method(command, (blob,name) => {
        const url = URL.createObjectURL(blob);
        const port = s?.owner ?? this.ports.keys().next().value;
        port?.postMessage({type:'terminal.download', url, name} as TerminalEvent);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      });
    }
    return this.connect(this.browserSession, sandbox);
  }
  private launch(port: Port, m: Launch) {
    const {command} = m;
    const model = new headless.Terminal({cols:validSize(m.cols) ? m.cols : 80, rows:validSize(m.rows) ? m.rows : 24,
      scrollback:3000, allowProposedApi:true});
    zeroWidthMarks(model);
    const serializer = new SerializeAddon();
    // SerializeAddon uses buffer/parser APIs shared by browser and headless.
    model.loadAddon(serializer as unknown as ITerminalAddon);
    const time=Date.now();
    const id = this.nextId++;
    const initiator=this.observe?.identify(port) ?? 'Shared worker';
    let socket:WebSocket;
    try {
      socket=this.open(command, m.sandbox);
    } catch (error) {
      model.dispose();
      this.observe?.record({id:'terminal-'+id+'-1',type:'terminal',time,end:Date.now(),initiator,status:'error',
        node:'cli' in command ? command.cli.node : undefined,
        info:'cli' in command ? command.cli.method : command.argv.join(' ') || 'shell',
        details:{input:launchPayload(command),error:String(error)}});
      return;
    }
    const cli = 'cli' in command ? {node:command.cli.node, method:command.cli.method} : undefined;
    const program = 'argv' in command ? programName(command) : command.cli.method;
    const redirected=redirects(command),keyboard=terminalKeyboard(command);
    const stdin = command.stdio?.stdin ?? ('cli' in command ? command.cli.stdin : undefined);
    const s: Session = {command,diagnostic:{time,initiator},requestSandbox:m.sandbox,retiredTransfers:new Set(),keyboard,
      pipeKeyboard:keyboard && (redirected || 'cli' in command && command.cli.mode==='pipe'),owner:port,socket,model,imageOutput:trackImageOutput(model),serializer,watches:new Map(),
      entry:{id, cli, program, nodeName:m.nodeName, sandbox:m.sandbox, theme:m.theme, title:'', state:'connecting', detail:'starting', epoch:1,
        redirected,
        // All permissions are lent only after the question in the form.
        canRunAgain:(stdin!=='file' || !!command.upload) && !('cli' in command && command.cli.lease)}};
    if ('argv' in command) s.offer = command.offer;
    this.sessions.set(id, s);
    this.changed();
    port.postMessage({type:'terminal.created', id, requestId:m.requestId});
    model.onData(data => { if (s.keyboard && open(s) && s.entry.state==='online') s.socket.send(encoder.encode(data)); });
    if (s.keyboard && !s.pipeKeyboard) {
      // The browser's ImageAddon renders SIXEL, but the worker owns the DA1 reply.
      model.parser.registerCsiHandler({final:'c'}, params => {
        if (params[0] === 0) model.input('\x1b[?62;4;9;22c', false);
        return true;
      });
    }
    model.onTitleChange(title => {
      const value = title.trim().slice(0, 256);
      if (s.entry.title !== value) { s.entry.title = value; this.changed(); }
    });
    this.bindRun(s,socket);
  }

  private report(s:Session,message:string) {
    if (this.sessions.get(s.entry.id) !== s) return;
    const bytes=encoder.encode('\r\n'+message+'\r\n');
    s.model.write(bytes,()=>this.publish(s,{type:'terminal.output',data:bytes}));
  }

  private bindRun(s:Session,socket:WebSocket) {
    const {command,model}=s;
    const run:Run = s.current = {received:0, over:false, ...('argv' in command && {keep:crypto.randomUUID()})};
    const current = () => s.current === run;
    const files = s.files = fileTransfers(command,message => this.report(s,message),
      url => (s.owner ?? this.ports.keys().next().value)?.postMessage({type:'terminal.download', url}));
    const transfers = s.transfers = terminalTransfers({
      send: frame => { if (current() && open(s)) s.socket.send(JSON.stringify(frame)); },
      stream: () => this.stream(this.browserSession),
      changed: list => {
        if (s.transfers !== transfers || this.sessions.get(s.entry.id) !== s) return;
        s.entry.transfers = list;
        this.changed();
      },
    }, id => {
      const file = s.offer?.id === id ? s.offer.file : undefined;
      if (file) s.offer = undefined;
      return file;
    });
    // The images of the program that ran here before stay for what it left on the screen.
    const kitty = kittyImages(change => {
      for (const port of s.watches.keys()) port.postMessage({type:'terminal.image', id:s.entry.id, change});
    }, text => { if (s.keyboard && !s.pipeKeyboard && current() && s.entry.state === 'online' && open(s)) s.socket.send(encoder.encode(text)); });
    for (const [id, image] of s.kitty?.images ?? []) kitty.images.set(id, image);
    s.kitty = kitty;
    const started = () => {
      socket.onopen = null;
      // The terminal socket starts with {start: {rows, cols, pixelWidth?, pixelHeight?, argv?, cwd?}} and has no separate start acknowledgement; a method
      // socket starts its call with the same frame.
      socket.send(JSON.stringify({start:{rows:model.rows, cols:model.cols, ...s.pixels, ...startFields(command), ...(run.keep && {keep:run.keep})}}));
      Object.assign(s.entry, {state:'online', detail:'working'});
      this.changed();
    };
    const finish = (state: TerminalState, detail: string) => {
      if (!live(s)) return;
      run.over = true;
      // Everything arrived, so the controller need not keep it for another connection.
      if (run.keep && open(s)) s.socket.send(JSON.stringify({end:true}));
      clearTimeout(run.timer);
      clearTimeout(s.typing);
      transfers.stop();
      const shellFailed = state === 'nonzero' && 'argv' in command && !command.argv.length && Date.now() - s.diagnostic.time < shellFailedMs &&
        {...(command.cwd && {cwd:command.cwd}), ...(command.typed && {typed:command.typed})};
      Object.assign(s.entry, {state, detail, outputPrompt:undefined, ...(shellFailed && {shellFailed})});
      s.release = undefined;
      const hide = encoder.encode('\x1b[?25l');
      model.write(hide, () => this.publish(s, {type:'terminal.output', data:hide}));
      if (state==='failed' && s.entry.run) this.report(s,detail);
      this.changed();
    };
    let typed = 'argv' in command ? command.typed : undefined;
    const typeCommand = () => {
      if (!typed || !current() || s.entry.state !== 'online' || !open(s)) return;
      s.socket.send(encoder.encode(typed));
      typed = undefined;
    };
    const receive = ({data}: MessageEvent<unknown>) => {
      if (data instanceof ArrayBuffer) {
        run.received += data.byteLength;
        if (typed) {
          clearTimeout(s.typing);
          s.typing = setTimeout(typeCommand, promptQuietMs);
        }
        const bytes = kitty.feed(new Uint8Array(data));
        if (bytes.length) model.write(bytes, () => this.publish(s, {type:'terminal.output', data:bytes}));
        return;
      }
      if (typeof data !== 'string') return;
      const info = JSON.parse(data);
      if (info.attached) { attached(info.attached.from); return; }
      run.received++;
      if (info.exit && typeof info.exit === 'object') {
        const {exitCode, signal} = info.exit;
        finish(exitCode === 0 ? 'closed' : 'nonzero', typeof exitCode === 'number' ? 'exit code ' + exitCode : 'signal ' + signal);
        return;
      }
      if (info.error) { finish('failed', info.error.message ?? info.error.code ?? 'Could not start terminal'); return; }
      if (transfers.frame(info)) return;
      files.receive(info);
      if (typeof info.ioError==='string') this.report(s,info.ioError);
      if (typeof info.confirmOutput==='string' && s.entry.state==='connecting') {
        s.entry.outputPrompt=info.confirmOutput;
        this.changed();
      }
      if (info.startFailed === true && s.entry.state === 'connecting') finish('failed', info.error || 'Could not start terminal');
      else if (info.started === true && s.entry.state === 'connecting') {
        Object.assign(s.entry, {state:'online', detail:'working',
          program:info.program?.split('/').pop() || s.entry.program, sandbox:info.sandboxed ?? s.entry.sandbox});
        const size=JSON.stringify({cols:model.cols,rows:model.rows,...s.pixels});
        if (s.startSize!==size) s.socket.send(size);
        this.changed();
      } else if (typeof info.exitCode === 'number') finish(info.exitCode ? 'nonzero' : 'closed', 'exit code ' + info.exitCode);
    };
    const attached = (from: number) => {
      clearTimeout(run.timer);
      run.lostAt = undefined;
      failures = 0;
      // The controller keeps only the end of a long output. What comes next may begin inside a sequence.
      if (from > run.received) {
        const note = encoder.encode('\x18\x1b[0m\r\n--- Some output was lost while the connection was down ---\r\n');
        model.write(note, () => this.publish(s, {type:'terminal.output', data:note}));
      }
      run.received = from;
      Object.assign(s.entry, {state:'online', detail:'working'});
      s.socket.send(JSON.stringify({resize:{rows:model.rows, cols:model.cols, ...s.pixels}}));
      this.changed();
    };
    let failures = 0;
    const lost = () => {
      if (!current() || !live(s)) return;
      clearTimeout(run.timer);
      run.lostAt ??= Date.now();
      if (!run.keep || Date.now() - run.lostAt > keptMs) { files.abort(); finish('closed', 'disconnected'); return; }
      s.release = undefined;
      if (s.entry.detail !== 'reconnecting') {
        Object.assign(s.entry, {state:'connecting', detail:'reconnecting'});
        this.changed();
      }
      run.timer = setTimeout(reconnect, Math.min(1000 * 2 ** failures++, 30_000));
    };
    const reconnect = () => {
      clearTimeout(run.timer);
      this.closeSocket(s.socket);
      let next: WebSocket;
      try { next = this.connect(this.browserSession, s.requestSandbox); } catch { lost(); return; }
      bind(next);
      next.onopen = () => next.send(JSON.stringify({attach:{id:run.keep, received:run.received}}));
      run.timer = setTimeout(() => { this.closeSocket(next); lost(); }, attemptMs);
    };
    run.reconnect = reconnect;
    const bind = (next: WebSocket) => {
      s.socket = next;
      next.binaryType = 'arraybuffer';
      next.onmessage = receive;
      next.onclose = lost;
    };
    bind(socket);
    socket.onopen = started;
    // A socket that never opened has started nothing to come back to.
    socket.onclose = () => { if (s.entry.state === 'online') lost(); else { if (live(s)) files.abort(); finish('closed', 'disconnected'); } };
  }
}
