import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transferMode, transferRequest } from '../src/panel/tree-actions.ts';

const nodes = [
  {id: '~', type: 'workspace', parentId: null},
  {id: 'main', type: 'team', parentId: '~'},
  {id: 'nested', type: 'team', parentId: 'main'},
  {id: 'other', type: 'team', parentId: '~'},
  {id: 'app', type: 'app', parentId: 'nested'},
  {id: 'user', type: 'user', parentId: 'nested'},
  {id: 'lease', type: 'lease', parentId: 'user'},
];
const lookup = new Map(nodes.map(node => [node.id, node]));
const transfer = (mode, source, target) => transferRequest(mode, lookup.get(source), lookup.get(target), lookup);

test('move and clone call $.new.* on the destination and need $.node.* on the source', () => {
  assert.deepEqual(transfer('move', 'app', 'other'), {node: 'other/+', method: '$.new.move', data: {node: 'app'}, source: {node: 'app', method: '$.node.move'}});
  assert.deepEqual(transfer('clone', 'app', 'nested'), {node: 'nested/+', method: '$.new.clone', data: {node: 'app'}, source: {node: 'app', method: '$.node.clone'}});
  assert.deepEqual(transfer('member', 'user', 'other'), {node: 'other', method: '$.members.add', data: {node: 'user'}});
});

test('prohibited transfers have no request', () => {
  assert.equal(transfer('move', 'app', 'nested'), undefined);
  assert.equal(transfer('move', 'main', 'nested'), undefined);
  assert.equal(transfer('move', 'lease', 'other'), undefined);
  assert.equal(transfer('move', 'app', 'user'), undefined);
  assert.equal(transfer('member', 'lease', 'other'), undefined);
  assert.equal(transfer('member', 'app', 'user'), undefined);
});

test('drop mode mapping uses the Ctrl and Shift held on the supplied event', () => {
  assert.equal(transferMode({ctrlKey: false, shiftKey: true}), 'move');
  assert.equal(transferMode({ctrlKey: true, shiftKey: false}), 'clone');
  assert.equal(transferMode({ctrlKey: true, shiftKey: true}), 'member');
});
