import assert from 'node:assert/strict';
import test from 'node:test';
import { terminalArgv } from '../src/logic/terminal-argv.ts';

test('a working directory and variables become a shell prefix that keeps the words apart', () => {
  assert.equal(terminalArgv({argv: [], env: {}}), undefined);
  assert.deepEqual(terminalArgv({argv: ['vim', 'a b']}), ['vim', 'a b']);
  assert.deepEqual(terminalArgv({argv: ['ls'], env: {A: '1 2'}}), ['env', 'A=1 2', 'ls']);
  assert.deepEqual(terminalArgv({argv: ['nano', "/w/it's"], cwd: '/w', env: {}}),
    ['/bin/sh', '-c', 'cd -- "$1" || exit; shift; exec "$@"', 'sh', '/w', 'nano', "/w/it's"]);
  assert.deepEqual(terminalArgv({argv: [], cwd: '/w'}), ['/bin/sh', '-c', 'cd -- "$1" || exit; shift; exec "$@"', 'sh', '/w', '/bin/sh', '-l']);
});
