import assert from 'node:assert/strict';
import test from 'node:test';
import { filterAccounts, sessionLabel } from '../src/logic/account-logic.ts';

test('sessions read as their browser, marked when current', () => {
  assert.equal(sessionLabel({agent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0', current: true, createdAt: 0}), 'Firefox on Linux (this browser)');
  assert.equal(sessionLabel({agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/605.1', current: false, createdAt: 0}), 'Safari on iOS');
  assert.equal(sessionLabel({agent: null, current: false, createdAt: 0}), 'Unknown browser');
});

test('accounts filter by email or ID', () => {
  const list = [{id: 'a1', email: 'ana@example.test'}, {id: 'b2', email: 'bob@example.test'}];
  assert.deepEqual(filterAccounts(list, 'ANA').map(a => a.id), ['a1']);
  assert.deepEqual(filterAccounts(list, 'b2').map(a => a.id), ['b2']);
  assert.deepEqual(filterAccounts(list, '').length, 2);
});

import { accountsQuery, addPasskey, lastSignIn } from '../src/logic/account-logic.ts';

function fakeServer(first) {
  const calls = [];
  const request = async (method, params = {}) => {
    calls.push([method, params]);
    if (method === 'account.passkeys.add' && !params.challengeId && !params.code) return first;
    if (method === 'account.passkeys.add') return {challengeId: 'reg', options: {kind: 'create'}};
    return {};
  };
  return {calls, request};
}

test('adding a passkey proves the account with an existing passkey first', async () => {
  const srv = fakeServer({confirm: 'passkey', challengeId: 'c1', options: {kind: 'get'}});
  await addPasskey(srv.request, {usePasskey: async o => ({used: o.kind}), askCode: async () => { throw new Error('no code expected'); }, createPasskey: async o => ({made: o.kind}), name: 'Laptop'});
  assert.deepEqual(srv.calls, [
    ['account.passkeys.add', {}],
    ['account.passkeys.add', {challengeId: 'c1', response: {used: 'get'}}],
    ['account.passkeys.register', {challengeId: 'reg', response: {made: 'create'}, name: 'Laptop'}],
  ]);
});

test('an account without passkeys proves itself with an emailed code; no code cancels', async () => {
  const srv = fakeServer({confirm: 'email'});
  await addPasskey(srv.request, {usePasskey: async () => { throw new Error('no passkey expected'); }, askCode: async () => '123456', createPasskey: async () => ({made: true}), name: 'Phone'});
  assert.deepEqual(srv.calls.map(c => c[1]), [{}, {code: '123456'}, {challengeId: 'reg', response: {made: true}, name: 'Phone'}]);
  const none = fakeServer({confirm: 'email'});
  await assert.rejects(addPasskey(none.request, {usePasskey: async () => ({}), askCode: async () => null, createPasskey: async () => ({}), name: 'x'}), e => e.code === 'pappai.cancelled');
  assert.equal(none.calls.length, 1);
});

test('accounts search by a part of the email on the server; last sign-in reads as text', () => {
  assert.deepEqual(accountsQuery('  Ana@Ex '), {email: 'ana@ex'});
  assert.deepEqual(accountsQuery('  '), {});
  assert.equal(lastSignIn(null), 'never signed in');
  assert.match(lastSignIn(Date.UTC(2026, 0, 2, 3, 4)), /2026/);
});
