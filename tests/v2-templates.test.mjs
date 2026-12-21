import assert from 'node:assert/strict';
import test from 'node:test';
import { homeKey, leaseTemplate, nodeTemplate, slug, teamTemplate } from '../src/logic/templates.ts';

const READ_ONLY = [{node: '~/**', methods: true, readOnly: true, events: true, discover: true}];

test('TEAM templates follow the table of spec 13.4', () => {
  assert.deepEqual(teamTemplate('full'), {permissions: null, files: {open: [{action: 'open'}]}});
  assert.deepEqual(teamTemplate('readOnly'), {permissions: READ_ONLY, files: {open: [{action: 'open-r'}]}});
  assert.deepEqual(teamTemplate('isolated'), {permissions: [], files: {open: []}});
  const home = {origin: '~', key: 'workspace', path: '/teams/sales'};
  assert.deepEqual(teamTemplate('localAdmin', home), {
    permissions: [{node: './**', methods: true, events: true, discover: true, checkPermissions: true, lease: true, network: true, http: true}, {node: '~/**', membership: true}],
    files: {open: [], keys: {home: {...home, access: 'RW'}}},
    env: {inherit: true, vars: {HOME: [{$key: 'home'}]}},
  });
});

test('APP and USER, and LEASE templates', () => {
  assert.deepEqual(nodeTemplate('full'), {permissions: null, files: {open: [{action: 'open'}]}});
  assert.deepEqual(nodeTemplate('readOnly'), {permissions: READ_ONLY, files: {open: [{action: 'open-r'}]}});
  assert.deepEqual(nodeTemplate('isolated'), {permissions: [], files: {open: []}});
  assert.deepEqual(leaseTemplate('full'), {rpc: true, files: true, exec: true});
  assert.deepEqual(leaseTemplate('readOnly'), {rpc: READ_ONLY, files: {open: [{action: 'open-r'}]}});
  assert.deepEqual(leaseTemplate('isolated'), {});
});

test('the home key derives from the parent\'s open key with the deepest root', () => {
  const opened = [
    {origin: '~', key: 'workspace', root: '/workspace'},
    {origin: 'T', key: 'shared', root: '/workspace/teams'},
  ];
  assert.deepEqual(homeKey('T', opened, '/workspace/teams/sales'), {origin: '..', key: 'shared', path: '/sales'});
  assert.deepEqual(homeKey('X', opened, '/workspace/other'), {origin: '~', key: 'workspace', path: '/other'});
  assert.equal(homeKey('X', opened, '/elsewhere'), null);
  assert.equal(slug('Sales Team #1'), 'sales-team-1');
});

test('a key\'s root: the one the controller gives, else the common folder of its paths', async () => {
  const {keyRoot} = await import('../src/logic/templates.ts');
  assert.equal(keyRoot({root: '/w', paths: ['/w/a']}), '/w');
  assert.equal(keyRoot({paths: ['/w/a', '/w/b/c']}), '/w');
  assert.equal(keyRoot({paths: ['/w/a/x', '/w/a']}), '/w/a');
  assert.equal(keyRoot({paths: ['/a', '/b']}), '/');
  assert.equal(keyRoot({paths: []}), null);
});
