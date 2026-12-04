import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canTransferTo, chooseFile, fileDragPaths, fileInputFor, isHiddenFilePath} from '../src/panel/files-tree-state.ts';

test('only tmp and workspace are shown at the root and dot entries hide their descendants', () => {
  for (const path of ['/', '/tmp', '/workspace', '/workspace/file.txt', '/tmp/workspace', '/workspace/report.pdf'])
    assert.equal(isHiddenFilePath(path), false, path);
  for (const path of ['/etc', '/var/tmp', '/workspace-other', '/.env', '/workspace/.git', '/workspace/.git/config', '/tmp/out/.cache'])
    assert.equal(isHiddenFilePath(path), true, path);
});

test('adding or removing a file applies only to its directory', () => {
  const initial = ['/workspace/a'];
  assert.deepEqual(chooseFile(initial, '/workspace/b', 'add'), ['/workspace/a', '/workspace/b']);
  assert.deepEqual(chooseFile(initial, '/tmp/b', 'add'), initial);
  assert.deepEqual(chooseFile(initial, '/workspace/a', 'toggle'), []);
  assert.deepEqual(chooseFile(initial, '/tmp/b', 'select'), ['/tmp/b']);
});

test('the drag set uses the group only when its dragged row is selected', () => {
  assert.deepEqual(fileDragPaths(['/workspace/a', '/workspace/b'], '/workspace/b'), ['/workspace/a', '/workspace/b']);
  assert.deepEqual(fileDragPaths(['/workspace/a', '/workspace/b'], '/workspace/c'), ['/workspace/c']);
});

test('a tree transfer excludes the current parent, the source and its descendants', () => {
  assert.equal(canTransferTo(['/workspace/a'], '/workspace'), false);
  assert.equal(canTransferTo(['/workspace/a'], '/workspace/a'), false);
  assert.equal(canTransferTo(['/workspace/a'], '/workspace/a/child'), false);
  assert.equal(canTransferTo(['/workspace/a'], '/workspace/ab'), true);
  assert.equal(canTransferTo(['/workspace/a'], '/'), true);
});

test('a file dropped on an executable supplies exactly one file to stdin', () => {
  assert.equal(fileInputFor('/workspace/run', ['/workspace/in'], 'file'), '/workspace/in');
  assert.equal(fileInputFor('/workspace/run', ['/workspace/in', '/workspace/other'], 'file'), undefined);
  assert.equal(fileInputFor('/workspace/run', ['/workspace/in'], 'directory'), undefined);
  assert.equal(fileInputFor('/workspace/run', ['/workspace/run'], 'file'), undefined);
});
