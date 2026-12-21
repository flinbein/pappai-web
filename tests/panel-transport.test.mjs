import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { PanelConnection, RpcError } from '../src/panel/transport.ts';

// A web socket that records what the connection sends; frames follow docs/protocol.md (no jsonrpc field).
class Socket {
  readyState = 0;
  sent = [];
  open() { this.readyState = 1; this.onopen(); }
  send(text) { this.sent.push(JSON.parse(text)); }
  message(body) { this.onmessage({ data: JSON.stringify(body) }); }
  close(code = 1000) { this.readyState = 3; this.onclose?.({ code }); }
  event(...subscriptionIds) {
    this.message({ method: '$.event', params: { from: 'app', name: 'changed', data: 1, subscriptionIds } });
  }
}

function setup(t, verify = async () => true, extra = {}) {
  const sockets = [];
  let expired = 0;
  const client = new PanelConnection({
    open: () => { const socket = new Socket(); sockets.push(socket); return socket; },
    verify, onExpired: () => { expired++; }, retryMs: 0, ...extra,
  });
  t.after(() => client.stop());
  return { client, sockets, get expired() { return expired; } };
}

test('requests resolve by id and errors reject with the controller code', async t => {
  const { client, sockets: [socket] } = setup(t);
  socket.open();
  const ok = client.rpc('discover', {});
  const failed = client.rpc('call', { node: 'team', method: '$.node.delete' });
  assert.deepEqual(socket.sent[0], { id: socket.sent[0].id, method: 'discover', params: {} });
  socket.message({ id: socket.sent[1].id, error: { code: 'pappai.conflict', message: 'Changed', data: { path: 'x' } } });
  socket.message({ id: socket.sent[0].id, result: { nodes: [] } });
  assert.deepEqual(await ok, { nodes: [] });
  await assert.rejects(failed, error => error instanceof RpcError && error.code === 'pappai.conflict' && error.message === 'Changed' && error.data.path === 'x');
});

test('diagnostic event reports all matching subscriptions and reports an orphaned delivery once', t => {
  const socket = new Socket();
  const events = [];
  const connection = new PanelConnection({ open: () => socket, onExpired() {}, retryMs: 0,
    trace: { connection() {}, event: (event, deliveries) => events.push({ event, deliveries }) } });
  t.after(() => connection.stop());
  socket.open();
  for (const window of ['a', 'b']) {
    let subscription;
    connection.subscribe({ events: 'changed' }, () => {}, undefined, undefined, undefined, {
      registering(id) { subscription = id; },
      delivery: () => ({ window, initiator: window, subscription }),
    });
  }
  const [a, b] = socket.sent.map(item => item.params.subscriptions[0].id);
  socket.event(a, b, a);
  socket.event('discarded');
  assert.deepEqual(events.map(item => item.deliveries.map(delivery => delivery.subscription)), [[a, b], []]);
  assert.equal(events[0].event.name, 'changed');
});

test('overlapping matches, replaced listeners and denied registration', async t => {
  const { client, sockets: [socket] } = setup(t);
  socket.open();
  const seen = [];
  const remove = client.subscribe({}, () => seen.push('first'));
  client.subscribe({}, () => seen.push('second'));
  const [a, b] = socket.sent.map(r => r.params.subscriptions[0].id);
  socket.event(a, b, a);
  remove();
  assert.deepEqual(socket.sent[2].params, { ids: [a] });
  client.subscribe({}, () => seen.push('third'), undefined, error => seen.push(error.message));
  const [replacement] = socket.sent[3].params.subscriptions;
  socket.message({ id: socket.sent[3].id, error: { code: 'pappai.permission_denied', message: 'denied' } });
  await Promise.resolve();
  socket.event(a, b, replacement.id);
  assert.deepEqual(seen, ['first', 'second', 'denied', 'second']);
});

test('reconnect restores mounted filters and rejects interrupted calls without replay', async t => {
  const { client, sockets } = setup(t);
  const old = sockets[0];
  old.open();
  const seen = [];
  client.subscribe({ events: 'a' }, e => seen.push(e.name), () => seen.push('ready'));
  const remove = client.subscribe({ events: 'b' }, () => seen.push('b'));
  const call = client.rpc('call', {});
  old.close(1006);
  remove();
  await assert.rejects(call);
  await delay(10);
  const next = sockets[1];
  next.open();
  assert.deepEqual(next.sent.map(r => r.method), ['subscriptions.add']);
  const add = next.sent[0];
  assert.equal(add.params.subscriptions[0].events, 'a');
  next.message({ id: add.id, result: {} });
  await Promise.resolve();
  next.event(add.params.subscriptions[0].id);
  assert.deepEqual(seen, ['ready', 'changed']);
});

