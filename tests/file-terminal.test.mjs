import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileTerminalCommand, terminalDropText} from '../src/terminal/file-terminal.ts';

test('file actions open a shell in the folder and type a literal command', () => {
  const path = "/workspace/a path/we're $1.sh";
  const quoted = `'./we'\\''re $1.sh'`;
  assert.deepEqual(fileTerminalCommand({action:'shell',path:'/w/a b'}), {argv:[],env:{},cwd:'/w/a b'});
  assert.deepEqual(fileTerminalCommand({action:'run',path}), {argv:[],env:{},cwd:'/workspace/a path',typed:quoted + ' '});
  assert.deepEqual(fileTerminalCommand({action:'run',path:'/w/-x.sh',stdin:'/w/in put'}),
    {argv:[],env:{},cwd:'/w',typed:"./-x.sh < '/w/in put' "});
  assert.equal(fileTerminalCommand({action:'run',path:'/run.sh'}).cwd, '/');
  assert.deepEqual(fileTerminalCommand({action:'edit',path},{EDITOR:'vim -f'}), {argv:['vim','-f',path],env:{},cwd:'/workspace/a path'});
  assert.deepEqual(fileTerminalCommand({action:'edit',path}).argv, ['nano',path]);
});

test('a path with control characters is not typed', () => {
  for (const request of [{path:'/w/a\nb.sh'}, {path:'/w/a.sh',stdin:'/w/x\x03y'}])
    assert.equal('typed' in fileTerminalCommand({action:'run',...request}), false);
});

test('terminal drops contain plain text and cannot inject terminal control keys', () => {
  assert.equal(terminalDropText('node-abc'), 'node-abc');
  assert.equal(terminalDropText('/workspace/a file'), '/workspace/a file');
  assert.equal(terminalDropText('/workspace/a\nfile'), undefined);
  assert.equal(terminalDropText('/workspace/a\x1bfile'), undefined);
});

test('a computer file dropped on a program is offered under an unguessable ID', () => {
  const file = new File(['x'], 'a.txt');
  const first = fileTerminalCommand({action:'run',path:'/w/my run.sh',file}), second = fileTerminalCommand({action:'run',path:'/w/my run.sh',file});
  assert.match(first.offer.id, /^[0-9a-f]{32}$/);
  assert.notEqual(first.offer.id, second.offer.id);
  assert.equal(first.offer.file, file);
  assert.equal(first.typed, `upload --id ${first.offer.id} | './my run.sh' `);
  const untyped = fileTerminalCommand({action:'run',path:'/w/a\nb.sh',file});
  assert.equal('typed' in untyped || 'offer' in untyped, false);
});
