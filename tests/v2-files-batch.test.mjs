import assert from 'node:assert/strict';
import test from 'node:test';
import { afterPlan, batchReducer, choicesFor, clearBatch, effectiveChoice, dragPaths, dropAction, generalChoices, loadBatch, needsReload, resolutionsFor, retryItems, saveBatch, summary } from '../src/logic/files-batch-logic.ts';
import { collectEntries, fromFileList } from '../src/logic/files-upload.ts';

const fileC = (path, kind = 'file') => ({path, target: `/to/${path.split('/').pop()}`, kind, existing: {type: kind, size: 1, mtime: 0, bytes: 1}});

test('conflict choices: merge only joins a folder with a folder', () => {
  assert.deepEqual(choicesFor('file'), ['skip', 'replace', 'keep-both']);
  assert.deepEqual(choicesFor('directory'), ['skip', 'replace', 'keep-both', 'merge']);
  assert.deepEqual(generalChoices([fileC('/a/d', 'directory'), fileC('/a/e', 'directory')]), ['skip', 'replace', 'keep-both', 'merge']);
  assert.deepEqual(generalChoices([fileC('/a/d', 'directory'), fileC('/a/f')]), ['skip', 'replace', 'keep-both']);
});

test('resolutions: the general choice plus the overrides that differ from it', () => {
  const conflicts = [fileC('/a/x'), fileC('/a/d', 'directory')];
  assert.deepEqual(resolutionsFor('skip', {}, conflicts), {default: 'skip'});
  assert.deepEqual(resolutionsFor('skip', {'/a/x': 'replace', '/a/d': 'skip'}, conflicts), {default: 'skip', byPath: {'/a/x': 'replace'}});
  assert.deepEqual(resolutionsFor('replace', {'/a/d': 'merge', '/a/x': 'merge'}, conflicts), {default: 'replace', byPath: {'/a/d': 'merge'}}, 'merge of a file is dropped');
});

test('after a plan: nothing to run, a question, or start at once', () => {
  assert.equal(afterPlan({planId: null, items: [], bytes: 0, conflicts: [], errors: [{path: '/a', code: 'pappai.permission_denied', message: 'x'}]}), 'nothing');
  assert.equal(afterPlan({planId: 'p', items: [{}], bytes: 0, conflicts: [fileC('/a/x')], errors: []}), 'ask');
  assert.equal(afterPlan({planId: 'p', items: [{}], bytes: 0, conflicts: [], errors: [{path: '/b', code: 'c', message: 'm'}]}), 'start');
});

test('the operations bar follows a batch: plan, progress, result; others\' notifications are ignored', () => {
  let s = batchReducer(null, {type: 'planned', op: 'move', to: '/to', plan: {planId: 'b1', items: [{}, {}, {}], bytes: 0, conflicts: [], errors: [{path: '/z', code: 'pappai.not_found', message: 'gone'}]}});
  assert.equal(s.phase, 'planned');
  assert.equal(s.total, 3);
  s = batchReducer(s, {type: 'started', id: 'b1'});
  assert.equal(s.phase, 'running');
  s = batchReducer(s, {type: 'progress', params: {id: 'other', total: 9, done: 9, skipped: 0, failed: 0, current: '/q'}});
  assert.equal(s.done, 0);
  s = batchReducer(s, {type: 'progress', params: {id: 'b1', total: 3, done: 1, skipped: 0, failed: 1, current: '/a/y'}});
  assert.deepEqual([s.done, s.failedCount, s.current], [1, 1, '/a/y']);
  s = batchReducer(s, {type: 'done', params: {id: 'b1', status: 'done', total: 3, done: 1, skipped: 1, failed: [{path: '/a/y', code: 'pappai.io', message: 'disk'}], touched: ['/a', '/to']}});
  assert.equal(s.phase, 'done');
  assert.deepEqual(s.touched, ['/a', '/to']);
  assert.equal(summary(s), 'Moved 1 · skipped 1 · failed 2');
  assert.deepEqual(retryItems(s), {op: 'move', to: '/to', items: ['/a/y']});
  assert.equal(batchReducer(s, {type: 'dismiss'}), null);
});

test('an upload: the server prepares, the panel sends each file, the result joins both', () => {
  let s = batchReducer(null, {type: 'planned', op: 'upload', to: '/to', plan: {planId: 'u1', items: [{}, {}], bytes: 30, conflicts: [], errors: []}});
  s = batchReducer(s, {type: 'done', params: {id: 'u1', status: 'done', total: 2, done: 2, skipped: 0, failed: [], touched: ['/to', '/to/sub']}});
  assert.equal(s.phase, 'planned', 'the done of the preparation does not end an upload');
  s = batchReducer(s, {type: 'started', id: 'u1', uploads: [{path: 'a.txt', target: '/to/a.txt', mode: 'create'}, {path: 'sub/b.txt', target: '/to/sub/b.txt', mode: 'replace'}]});
  assert.equal(s.phase, 'uploading');
  assert.equal(s.total, 2);
  s = batchReducer(s, {type: 'uploaded', path: 'a.txt', bytes: 10});
  s = batchReducer(s, {type: 'uploaded', path: 'sub/b.txt', bytes: 20, error: {code: 'pappai.permission_denied', message: 'denied'}});
  s = batchReducer(s, {type: 'uploadsFinished', cancelled: false});
  assert.equal(s.phase, 'done');
  assert.equal(summary(s), 'Uploaded 1 · failed 1');
  assert.deepEqual(s.touched, ['/to', '/to/sub']);
  assert.deepEqual(retryItems(s), {op: 'upload', to: '/to', items: ['sub/b.txt']});
});

