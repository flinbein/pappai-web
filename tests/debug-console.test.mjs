import test from 'node:test';
import assert from 'node:assert/strict';
import { eventRecord, upsertLog } from '../src/panel/console-log.ts';
import { historyRefreshes } from '../src/panel/history-refreshes.ts';

test('the initial read follows synchronous subscription registration without waiting for its acknowledgement', () => {
  let calls = 0;
  const refresh = historyRefreshes(() => calls++);
  refresh.initial();
  assert.equal(calls, 1);
  refresh.event();
  assert.equal(calls, 2);
  refresh.ready();
  assert.equal(calls, 2);
  refresh.failed();
  refresh.ready();
  assert.equal(calls, 3);
});

test('failed subscription falls back to one read and later reconnect catches up', () => {
  let calls = 0;
  const refresh = historyRefreshes(() => calls++);
  refresh.failed();
  refresh.failed();
  assert.equal(calls, 1);
  refresh.ready();
  assert.equal(calls, 1);
  refresh.failed();
  refresh.ready();
  assert.equal(calls, 2);
});

test('one received event keeps all delivery targets and an unmatched event is an error', () => {
  const event = {from:'app', event:'agent.historyChanged', data:{text:'a'}, subscriptionIds:['server-1','server-2']};
  const deliveries = [{window:'Window 1',initiator:'console',subscription:'client-1'}, {window:'Window 2',initiator:'console',subscription:'client-1'}];
  const recorded = eventRecord('a',100,event,deliveries);
  assert.equal(recorded.initiator,'2 windows');
  assert.equal(recorded.type,'event');
  assert.equal(recorded.node,'app');
  assert.equal(recorded.status,'done');
  assert.deepEqual(recorded.details.deliveries,deliveries);
  assert.equal(eventRecord('b',200,event,[]).status,'error');
});

test('a later update replaces a row instead of appending to the page log', () => {
  const started = {id:'call-1',time:100,initiator:'console',type:'call',node:'app',info:'agent.getHistory',status:'pending'};
  const done = {...started,status:'done',end:250};
  assert.deepEqual(upsertLog(upsertLog([],started),done),[done]);
});
