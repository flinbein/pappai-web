import {test} from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import {SerializeAddon} from '@xterm/addon-serialize';
import {kittyImages} from '../src/terminal/kitty.ts';
import {marks, placeholder, placeholdersOf, runsOf, zeroWidthMarks} from '../src/terminal/kitty-cells.ts';

const encode = text => new TextEncoder().encode(text), decode = bytes => new TextDecoder().decode(bytes);
function png(width = 2, height = 1, extra = 0) {
  const bytes = Buffer.alloc(24 + extra);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
}
const data = png().toString('base64');
function setup() {
  const w = {changes: [], replies: ''};
  Object.assign(w, kittyImages(c => w.changes.push(c), text => { w.replies += text; }));
  w.text = text => decode(w.feed(encode(text)));
  return w;
}
const show = (id, keys = 'c=24,r=8,p=1') => `\x1b_Ga=T,U=1,q=2,f=100,i=${id},${keys};${data}\x1b\\`;

test('an image leaves the output wherever the frames end, and the rest stays', () => {
  const text = `é\x1b[1ma${show(7)}b\x1b]0;t\x07\x1b_other\x1b\\c`, bytes = encode(text);
  for (let cut = 0; cut <= bytes.length; cut++) {
    const w = setup(), out = Buffer.concat([w.feed(bytes.slice(0, cut)), w.feed(bytes.slice(cut))]);
    assert.equal(decode(out), 'é\x1b[1mab\x1b]0;t\x07\x1b_other\x1b\\c', `cut at ${cut}`);
    assert.deepEqual(w.changes.map(({set}) => [set.id, set.cols, set.rows, set.data.length]), [[7, 24, 8, 24]]);
  }
});

test('an image comes in parts, is placed later and goes away', () => {
  const w = setup(), half = data.slice(0, 16);
  w.text(`\x1b_Ga=t,f=100,i=3,m=1;${half}\x1b\\\x1b_Gm=0;${data.slice(16)}\x1b\\`);
  assert.deepEqual([w.images.get(3).cols, w.replies], [0, '\x1b_Gi=3;OK\x1b\\']);
  w.text('\x1b_Ga=p,U=1,i=3,c=4,r=2,q=2\x1b\\');
  assert.deepEqual([w.images.get(3).cols, w.images.get(3).rows], [4, 2]);
  w.text(show(5) + '\x1b_Ga=d,d=I,i=3\x1b\\');
  assert.deepEqual([...w.images.keys()], [5]);
  w.text('\x1b_Ga=d\x1b\\');
  assert.equal(w.images.size, 0);
  assert.deepEqual(w.changes.slice(-2), [{remove: 3}, {remove: 5}]);
});

test('only a question about placeholders gets an answer', () => {
  const w = setup();
  w.text('\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\');
  assert.equal(w.replies, '');
  w.text('\x1b_Gi=31,U=1,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\');
  assert.equal(w.replies, '\x1b_Gi=31;OK\x1b\\');
});

test('files, other formats, huge and broken images are refused, and the oldest makes room', () => {
  const w = setup(), big = png(10, 10, 6_000_000).toString('base64');
  for (const command of [`a=T,U=1,t=f,f=100,i=1;${data}`, `a=T,U=1,f=24,i=1;${data}`, `a=T,U=1,f=100;${data}`, 'a=T,U=1,f=100,i=1;!!', 'a=T,U=1,f=100,i=1;AAAA',
    `a=T,U=1,f=100,i=1;${png(100_000, 100_000).toString('base64')}`, `a=T,U=1,f=100,i=1;${png(1, 1, 9_000_000).toString('base64')}`]) assert.equal(w.text(`a\x1b_G${command}\x1b\\b`), 'ab');
  assert.equal(w.images.size, 0);
  for (let i = 1; i <= 7; i++) w.text(`\x1b_Ga=T,U=1,q=2,f=100,i=${i},c=1,r=1;${big}\x1b\\`);
  assert.deepEqual([...w.images.keys()], [3, 4, 5, 6, 7]);
  // A command that is cut off by another sequence is no command.
  assert.equal(w.text(`\x1b_Ga=d\x1b[1mx`), '\x1b[1mx');
  assert.equal(w.images.size, 5);
});

const write = (term, text) => new Promise(done => term.write(text, done));
test('cells tell their image and place, also after a snapshot', async () => {
  const term = new headless.Terminal({cols: 20, rows: 3, allowProposedApi: true}), serialize = new SerializeAddon();
  term.loadAddon(serialize);
  await write(term, `ab\x1b[38;2;1;2;3m${placeholder}\u0305\u0305${placeholder}\u0305\u030d${placeholder}${placeholder}\u030d\u0305\x1b[0mz\r\n` +
    `\x1b[38;5;42;48;2;0;0;255m${placeholder}\u030e\u0310\u030d\x1b[0m`);
  const again = new headless.Terminal({cols: 20, rows: 3, allowProposedApi: true});
  await write(again, serialize.serialize());
  for (const t of [term, again]) {
    assert.deepEqual(runsOf(t.buffer.active.getLine(0)), [{x: 2, length: 3, image: 0x010203, row: 0, col: 0, background: undefined}, {x: 5, length: 1, image: 0x010203, row: 1, col: 0, background: undefined}]);
    assert.deepEqual(runsOf(t.buffer.active.getLine(1)), [{x: 0, length: 1, image: 2 ** 24 + 42, row: 2, col: 3, background: 255}]);
    assert.deepEqual(runsOf(t.buffer.active.getLine(2)), []);
  }
});

test('no mark takes a cell of its own, so a wide image stays whole', async () => {
  const cols = marks.size, term = new headless.Terminal({cols, rows: 2, allowProposedApi: true});
  zeroWidthMarks(term);
  await write(term, '\x1b[38;5;42m' + Array.from(marks.keys(), mark => placeholder + '\u0305' + String.fromCodePoint(mark)).join(''));
  assert.deepEqual(runsOf(term.buffer.active.getLine(0)), [{x: 0, length: cols, image: 42, row: 0, col: 0, background: undefined}]);
  assert.equal(placeholdersOf(term.buffer.active.getLine(0).translateToString()), cols);
  assert.equal(placeholdersOf(placeholder + '\u0305|'), 0);
  await write(term, '\x1b[0m\r\n日e\u0301x');
  assert.equal(term.buffer.active.cursorX, 4);
});