test('upload skips from the conflict answer count as skipped', () => {
  let s = batchReducer(null, {type: 'planned', op: 'upload', to: '/to', plan: {planId: 'u2', items: [{}, {}], bytes: 2, conflicts: [], errors: []}});
  s = batchReducer(s, {type: 'started', id: 'u2', uploads: [{path: 'a', target: '/to/a', mode: 'create'}]});
  s = batchReducer(s, {type: 'uploaded', path: 'a', bytes: 1});
  s = batchReducer(s, {type: 'uploadsFinished', cancelled: false});
  assert.equal(summary(s), 'Uploaded 1 · skipped 1');
});

test('a batch attached after a reload continues or shows its result; an interrupted upload says so', () => {
  const running = batchReducer(null, {type: 'attached', saved: {id: 'b', op: 'copy', to: '/t'}, state: {id: 'b', op: 'copy', status: 'running', total: 4, done: 2, skipped: 0, failed: [], touched: []}});
  assert.equal(running.phase, 'running');
  assert.equal(running.done, 2);
  const done = batchReducer(null, {type: 'attached', saved: {id: 'b', op: 'remove'}, state: {id: 'b', op: 'remove', status: 'cancelled', total: 4, done: 1, skipped: 0, failed: [], touched: ['/x']}});
  assert.equal(done.phase, 'cancelled');
  assert.equal(summary(done), 'Cancelled · deleted 1');
  const up = batchReducer(null, {type: 'attached', saved: {id: 'u', op: 'upload', to: '/t'}, state: {id: 'u', op: 'upload', status: 'done', total: 3, done: 3, skipped: 0, failed: [], touched: ['/t']}});
  assert.equal(up.phase, 'interrupted');
  assert.match(summary(up), /interrupted/);
});

test('a request error ends the bar with the message', () => {
  const s = batchReducer(batchReducer(null, {type: 'planning', op: 'remove'}), {type: 'error', message: 'No access'});
  assert.equal(s.phase, 'done');
  assert.equal(s.error, 'No access');
});

test('drag and drop: inside the browser a move, with Ctrl a copy; from the system an upload', () => {
  assert.equal(dropAction({internal: true, ctrl: false}), 'move');
  assert.equal(dropAction({internal: true, ctrl: true}), 'copy');
  assert.equal(dropAction({internal: false, ctrl: true}), 'upload');
  assert.deepEqual(dragPaths('/a/x', ['/a/x', '/a/y']), ['/a/x', '/a/y'], 'a selected row drags the selection');
  assert.deepEqual(dragPaths('/a/z', ['/a/x']), ['/a/z']);
});

test('the folders a batch touched are read again', () => {
  assert.equal(needsReload('/a', ['/a', '/b']), true);
  assert.equal(needsReload('/c', ['/a', '/b']), false);
});

test('the batch ID is kept in the tab for its identity', () => {
  const m = new Map();
  const store = {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k)};
  saveBatch(store, {id: 'b', op: 'move', to: '/t', identity: 'u1'});
  assert.deepEqual(loadBatch(store, 'u1'), {id: 'b', op: 'move', to: '/t', identity: 'u1'});
  assert.equal(loadBatch(store, 'u2'), null, 'another identity cannot attach it');
  clearBatch(store);
  assert.equal(loadBatch(store, 'u1'), null);
  m.set('pappai.files.batch', 'not json');
  assert.equal(loadBatch(store, 'u1'), null);
});

test('files dropped from the system: folders by their relative paths', async () => {
  const file = (name, size = 1) => ({isFile: true, isDirectory: false, name, file: ok => ok({name, size})});
  const dir = (name, children) => {
    let given = false;
    // readEntries answers in chunks until an empty one, like the browser.
    return {isFile: false, isDirectory: true, name, createReader: () => ({readEntries: ok => { if (given) ok([]); else { given = true; ok(children); } }})};
  };
  const got = await collectEntries([file('top.txt'), dir('docs', [file('a.md'), dir('img', [file('b.png')])])]);
  assert.deepEqual(got.map(g => g.path), ['top.txt', 'docs/a.md', 'docs/img/b.png']);
  assert.deepEqual(fromFileList([{name: 'x', webkitRelativePath: 'f/x', size: 2}, {name: 'y', webkitRelativePath: '', size: 3}]).map(g => g.path), ['f/x', 'y']);
});

test('a target that holds the source offers only skip and keep both; a destructive general answer skips it', () => {
  const holds = {...fileC('/a/x/x', 'directory'), target: '/a/x', holdsSource: true};
  const other = fileC('/a/d', 'directory');
  assert.deepEqual(choicesFor('directory', true), ['skip', 'keep-both']);
  assert.deepEqual(generalChoices([holds]), ['skip', 'keep-both']);
  assert.deepEqual(generalChoices([holds, other]), ['skip', 'replace', 'keep-both', 'merge'], 'the others may still be replaced or merged');
  assert.equal(effectiveChoice('merge', holds), 'skip');
  assert.equal(effectiveChoice('keep-both', holds), 'keep-both');
  assert.equal(effectiveChoice('merge', other), 'merge');
  assert.deepEqual(resolutionsFor('merge', {}, [holds, other]), {default: 'merge', byPath: {'/a/x/x': 'skip'}});
  assert.deepEqual(resolutionsFor('merge', {'/a/x/x': 'keep-both'}, [holds, other]), {default: 'merge', byPath: {'/a/x/x': 'keep-both'}});
  assert.deepEqual(resolutionsFor('replace', {'/a/x/x': 'replace'}, [holds]), {default: 'replace', byPath: {'/a/x/x': 'skip'}}, 'replace is never sent for it');
});
