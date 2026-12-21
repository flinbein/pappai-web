import assert from 'node:assert/strict';
import test from 'node:test';
import { fileUrl, joinPath, parentOf, zipUrl } from '../src/logic/files-logic.ts';
import { terminalFrames } from '../src/logic/terminal-logic.ts';

test('file URLs carry the identity and encode each segment', () => {
  assert.equal(fileUrl('/workspace/a b/c#1.txt', 'U1'), '/api/files/workspace/a%20b/c%231.txt?as=U1');
  assert.equal(fileUrl('/', '~', 'tok'), '/api/files/?as=~&elevation=tok');
  assert.equal(fileUrl('/x', 'U', undefined, {mode: 'create'}), '/api/files/x?as=U&mode=create');
  assert.equal(zipUrl(['/a', '/b c'], 'U'), '/api/files-zip?as=U&path=%2Fa&path=%2Fb+c');
  assert.equal(joinPath('/', 'x'), '/x');
  assert.equal(joinPath('/w', 'x'), '/w/x');
  assert.equal(parentOf('/w/x'), '/w');
  assert.equal(parentOf('/w'), '/');
});

test('terminal frames: start, resize, and the controller\'s control messages', () => {
  const t = terminalFrames();
  assert.equal(t.start(24, 80), '{"start":{"rows":24,"cols":80}}');
  assert.equal(t.start(24, 80, ['/bin/bash']), '{"start":{"rows":24,"cols":80,"argv":["/bin/bash"]}}');
  assert.equal(t.resize(30, 100), '{"resize":{"rows":30,"cols":100}}');
  assert.deepEqual(t.control('{"exit":{"exitCode":0,"signal":null}}'), {kind: 'exit', text: 'Process exited with status 0'});
  assert.deepEqual(t.control('{"error":{"code":"pappai.permission_denied","message":"The lease does not allow processes"}}'), {kind: 'error', text: 'The lease does not allow processes'});
});

test('a refused terminal says why', async () => {
  const {closeReason} = await import('../src/logic/terminal-logic.ts');
  assert.equal(closeReason({opened: true, check: null}), 'Disconnected.');
  assert.equal(closeReason({opened: false, check: {ok: false, status: 403, message: 'The owner elevation has ended'}}), 'Refused: The owner elevation has ended');
  assert.equal(closeReason({opened: false, check: {ok: false, status: 401}}), 'Refused: you are signed out.');
  assert.equal(closeReason({opened: false, check: {ok: true, status: 200}}), 'Could not connect.');
  assert.equal(closeReason({opened: false, check: null}), 'Could not connect.');
});
