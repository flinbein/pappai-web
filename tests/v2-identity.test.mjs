import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseIdentity, elevationLeft } from '../src/logic/identity.ts';

test('the identity of a tab: sessionStorage, then localStorage, then the only user, otherwise a choice', () => {
  const users = ['u1', 'u2'];
  assert.equal(chooseIdentity({users, leases: [], tab: 'u2', last: 'u1'}), 'u2');
  assert.equal(chooseIdentity({users, leases: [], tab: 'gone', last: 'u1'}), 'u1');
  assert.equal(chooseIdentity({users, leases: ['L'], tab: 'L', last: null}), 'L', 'a lease held by the account');
  assert.equal(chooseIdentity({users: ['only'], leases: [], tab: null, last: null}), 'only');
  assert.equal(chooseIdentity({users, leases: [], tab: null, last: null}), null);
  assert.equal(chooseIdentity({users: [], leases: [], tab: null, last: null}), null);
  assert.equal(chooseIdentity({users, leases: [], tab: '~', last: null}), null, 'the owner identity is never restored');
});

test('elevation time left', () => {
  assert.equal(elevationLeft({idleUntil: 1000 + 61_000}, 1000), 61);
  assert.equal(elevationLeft({idleUntil: 500}, 1000), 0);
  assert.equal(elevationLeft(null, 1000), 0);
});

import { activeLeaseIds, identityKind, switcherChoices, touchElevation } from '../src/logic/identity.ts';

test('the switcher lists each USER with the leases it holds; inactive ones carry a readable reason', () => {
  const users = [{id: 'u1', name: 'Ana'}, {id: 'u2', name: 'Bob'}];
  const leases = [
    {id: 'L1', name: 'Build', lessor: 'A', lessorName: 'CI', holder: 'u2', active: true},
    {id: 'L2', name: 'Docs', lessor: 'A', lessorName: 'CI', holder: 'u1', active: false, reason: 'lessorStopped'},
    {id: 'L3', name: 'Old', lessor: 'B', lessorName: null, holder: 'u1', active: false, reason: 'suspended'},
    {id: 'L4', name: 'Far', lessor: 'C', lessorName: 'X', holder: 'u1', active: false, reason: 'lessorUnavailable'},
  ];
  assert.deepEqual(switcherChoices(users, leases), [
    {id: 'u1', name: 'Ana'},
    {id: 'L2', name: 'Docs', lease: {of: 'u1', lessorName: 'CI', active: false, reason: 'lessor stopped'}},
    {id: 'L3', name: 'Old', lease: {of: 'u1', lessorName: null, active: false, reason: 'suspended'}},
    {id: 'L4', name: 'Far', lease: {of: 'u1', lessorName: 'X', active: false, reason: 'lessor unavailable'}},
    {id: 'u2', name: 'Bob'},
    {id: 'L1', name: 'Build', lease: {of: 'u2', lessorName: 'CI', active: true}},
  ]);
});

test('a stored lease is restored only while the session lists it as active', () => {
  const held = [{id: 'L1', name: 'A', lessor: 'x', lessorName: 'X', holder: 'u1', active: true},
    {id: 'L2', name: 'B', lessor: 'x', lessorName: 'X', holder: 'u1', active: false, reason: 'suspended'}];
  assert.deepEqual(activeLeaseIds(held), ['L1']);
  assert.equal(chooseIdentity({users: ['u1', 'u2'], leases: activeLeaseIds(held), tab: 'L1', last: null}), 'L1');
  assert.equal(chooseIdentity({users: ['u1', 'u2'], leases: activeLeaseIds(held), tab: 'L2', last: null}), null);
  assert.equal(chooseIdentity({users: ['u1', 'u2'], leases: activeLeaseIds(held), tab: 'L3', last: 'u2'}), 'u2');
});

test('the kind of identity: owner, one of the USERs, or a lease', () => {
  assert.equal(identityKind('~', ['u1']), 'owner');
  assert.equal(identityKind('u1', ['u1']), 'user');
  assert.equal(identityKind('L1', ['u1']), 'lease');
});

test('a request extends the elevation to 15 idle minutes; small steps keep the same object', () => {
  const e = {elevation: 't', idleUntil: 1000};
  assert.deepEqual(touchElevation(e, 60_000), {elevation: 't', idleUntil: 60_000 + 15 * 60_000});
  const fresh = {elevation: 't', idleUntil: 60_000 + 15 * 60_000};
  assert.equal(touchElevation(fresh, 62_000), fresh, 'under 5 s of change: no new state');
  assert.equal(touchElevation(null, 1), null);
});

import { stoppedNotice, usableUsers } from '../src/logic/identity.ts';

test('stopped and broken USERs are listed grey and cannot be chosen; so are the leases they hold', () => {
  const users = [{id: 'u1', name: 'Ana', status: 'running'}, {id: 'u2', name: 'Bob', status: 'stopped'}, {id: 'u3', name: 'Cy', status: 'error'}];
  const leases = [{id: 'L1', name: 'Build', lessor: 'A', lessorName: 'CI', holder: 'u2', holderStatus: 'stopped', active: true}];
  assert.deepEqual(switcherChoices(users, leases), [
    {id: 'u1', name: 'Ana'},
    {id: 'u2', name: 'Bob', inactive: 'stopped'},
    {id: 'L1', name: 'Build', lease: {of: 'u2', lessorName: 'CI', active: false, reason: 'holder stopped'}},
    {id: 'u3', name: 'Cy', inactive: 'error'},
  ]);
  assert.deepEqual(usableUsers(users), ['u1']);
  assert.deepEqual(activeLeaseIds(leases), []);
  assert.equal(chooseIdentity({users: usableUsers(users), leases: [], tab: 'u2', last: null}), 'u1');
  assert.equal(stoppedNotice('stopped'), 'This user was stopped.');
  assert.equal(stoppedNotice('error'), 'This user is in error.');
  assert.equal(stoppedNotice('running'), null);
});
