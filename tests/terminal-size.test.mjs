import assert from 'node:assert/strict';
import {test} from 'node:test';
import {terminalSize} from '../src/terminal/size.ts';

// A terminal of 100 columns, 9 px each, in a host of the given width; FitAddon keeps 14 px for the scrollbar.
function size(width, {grid = 900, cols = 100} = {}) {
  globalThis.getComputedStyle = () => ({width: width + 'px'});
  const term = {cols, element: {parentElement: {}, querySelector: () => ({offsetWidth: grid})}};
  return terminalSize(term, {proposeDimensions: () => ({cols: Math.floor((width - 14) / 9), rows: 30})});
}

test('a terminal takes the width that FitAddon keeps for the scrollbar', () => {
  assert.deepEqual(size(909), {cols: 101, rows: 30});
  assert.deepEqual(size(908.9), {cols: 100, rows: 30});
  assert.deepEqual(size(1000), {cols: 111, rows: 30});
});

test('a terminal that is not drawn yet keeps the proposed size', () => {
  assert.deepEqual(size(909, {grid: 0}), {cols: 99, rows: 30});
  assert.equal(terminalSize({cols: 80}, {proposeDimensions: () => undefined}), undefined);
});
