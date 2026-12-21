import test from 'node:test';
import assert from 'node:assert/strict';
import { eventRecord, mergeStates, upsertLog } from '../src/panel/console-log.ts';

test('one received event keeps all delivery targets and an unmatched event is an error', () => {
  const event = {from:'app', name:'deploy.finished', data:{text:'a'}, subscriptionIds:['server-1','server-2']};
  const deliveries = [{window:'Window 1',initiator:'console',subscription:'client-1'}, {window:'Window 2',initiator:'console',subscription:'client-1'}];
  const recorded = eventRecord('a',100,event,deliveries);
  assert.equal(recorded.initiator,'2 windows');
  assert.equal(recorded.type,'event');
  assert.equal(recorded.node,'app');
  assert.equal(recorded.info,'deploy.finished');
  assert.equal(recorded.status,'done');
  assert.deepEqual(recorded.details.deliveries,deliveries);
  assert.equal(eventRecord('b',200,event,[]).status,'error');
});

test('a later update replaces a row instead of appending to the page log', () => {
  const started = {id:'w:call-1',time:100,initiator:'Window 1',identity:'u1',type:'call',node:'app',info:'deploy.run',status:'pending'};
  const done = {...started,status:'done',end:250};
  assert.deepEqual(upsertLog(upsertLog([],started),done),[done]);
});

test('states of several workers (one per identity) merge with the identity of each window', () => {
  const states = new Map([
    ['w1', {worker:'w1', identity:'u1', connected:true, windows:[{id:'Window 1', initiator:'Window 1', subscriptions:[]}], terminals:[]}],
    ['w2', {worker:'w2', identity:'~', actingAs:'n', connected:false, windows:[{id:'Window 1', initiator:'Window 1', identity:'n', subscriptions:[]}],
      terminals:[{id:'terminal-1-1', initiator:'Window 1', info:'sh', status:'active'}]}],
  ]);
  const merged = mergeStates(states);
  assert.equal(merged.connected, 1);
  assert.deepEqual(merged.windows.map(window => window.identity), ['u1', 'n']);
  assert.deepEqual(merged.terminals.map(terminal => terminal.identity), ['~']);
});
