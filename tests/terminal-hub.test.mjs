import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import headless from '@xterm/headless';
import {TerminalHub} from '../src/terminal/hub.ts';
import {useWorkerDeviceReplies} from '../src/terminal/protocol.ts';

const encode = text => new TextEncoder().encode(text);
// Without the random ID that lets a shell outlive its socket.
const startOf = ({start: {keep, ...start}}) => { assert.match(keep, /^[\w-]{16,64}$/); return {start}; };
const decode = data => new TextDecoder().decode(data);
async function until(read) {
  const end = Date.now() + 2000;
  while (Date.now() < end) {
    const result = read();
    if (result) return result;
    await delay(3);
  }
  assert.fail('Timed out waiting for the terminal');
}

class Socket {
  readyState = 0;
  controls = [];
  inputs = [];
  send(data) {
    if (typeof data === 'string') this.controls.push(JSON.parse(data));
    else this.inputs.push(new Uint8Array(data));
  }
  start() {
    this.readyState = 1;
    this.onopen();
    this.onmessage({data:JSON.stringify({started:true, program:'/bin/sh', sandboxed:true})});
  }
  output(bytes) {
    this.onmessage({data:typeof bytes === 'string' ? encode(bytes).buffer : bytes.buffer});
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}
function setup(t) {
  const sockets = [];
  const key = {account:'a1', identity:'u1'};
  const hub = new TerminalHub(key, session => {
    assert.deepEqual(session, key);
    const socket = new Socket();
    sockets.push(socket);
    return socket;
  }, {identify: () => 'Window', record() {}, changed() {},
    // A method terminal: the worker hands the hub a socket-shaped call (tested in method-socket.test.mjs).
    method: command => { const socket = new Socket(); socket.method = command.cli; sockets.push(socket); return socket; }});
  t.after(() => hub.dispose());
  function page(autoAck = true) {
    const messages = [];
    const port = {postMessage(message) {
      messages.push(structuredClone(message));
      if (message.type === 'terminal.registry')
        queueMicrotask(() => send('registryAck', {seq:message.seq}));
      else if (autoAck && 'seq' in message)
        queueMicrotask(() => send('ack', {id:message.id, seq:message.seq}));
    }};
    function send(type, fields = {}) { hub.receive(port, {type:'terminal.' + type, id:1, ...fields}); }
    const frames = type => messages.filter(message => message.type === 'terminal.' + type);
    hub.attach(port);
    return {port, send, frames, messages};
  }
  const owner = page();
  function launch(command = {argv:['/bin/sh', 'secret'], env:{TOKEN:'private'}}) {
    owner.send('launch', {requestId:'launch', command, theme:'Pappai', sandbox:true, cols:90, rows:22});
    return sockets.at(-1);
  }
  return {hub, owner, page, sockets, launch};
}

test('registry identity is shared across pages and changes when a new hub reuses terminal IDs', async t => {
  const first = setup(t), second = setup(t);
  first.launch();
  second.launch();
  const registry = async page => until(() => page.frames('registry').find(message => message.entries.length));
  const [original, otherPage, replacement] = await Promise.all([
    registry(first.owner), registry(first.page()), registry(second.owner),
  ]);
  assert.equal(original.entries[0].id, replacement.entries[0].id);
  assert.ok(original.worker);
  assert.equal(original.worker, otherPage.worker);
  assert.notEqual(original.worker, replacement.worker);
});

test('one PTY per launch, private launch fields, port and epoch fenced handoff and drag release', async t => {
  const {hub, owner, page, sockets, launch} = setup(t);
  const mirror = page();
  const socket = launch();
  socket.start();
  // The terminal socket starts with {start: {rows, cols, argv}} (docs/transports.md).
  assert.deepEqual(startOf(socket.controls[0]), {start:{rows:22, cols:90, argv:['/bin/sh','secret']}});
  owner.send('watch');
  mirror.send('watch');
  const first = await until(() => owner.frames('snapshot')[0]);
  await until(() => mirror.frames('snapshot')[0]);
  assert.equal(mirror.frames('created').length, 0);
  assert.equal(owner.frames('created')[0].requestId, 'launch');
  assert.doesNotMatch(JSON.stringify(mirror.messages), /secret|TOKEN|private/);
  const oldEpoch = first.epoch, epoch = oldEpoch + 1;
  socket.output('\x1b[?1002h\x1b[?1006h\x1b[?25l\x1b]0;Editor\x07\x1b[6n\x1b[c\x1b[1c');
  await until(() => mirror.frames('output')[0]);
  const replies = ['\x1b[1;1R','\x1b[?62;4;9;22c'];
  assert.deepEqual(socket.inputs.map(decode), replies);
  mirror.send('input', {epoch:oldEpoch, data:encode('forbidden')});
  owner.send('input', {epoch:oldEpoch, data:encode('\x1b[<0;4;8M')});
  owner.send('input', {epoch:oldEpoch, data:encode('\x1b[<32;7;9M')});
  mirror.send('take', {cols:60, rows:12});
  owner.send('size', {epoch:oldEpoch, cols:501, rows:401});
  owner.send('input', {epoch:oldEpoch, data:encode('stale')});
  const snapshot = await until(() => mirror.frames('snapshot').find(m => m.epoch === epoch));
  assert.match(snapshot.data, /\x1b\[\?1006h/);
  assert.match(snapshot.data, /\x1b\[\?25l/);
  assert.equal(snapshot.owner, true);
  mirror.send('input', {epoch, data:encode('new')});
  assert.deepEqual(socket.inputs.map(decode), [...replies,'\x1b[<0;4;8M','\x1b[<32;7;9M','\x1b[<0;7;9m','new']);
  await until(() => socket.controls.some(c => c.resize?.cols === 60));
  assert.equal(socket.controls.some(c => c.resize?.cols === 501), false);
  assert.equal(sockets.length, 1);
  assert.equal(mirror.frames('registry').at(-1).entries[0].title, 'Editor');
  hub.detach(mirror.port);
  assert.equal(socket.readyState, 1);
  socket.close();
  await until(() => owner.frames('registry').at(-1).entries[0].detail === 'reconnecting');
  owner.send('take', {cols:80, rows:24});
  assert.equal(sockets.length, 1);
  owner.send('remove', {ids:[1]});
  await until(() => owner.frames('registry').at(-1).entries.length === 0);
});

test('the size in pixels goes with the start and with every resize', async t => {
  const {owner, launch} = setup(t);
  const socket = launch({argv:['/bin/sh']});
  const size = fields => owner.send('size', {epoch:1, ...fields});
  owner.send('watch');
  await until(() => owner.frames('snapshot').length);
  // The page measures its terminal while the socket still connects.
  size({cols:90, rows:22, pixelWidth:810, pixelHeight:396});
  await delay(20);
  socket.start();
  assert.deepEqual(startOf(socket.controls[0]), {start:{rows:22, cols:90, pixelWidth:810, pixelHeight:396, argv:['/bin/sh']}});
  size({cols:60, rows:20, pixelWidth:540, pixelHeight:360});
  await until(() => socket.controls.some(c => c.resize?.cols === 60));
  assert.deepEqual(socket.controls.at(-1), {resize:{rows:20, cols:60, pixelWidth:540, pixelHeight:360}});
  // Another font, the same number of cells.
  size({cols:60, rows:20, pixelWidth:600, pixelHeight:400});
  await until(() => socket.controls.at(-1).resize?.pixelWidth === 600);
});

test('a method terminal starts its call with the size and no argv', async t => {
  const {owner, launch} = setup(t);
  const socket = launch({cli:{node:'app',method:'tool.terminal',mode:'terminal'}});
  assert.deepEqual(socket.method, {node:'app',method:'tool.terminal',mode:'terminal'});
  socket.readyState = 1;
  socket.onopen();
  assert.deepEqual(socket.controls[0], {start:{rows:22, cols:90}});
  await until(() => owner.frames('registry').at(-1)?.entries[0]?.state === 'online');
  socket.onmessage({data:JSON.stringify({error:{message:'pappai.app_stopped'}})});
  await until(() => owner.frames('registry').at(-1)?.entries[0]?.state === 'failed');
});

test('registry preserves CLI grouping, failure details and independent terminal lifetimes', async t => {
  const {launch, owner, page, sockets} = setup(t);
  const mirror = page();
  const cli = {node:'editor', method:'open', input:{args:['confidential'], env:{TOKEN:'private'}}};
  const first = launch({cli}), second = launch();
  first.readyState = 1;
  first.onopen();
  first.onmessage({data:JSON.stringify({error:{message:'Executable unavailable'}})});
  first.close();
  second.start();
  second.output('done');
  second.onmessage({data:JSON.stringify({exit:{exitCode:2, signal:null}})});
  second.close();
  await until(() => mirror.frames('registry').at(-1).entries[1]?.state === 'nonzero');
  const entries = mirror.frames('registry').at(-1).entries;
  assert.deepEqual(entries.map(e => [e.id, e.state, e.detail]), [
    [1,'failed','Executable unavailable'], [2,'nonzero','exit code 2'],
  ]);
  assert.deepEqual(entries[0].cli, {node:'editor', method:'open'});
  assert.doesNotMatch(JSON.stringify(entries), /confidential|private|TOKEN/);
  mirror.send('watch', {id:2});
  await until(() => mirror.frames('snapshot').some(m => m.data.includes('done')));
  mirror.send('theme', {id:2, theme:'Tomorrow'});
  owner.send('remove', {ids:[1]});
  await until(() => mirror.frames('registry').at(-1).entries.length === 1);
  assert.equal(mirror.frames('registry').at(-1).entries[0].theme, 'Tomorrow');
  assert.equal(sockets.length, 2);
});

test('Run again opens a fresh connection in the same tab and preserves previous output', async t => {
  const {launch, owner, page, sockets} = setup(t);
  const observer = page();
  const first = launch({argv:['/bin/sh','private argument'],env:{TOKEN:'private'}});
  first.start();
  owner.send('runAgain');
  assert.equal(sockets.length,1,'an active run cannot be started a second time');
  first.output('previous output\r\n\x1b[?1049halternate screen');
  first.onmessage({data:JSON.stringify({exit:{exitCode:0, signal:null}})});
  first.close();
  const finished = await until(() => observer.frames('registry').at(-1).entries[0]?.state === 'closed' &&
    observer.frames('registry').at(-1).entries[0]);
  assert.equal(finished.canRunAgain,true);
  observer.send('runAgain');
  owner.send('runAgain');
  const second = await until(() => sockets[1]);
  assert.equal(sockets.length,2,'two rapid requests open only one connection');
  second.start();
  assert.deepEqual(startOf(second.controls[0]),{start:{rows:22, cols:90, argv:['/bin/sh','private argument']}});
  second.output('\x1b[2J\x1b[Hnew output');
  observer.send('watch');
  const snapshot = await until(() => observer.frames('snapshot').find(frame=>frame.data.includes('new output')));
  assert.equal(snapshot.id,finished.id);
  assert.ok(snapshot.epoch>finished.epoch);
  assert.match(snapshot.data,/previous output[\s\S]*alternate screen[\s\S]*Run again[\s\S]*new output/);
  assert.doesNotMatch(JSON.stringify(observer.frames('registry')),/private|TOKEN/);
});

test('a frozen viewer catches up from bounded state', async t => {
  const {launch, page} = setup(t);
  const socket = launch();
  socket.start();
  const frozen = page(false);
  frozen.send('watch');
  await until(() => frozen.frames('snapshot').length);
  for (let i = 0; i < 100; i++) socket.output('line ' + i + '\r\n');
  await delay(50);
  assert.ok(frozen.frames('output').length <= 32);
  for (const m of [...frozen.frames('snapshot'), ...frozen.frames('output')]) frozen.send('ack', {seq:m.seq});
  const recovery = await until(() => frozen.frames('snapshot')[1]);
  assert.match(recovery.data, /line 99/);
  socket.output('line 100');
  await until(() => frozen.frames('output').some(m => decode(m.data) === 'line 100'));
});

test('a live viewer receives complete inline images larger than the text backlog', async t => {
  const {owner, page, launch} = setup(t);
  const viewer = page(false);
  const socket = launch();
  socket.start();
  owner.send('watch');
  viewer.send('watch');
  const initial = await until(() => viewer.frames('snapshot')[0]);
  viewer.send('ack', {seq:initial.seq});

  const chunks = [
    '\x1b]1337;File=inline=1;size=2025269:',
    ...Array(329).fill('A'.repeat(8192)),
    '\x07',
    '\r\nnext prompt',
  ];
  for (const chunk of chunks) socket.output(chunk);
  await until(() => viewer.frames('output').length === chunks.length);

  const output = viewer.frames('output').map(frame => decode(frame.data));
  assert.equal(output.length, chunks.length);
  assert.equal(output[0], chunks[0]);
  assert.equal(output.at(-2), '\x07');
  assert.equal(output.at(-1), '\r\nnext prompt');
  assert.equal(viewer.frames('snapshot').length, 1);
});

test('watching between fragments of UTF-8 and VT sequences preserves the completed screen', async t => {
  const {launch, page} = setup(t);
  const socket = launch();
  socket.start();
  const mirror = page();
  for (const [first, last, expected] of [
    [Uint8Array.of(0xf0,0x9f), Uint8Array.of(0x98,0x80), '😀'],
    ['\x1b[', '32mgreen', 'green'],
  ]) {
    const count = mirror.frames('snapshot').length;
    socket.output(first);
    mirror.send('watch');
    await until(() => mirror.frames('snapshot').length > count);
    socket.output(last);
    const snapshot = await until(() => mirror.frames('snapshot')[count + 1]);
    assert.ok(snapshot.data.includes(expected));
    mirror.send('unwatch');
  }
});

test('display parser consumes canonical device queries while typed data is preserved', async () => {
  const model = new headless.Terminal({allowProposedApi:true});
  try {
    useWorkerDeviceReplies(model);
    const replies = [];
    model.onData(data => replies.push(data));
    await new Promise(done => model.write('\x1b[5n\x1b[6n\x1b[?6n\x1b[c\x1b[>c\x1b[?25$p\x1bP$qm\x1b\\', done));
    model.input('A', true);
    assert.deepEqual(replies, ['A']);
  } finally { model.dispose(); }
});

test('alternate buffer with origin-relative scroll margins continues scrolling after a snapshot', async t => {
  const {launch, page} = setup(t);
  const socket = launch();
  socket.start();
  socket.output('\x1b[?1049h\x1b[2;4r\x1b[?6h\x1b[3;1Hbottom');
  const viewer = page();
  viewer.send('watch');
  const snapshot = await until(() => viewer.frames('snapshot')[0]);
  const term = new headless.Terminal({allowProposedApi:true, cols:snapshot.cols, rows:snapshot.rows});
  t.after(() => term.dispose());
  const write = data => new Promise(done => term.write(data, done));
  await write(snapshot.data);
  await write('\r\nnext');
  assert.equal(term.buffer.active.type, 'alternate');
  assert.equal(term.buffer.active.getLine(2).translateToString(true), 'bottom');
  assert.equal(term.buffer.active.getLine(3).translateToString(true), 'next');
});

test('a run that lent all permissions cannot be repeated without the question', async t => {
  const {launch, owner, sockets} = setup(t);
  for (const lease of [undefined, {files:true}]) {
    const socket = launch({cli:{node:'n',method:'x.shell',input:{},...(lease && {lease})}}), before = sockets.length;
    socket.start();
    socket.onmessage({data:JSON.stringify({exit:{exitCode:0, signal:null}})});
    socket.close();
    const entry = await until(() => { const e = owner.frames('registry').at(-1).entries.at(-1); return e?.state === 'closed' && e; });
    assert.equal(entry.canRunAgain,!lease);
    assert.equal(sockets.length,before);
  }
});

const lastEntry = page => page.frames('registry').at(-1)?.entries[0];

test('a shell starts without argv, in its folder', async t => {
  const {owner, launch} = setup(t);
  const socket = launch({argv:[], env:{}, cwd:'/w'});
  socket.start();
  assert.deepEqual(startOf(socket.controls[0]), {start:{rows:22, cols:90, cwd:'/w'}});
  assert.equal((await until(() => lastEntry(owner))).program, 'shell');
});

test('a prepared command is typed once, after the prompt, and is not run', async t => {
  const {launch} = setup(t);
  const command = {argv:[], env:{}, typed:'./a.sh '};
  const socket = launch(command);
  socket.start();
  await delay(150);
  assert.equal(socket.inputs.length, 0, 'the shell has shown nothing yet');
  socket.output('mo');
  await delay(50);
  socket.output('$ ');
  await delay(60);
  assert.equal(socket.inputs.length, 0, 'output restarts the wait');
  await until(() => socket.inputs.length);
  socket.output('./a.sh ');
  await delay(150);
  assert.deepEqual(socket.inputs.map(decode), ['./a.sh ']);

  const closed = launch(command);
  closed.start();
  closed.output('$ ');
  closed.close();
  await delay(150);
  assert.equal(closed.inputs.length, 0);
});

test('only a shell that fails at once is marked', async t => {
  const failed = async (command, exitCode) => {
    const {owner, launch} = setup(t);
    const socket = launch(command);
    socket.start();
    socket.onmessage({data:JSON.stringify({exit:{exitCode, signal:null}})});
    return (await until(() => lastEntry(owner)?.state !== 'connecting' && lastEntry(owner)?.state !== 'online' && lastEntry(owner))).shellFailed;
  };
  assert.deepEqual(await failed({argv:[], env:{}, cwd:'/w', typed:'./a.sh '}, 1), {cwd:'/w', typed:'./a.sh '});
  assert.equal(await failed({argv:[], env:{}}, 0), undefined);
  assert.equal(await failed({argv:['/bin/x'], env:{}}, 1), undefined);
  // A refusal of the controller is not the shell's fault.
  const {owner, launch} = setup(t);
  const socket = launch({argv:[], env:{}});
  socket.start();
  socket.onmessage({data:JSON.stringify({error:{code:'pappai.permission_denied', message:'No'}})});
  assert.equal((await until(() => lastEntry(owner)?.state === 'failed' && lastEntry(owner))).shellFailed, undefined);
});

test('a shell attaches again after its connection was lost', async t => {
  const {hub, owner, launch, sockets} = setup(t);
  const first = launch({argv:[], env:{}});
  first.readyState = 1;
  first.onopen();
  const {keep} = first.controls[0].start;
  assert.match(keep, /^[\w-]{16,64}$/);
  owner.send('watch');
  first.output('one ');
  first.onmessage({data:JSON.stringify({transfer:{id:'t1', kind:'upload', prompt:'Pick'}})});
  first.close();
  await until(() => lastEntry(owner)?.detail === 'reconnecting');
  assert.equal(lastEntry(owner).state, 'connecting');
  assert.equal(lastEntry(owner).transfers.length, 1, 'a request goes on waiting');
  hub.wake();
  assert.equal(sockets.length, 2);
  // Woken again, it replaces an attempt that hangs.
  hub.wake();
  assert.equal(sockets.length, 3);
  assert.equal(sockets[1].readyState, 3);
  const next = sockets[2];
  next.readyState = 1;
  next.onopen();
  assert.deepEqual(next.controls, [{attach:{id:keep, received:5}}]);   // four bytes and one text frame
  next.onmessage({data:JSON.stringify({attached:{from:5}})});
  next.output('two');
  await until(() => lastEntry(owner).state === 'online');
  assert.deepEqual(next.controls[1], {resize:{rows:22, cols:90}});
  next.close();
  hub.wake();
  sockets[3].readyState = 1;
  sockets[3].onopen();
  assert.equal(sockets[3].controls[0].attach.received, 8);
  sockets[3].onmessage({data:JSON.stringify({attached:{from:100}})});
  const text = () => owner.frames('output').map(({data}) => decode(data)).join('') + owner.frames('snapshot').map(({data}) => data).join('');
  await until(() => text().includes('Some output was lost'));
  sockets[3].onmessage({data:JSON.stringify({exit:{exitCode:0, signal:null}})});
  await until(() => lastEntry(owner).detail === 'exit code 0');
  assert.deepEqual(sockets[3].controls.at(-1), {end:true}, 'the panel confirms the end');
});

test('closing a terminal ends its program, also without a connection', async t => {
  const {hub, owner, launch, sockets} = setup(t);
  const first = launch({argv:[], env:{}});
  first.start();
  owner.send('remove', {ids:[1]});
  assert.deepEqual(first.controls.at(-1), {end:true});
  const second = launch({argv:[], env:{}});
  second.start();
  const {keep} = second.controls[0].start;
  second.close();
  owner.send('remove', {ids:[2]});
  const last = sockets.at(-1);
  assert.notEqual(last, second);
  last.readyState = 1;
  last.onopen();
  assert.equal(last.controls[0].attach.id, keep);
  assert.deepEqual(last.controls[1], {end:true});
  hub.wake();
  assert.equal(sockets.at(-1), last, 'no more attempts');
});

test('a terminal that ended meanwhile says so', async t => {
  const {hub, owner, launch, sockets} = setup(t);
  const first = launch({argv:[], env:{}});
  first.start();
  first.close();
  hub.wake();
  const next = sockets[1];
  next.readyState = 1;
  next.onopen();
  next.onmessage({data:JSON.stringify({error:{code:'pappai.not_found', message:'The terminal ended while it was disconnected'}})});
  next.close();
  await until(() => lastEntry(owner)?.state === 'failed');
  assert.match(lastEntry(owner).detail, /ended while/);
  hub.wake();
  assert.equal(sockets.length, 2);
});

test('a running terminal restarts only when asked to end its process', async t => {
  const {owner, launch, sockets} = setup(t);
  const first = launch({argv:[], env:{}});
  first.start();
  const late = first.onmessage;
  owner.send('runAgain');
  await delay(30);
  assert.equal(sockets.length, 1);
  assert.equal(first.readyState, 1);
  owner.send('runAgain', {force:true});
  await until(() => sockets.length === 2);
  assert.equal(first.readyState, 3);
  assert.equal(first.onmessage, null, 'late output of the old process is dropped');
  assert.ok(late);
  sockets[1].start();
  await until(() => lastEntry(owner).state === 'online' && lastEntry(owner).run === 2);
});

test('images of the kitty protocol go to every page beside the output, also to one that comes later', async t => {
  const {owner, page, launch} = setup(t), socket = launch();
  socket.start();
  owner.send('watch');
  await until(() => owner.frames('snapshot')[0]);
  const png = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png); png.writeUInt32BE(1, 16); png.writeUInt32BE(1, 20);
  socket.output(`\x1b_Gi=31,U=1,a=q,s=1,v=1,f=24;AAAA\x1b\\\x1b[c\x1b_Ga=T,U=1,q=2,f=100,i=5,c=2,r=1;${png.toString('base64')}\x1b\\`);
  await until(() => socket.inputs.length === 2);
  assert.deepEqual(socket.inputs.map(decode), ['\x1b_Gi=31;OK\x1b\\', '\x1b[?62;4;9;22c']);
  assert.deepEqual(owner.frames('image').map(m => m.change.set.id), [5]);
  socket.output('\x1b[38;5;5m\u{10EEEE}\u0305\u0305\x1b[0m');
  await until(() => owner.frames('output').some(m => decode(m.data).includes('\u{10EEEE}')));
  assert.ok(!owner.frames('output').some(m => decode(m.data).includes('_G')));
  const late = page();
  late.send('watch');
  assert.match((await until(() => late.frames('snapshot')[0])).data, /\u{10EEEE}\u0305\u0305/u);
  assert.deepEqual(late.frames('image').map(m => [m.change.set.id, m.change.set.data.length]), [[5, 24]]);
  socket.output('\x1b_Ga=d,d=I,i=5\x1b\\');
  assert.deepEqual(late.frames('image').at(-1).change, {remove:5});
});
