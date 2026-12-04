import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileTerminalCommand, terminalDropText} from '../src/terminal/file-terminal.ts';

test('file actions pass literal paths and choose the correct working directory', () => {
  const path = "/workspace/a path/we're here";
  assert.deepEqual(fileTerminalCommand({action:'run',path}), {argv:[path],env:{},cwd:'/workspace/a path'});
  assert.deepEqual(fileTerminalCommand({action:'edit',path},{EDITOR:'vim -f'}), {argv:['vim','-f',path],env:{},cwd:'/workspace/a path'});
  assert.deepEqual(fileTerminalCommand({action:'edit',path}).argv, ['nano',path]);
  assert.deepEqual(fileTerminalCommand({action:'shell',path:'/'},{SHELL:'/bin/bash'}), {argv:['/bin/bash'],env:{},cwd:'/'});
});

test('terminal drops contain plain text and cannot inject terminal control keys', () => {
  assert.equal(terminalDropText('node-abc'), 'node-abc');
  assert.equal(terminalDropText('/workspace/a file'), '/workspace/a file');
  assert.equal(terminalDropText('/workspace/a\nfile'), undefined);
  assert.equal(terminalDropText('/workspace/a\x1bfile'), undefined);
});
