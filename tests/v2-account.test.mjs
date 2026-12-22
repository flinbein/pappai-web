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

import { accountsQuery, addPasskey, changeEmail, deletePasskey, lastSignIn } from '../src/logic/account-logic.ts';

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
  const result = await addPasskey(srv.request, {usePasskey: async o => ({used: o.kind}), createPasskey: async o => ({made: o.kind}), name: 'Laptop'});
  assert.equal(result, 'added');
  assert.deepEqual(srv.calls, [
    ['account.passkeys.add', {}],
    ['account.passkeys.add', {challengeId: 'c1', response: {used: 'get'}}],
    ['account.passkeys.register', {challengeId: 'reg', response: {made: 'create'}, name: 'Laptop'}],
  ]);
});

test('an account without passkeys gets an enroll link by email instead (no passkey is created here)', async () => {
  const srv = fakeServer({confirm: 'email'});
  const result = await addPasskey(srv.request, {usePasskey: async () => { throw new Error('no passkey expected'); }, createPasskey: async () => { throw new Error('no passkey expected'); }, name: 'Phone'});
  assert.equal(result, 'emailed');
  assert.deepEqual(srv.calls, [['account.passkeys.add', {}]]);
});

test('accounts search by a part of the email on the server; last sign-in reads as text', () => {
  assert.deepEqual(accountsQuery('  Ana@Ex '), {email: 'ana@ex'});
  assert.deepEqual(accountsQuery('  '), {});
  assert.equal(lastSignIn(null), 'never signed in');
  assert.match(lastSignIn(Date.UTC(2026, 0, 2, 3, 4)), /2026/);
});

// A fake controller for the two-step account methods: the first call asks for a passkey, the second carries it.
function confirming(final) {
  const calls = [];
  return {calls, request: async (method, params) => {
    calls.push([method, params]);
    return params.challengeId ? final : {confirm: 'passkey', challengeId: 'c1', options: {kind: 'get'}};
  }};
}

test('an email change confirms a passkey first, then sends the link', async () => {
  const srv = confirming({sent: true});
  assert.equal(await changeEmail(srv.request, 'new@x.test', async o => ({used: o.kind})), 'sent');
  assert.deepEqual(srv.calls, [['account.email.change', {email: 'new@x.test'}],
    ['account.email.change', {email: 'new@x.test', challengeId: 'c1', response: {used: 'get'}}]]);
});

test('an account without passkeys cannot change its email: an enroll link went out instead', async () => {
  const request = async () => ({confirm: 'email'});
  assert.equal(await changeEmail(request, 'new@x.test', async () => { throw new Error('no passkey expected'); }), 'enroll');
});

test('deleting a passkey confirms with a passkey', async () => {
  const srv = confirming({});
  await deletePasskey(srv.request, 'k1', async o => ({used: o.kind}));
  assert.deepEqual(srv.calls, [['account.passkeys.delete', {id: 'k1'}],
    ['account.passkeys.delete', {id: 'k1', challengeId: 'c1', response: {used: 'get'}}]]);
});
