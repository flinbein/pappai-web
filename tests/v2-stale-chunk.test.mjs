import assert from 'node:assert/strict';
import test from 'node:test';
import { reloadForStaleChunk } from '../src/logic/stale-chunk.ts';

function storage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m};
}

test('a missing chunk after a panel update reloads the page once', () => {
  const s = storage();
  assert.equal(reloadForStaleChunk(s, 1_000_000), true);
  assert.equal(s.m.get('pappai.staleChunkReload'), '1000000');
});

test('a second failure within a minute does not reload again (no reload loop)', () => {
  const s = storage({'pappai.staleChunkReload': '1000000'});
  assert.equal(reloadForStaleChunk(s, 1_030_000), false);
  assert.equal(reloadForStaleChunk(s, 1_061_000), true);
});

test('unavailable storage never reloads', () => {
  const broken = {getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }};
  assert.equal(reloadForStaleChunk(broken, 1), false);
});
