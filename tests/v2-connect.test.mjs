import assert from 'node:assert/strict';
import test from 'node:test';
import { hostLabel } from '../src/logic/connect-logic.ts';

test('the redirect host is what the person must trust', () => {
  assert.equal(hostLabel('127.0.0.1'), 'an application on this computer');
  assert.equal(hostLabel('localhost'), 'an application on this computer');
  assert.equal(hostLabel('[::1]'), 'an application on this computer');
  assert.equal(hostLabel('claude.ai'), 'claude.ai');
});
