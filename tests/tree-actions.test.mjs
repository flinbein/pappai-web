import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transferMode, transferRequest } from '../src/panel/tree-actions.ts';

const nodes = [
  {id: '~', type: 'workspace', parentId: null},
  {id: 'main', type: 'team', parentId: '~'},
  {id: 'nested', type: 'team', parentId: 'main'},
  {id: 'child', type: 'team', parentId: 'nested'},
  {id: 'other', type: 'team', parentId: '~'},
  {id: 'app', type: 'app', parentId: 'nested'},
  {id: 'user', type: 'user', parentId: 'nested'},
  {id: 'client', type: 'client', parentId: 'user'},
];
const lookup = new Map(nodes.map(node => [node.id, node]));
const transfer = (mode, source, target) => transferRequest(mode, lookup.get(source), lookup.get(target), lookup);

test('move and clone use the nearest common structural ancestor as the call target', () => {
  assert.deepEqual(transfer('move', 'app', 'main'), {
    node: 'main', method: '$.children.move', data: {source: 'app', target: 'main'},
  });
  assert.deepEqual(transfer('clone', 'app', 'child'), {
    node: 'nested', method: '$.children.clone', data: {source: 'app', target: 'child'},
  });
  assert.deepEqual(transfer('clone', 'user', 'other'), {
    node: '~', method: '$.children.clone', data: {source: 'user', target: 'other'},
  });
  assert.deepEqual(transfer('move', 'user', '~'), {
    node: '~', method: '$.children.move', data: {source: 'user', target: '~'},
  });
});

test('prohibited transfers have no request and membership calls the receiving team', () => {
  for (const [mode, source, target] of [
    ['move', 'main', 'child'], ['move', 'main', 'main'], ['move', 'client', 'other'],
    ['clone', 'app', '~'], ['member', 'app', '~'], ['member', 'main', 'child'], ['member', 'main', 'main'], ['member', 'client', 'other'],
  ]) assert.equal(transfer(mode, source, target), undefined);
  assert.deepEqual(transfer('member', 'main', 'other'), {
    node: 'other', method: '$.children.createMembership', data: {target: 'main'},
  });
  assert.deepEqual(transfer('member', 'app', 'other'), {
    node: 'other', method: '$.children.createMembership', data: {target: 'app'},
  });
});

test('drop mode mapping uses the Ctrl and Shift held on the supplied event', () => {
  assert.equal(transferMode({ctrlKey: false, shiftKey: false}), 'move');
  assert.equal(transferMode({ctrlKey: false, shiftKey: true}), 'move');
  assert.equal(transferMode({ctrlKey: true, shiftKey: false}), 'clone');
  assert.equal(transferMode({ctrlKey: true, shiftKey: true}), 'member');
});
