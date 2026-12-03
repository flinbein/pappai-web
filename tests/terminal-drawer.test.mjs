import {test} from 'node:test';
import assert from 'node:assert/strict';
import {restoreTerminal, workspaceSelection} from '../src/terminal/drawer-state.ts';

test('choosing the current node reveals the existing route', () => {
  assert.deepEqual(workspaceSelection('current', 'current'), {hideTerminal: true, navigate: false});
  assert.deepEqual(workspaceSelection('current', 'another'), {hideTerminal: true, navigate: true});
});

test('restore only reopens the saved terminal in its original worker', () => {
  const saved = {worker: 'one', id: 2};
  assert.equal(restoreTerminal(saved, 'one', [{id: 2}]), 2);
  assert.equal(restoreTerminal(saved, 'two', [{id: 2}]), undefined);
  assert.equal(restoreTerminal(saved, 'one', [{id: 3}]), undefined);
});
