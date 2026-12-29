import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dragOverTerminal, dropOnTerminal, fileTerminalCommand, terminalDropText} from '../src/terminal/file-terminal.ts';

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

function drag(types, text = '') {
  const event = {prevented:false, stopped:false, preventDefault() { event.prevented = true; }, stopPropagation() { event.stopped = true; },
    dataTransfer:{types, dropEffect:'none', getData:type => type === 'text/plain' ? text : ''}};
  return event;
}
const row = 'application/x-pappai-file-tree';

test('a row of the tree can be dropped on a terminal that takes input', () => {
  const over = drag([row, 'text/plain']), idle = drag([row, 'text/plain']), foreign = drag(['Files']);
  dragOverTerminal(over, true); dragOverTerminal(idle, false); dragOverTerminal(foreign, true);
  assert.deepEqual([over.prevented, over.dataTransfer.dropEffect], [true, 'copy']);
  assert.deepEqual([idle.prevented, idle.dataTransfer.dropEffect], [true, 'none']);
  assert.equal(foreign.prevented, false, 'other drags are left to the browser');
});

test('the drop pastes the path, or says why it cannot', () => {
  const run = (event, ready = true) => {
    const seen = [];
    dropOnTerminal(event, ready, text => seen.push(['paste', text]), text => seen.push(['report', text]));
    return seen;
  };
  const cat = drag([row, 'text/plain'], '/workspace/a cat.png');
  assert.deepEqual(run(cat), [['paste', '/workspace/a cat.png']]);
  assert.deepEqual([cat.prevented, cat.stopped], [true, true]);
  assert.deepEqual(run(drag([row], '/workspace/x'), false), []);
  assert.equal(run(drag([row], '/workspace/a\nb'))[0][0], 'report');
  assert.deepEqual(run(drag(['text/plain'], 'text')), []);
});
