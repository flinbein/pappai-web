import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { MethodSocket } from '../src/terminal/method-socket.ts';

class FakeSocket {
  static all = [];
  readyState = 0; sent = []; bufferedAmount = 0;
  constructor(url) { this.url = url; FakeSocket.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(data) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : new TextDecoder().decode(data)); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({code}); }
  receive(text) { this.onmessage?.({data: new TextEncoder().encode(text).buffer}); }
}

function setup(launch, extra = {}) {
  FakeSocket.all = [];
  const calls = [];
  let finish;
  const deps = {
    request(method, params) {
      calls.push([method, params]);
      if (method === 'call') return {id: Promise.resolve(7), result: new Promise(r => { finish = r; })};
      return {id: Promise.resolve(8), result: Promise.resolve({})};
    },
    streamUrl: () => 'ws://x/api/ws/web?as=u1', fileUrl: path => '/api/files' + path, headers: () => ({}), download() {}, WebSocket: FakeSocket, ...extra,
  };
  const socket = new MethodSocket(launch, deps);
  const frames = [];
  socket.onmessage = ({data}) => frames.push(typeof data === 'string' ? JSON.parse(data) : new TextDecoder().decode(data));
  let closed = false;
  socket.onclose = () => { closed = true; };
  return {socket, calls, frames, finish: v => finish(v), closed: () => closed};
}

test('a terminal method calls with a stream key and carries the PTY both ways', async () => {
  const t = setup({node: 'app', method: 'tool.tty', input: {a: 1}, mode: 'terminal', declared: {terminal: 'optional'}});
  await delay(0);
  t.socket.send(JSON.stringify({start: {rows: 24, cols: 80, pixelWidth: 720, pixelHeight: 432}}));
  const [method, params] = t.calls[0];
  assert.equal(method, 'call');
  assert.deepEqual({...params, streamKey: undefined}, {node: 'app', method: 'tool.tty', input: {a: 1}, streamKey: undefined, streams: ['terminal'], terminal: {rows: 24, cols: 80, pixelWidth: 720, pixelHeight: 432}});
  assert.ok(params.streamKey.length >= 16);
  t.socket.send(new TextEncoder().encode('early'));
  await delay(5);
  const [stream] = FakeSocket.all;
  assert.equal(stream.url, 'ws://x/api/ws/web?as=u1');
  assert.deepEqual(stream.sent[0], {stream: {key: params.streamKey, channel: 'terminal'}});
  await delay(200);
  assert.equal(stream.sent[1], 'early', 'keys typed before the stream was paired are sent after it');
  stream.receive('hello');
  assert.deepEqual(t.frames, ['hello']);
  t.socket.send(JSON.stringify({resize: {rows: 30, cols: 100, pixelWidth: 900, pixelHeight: 600}}));
  await delay(0);
  assert.deepEqual(t.calls[1], ['resize', {id: 7, rows: 30, cols: 100, pixelWidth: 900, pixelHeight: 600}]);
  t.finish({ok: true});
  await delay(5);
  assert.deepEqual(t.frames.slice(1), ['\r\nResult: {"ok":true}\r\n', {exit: {exitCode: 0, signal: null}}]);
  assert.ok(t.closed());
});

test('a stream socket refused before the call is registered connects again; pipe output gets CRLF', async () => {
  const t = setup({node: 'app', method: 'tool.cat', input: {}, mode: 'pipe', declared: {stdout: 'required'}});
  await delay(0);
  t.socket.send(JSON.stringify({start: {rows: 24, cols: 80}}));
  await delay(5);
  FakeSocket.all[0].close(1008);
  await delay(150);
  assert.equal(FakeSocket.all.length, 2);
  FakeSocket.all[1].receive('a\nb');
  assert.deepEqual(t.frames, ['a\r\nb']);
});

test('a terminal method gets the transfer requests of its call and answers them', async () => {
  const listeners = new Map();
  const transfers = (call, frame) => { listeners.set(call, frame); return () => listeners.delete(call); };
  const t = setup({node: 'app', method: 'tty', input: {}, mode: 'terminal', declared: {terminal: 'required'}}, {transfers});
  await delay(0);
  t.socket.send(JSON.stringify({start: {rows: 24, cols: 80}}));
  await delay(0);
  assert.equal(t.calls[0][1].transfers, true);
  listeners.get(7)({transfer: {id: 'd', kind: 'download', name: 'a', from: 'codex'}});
  assert.deepEqual(t.frames, [{transfer: {id: 'd', kind: 'download', name: 'a', from: 'codex'}}]);
  t.socket.send(JSON.stringify({transferCancel: {id: 'd'}}));
  await delay(0);
  assert.deepEqual(t.calls[1], ['terminal.transfer.answer', {request: 7, transferCancel: {id: 'd'}}]);
  t.finish({});
  await delay(5);
  assert.equal(listeners.size, 0);
  const pipe = setup({node: 'app', method: 'cat', input: {}, mode: 'pipe', declared: {stdout: 'required'}}, {transfers});
  await delay(0);
  pipe.socket.send(JSON.stringify({start: {rows: 24, cols: 80}}));
  assert.equal(pipe.calls[0][1].transfers, undefined, 'only with a terminal');
});
