import assert from 'node:assert/strict';
import test from 'node:test';
import { latestGuard } from '../src/logic/latest.ts';

test('only the latest request counts; invalidate drops every answer still on its way', () => {
  const g = latestGuard();
  const first = g.next();
  const second = g.next();
  assert.equal(first(), false);
  assert.equal(second(), true);
  g.invalidate();
  assert.equal(second(), false);
  assert.equal(g.next()(), true);
});