test('unsubscribe errors can be traced and retried without reviving the local listener', async t => {
  const { client, sockets: [socket] } = setup(t);
  socket.open();
  const unsubscribe = client.subscribe({ events: 'changed' }, () => assert.fail('stopped local listener received an event'));
  const serverId = socket.sent[0].params.subscriptions[0].id;
  socket.message({ id: socket.sent[0].id, result: {} });
  const first = new Promise(resolve => unsubscribe(resolve));
  socket.message({ id: socket.sent[1].id, error: { code: 'pappai.failed', message: 'rejected' } });
  assert.equal((await first).message, 'rejected');
  socket.event(serverId);
  const retry = new Promise(resolve => unsubscribe(resolve));
  assert.deepEqual(socket.sent[2].params, { ids: [serverId] });
  socket.message({ id: socket.sent[2].id, result: {} });
  assert.equal(await retry, undefined);
});

test('disposing a listener while connecting leaves no subscription on the socket', t => {
  const { client, sockets: [socket] } = setup(t);
  client.subscribe({}, () => assert.fail())();
  socket.open();
  assert.deepEqual(socket.sent, []);
});

test('connection observers can restore subscriptions only after a fresh check', async t => {
  const { client, sockets } = setup(t);
  const changes = [];
  client.observeConnection(connection => changes.push(connection));
  const old = sockets[0];
  old.open();
  client.subscribe({ events: 'settings' }, () => assert.fail(), undefined, undefined, 1);
  old.close(1006);
  await delay(10);
  const next = sockets[1];
  next.open();
  assert.deepEqual(next.sent, []);
  assert.deepEqual(changes, [null, 1, null, 2]);
});

test('a socket closed with 1008 (identity no longer valid) ends the connection instead of retrying', async t => {
  const ctx = setup(t);
  ctx.sockets[0].open();
  const call = ctx.client.rpc('call', {});
  ctx.sockets[0].close(1008);
  await assert.rejects(call);
  await delay(10);
  assert.equal(ctx.expired, 1);
  assert.equal(ctx.sockets.length, 1);
  await assert.rejects(ctx.client.rpc('call', {}));
});

test('a refused socket asks whether the identity is usable: no ends it, yes retries', async t => {
  const refused = setup(t, async () => false);
  refused.sockets[0].close(1006);
  await delay(10);
  assert.equal(refused.expired, 1);
  assert.equal(refused.sockets.length, 1);
  const usable = setup(t, async () => true);
  usable.sockets[0].close(1006);
  await delay(10);
  assert.equal(usable.expired, 0);
  assert.equal(usable.sockets.length, 2);
});

test('a prelude runs first on every socket (an owner acting as a node)', async t => {
  const { client, sockets } = setup(t, undefined, { prelude: [['as', { node: 'n1' }]] });
  client.subscribe({ events: 'x' }, () => {});
  sockets[0].open();
  assert.deepEqual(sockets[0].sent.map(m => m.method), ['as', 'subscriptions.add']);
  assert.deepEqual(sockets[0].sent[0].params, { node: 'n1' });
});

test('notifications reach their listeners; events without subscriptions go to $.event listeners', t => {
  const all = [];
  const { client, sockets: [socket] } = setup(t, undefined, { notification: (method, params) => all.push(method) });
  socket.open();
  const progress = [];
  const lease = [];
  client.onNotification('$.files.batch.progress', params => progress.push(params.done));
  client.onNotification('$.event', event => lease.push(event.name));
  socket.message({ method: '$.files.batch.progress', params: { id: 'b', done: 2 } });
  socket.message({ method: '$.event', params: { from: 'l', name: 'pappai.lease.suspended', data: {}, subscriptionIds: [] } });
  assert.deepEqual(progress, [2]);
  assert.deepEqual(lease, ['pappai.lease.suspended']);
  assert.deepEqual(all, ['$.files.batch.progress', '$.event']);
});

test('a request while the connection waits to reconnect connects at once instead of failing (a tab reloaded during a backoff)', async t => {
  const { client, sockets } = setup(t, undefined, { retryMs: 60_000 });
  sockets[0].open();
  sockets[0].close(1006);
  assert.equal(sockets.length, 1, 'the next attempt waits for the backoff');
  const result = client.rpc('files.list', { path: '/' });
  assert.equal(sockets.length, 2, 'the request starts a connection now');
  sockets[1].open();
  assert.deepEqual(sockets[1].sent.map(m => m.method), ['files.list']);
  sockets[1].message({ id: sockets[1].sent[0].id, result: { entries: [] } });
  assert.deepEqual(await result, { entries: [] });
});
