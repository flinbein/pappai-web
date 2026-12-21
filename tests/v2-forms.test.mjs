import assert from 'node:assert/strict';
import test from 'node:test';
import { RpcError } from '../src/panel/transport.ts';
import { describeWarning, errorText, parseJson, saveVersioned, tabsFor } from '../src/logic/forms.ts';

test('JSON fields parse without loss or report where they fail', () => {
  const rules = [{node: './**', methods: {'x.*': {properties: {a: {const: 1}}}}}, {network: true}];
  assert.deepEqual(parseJson(JSON.stringify(rules, null, 2)), {ok: true, value: rules});
  const bad = parseJson('{"a": }');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /JSON/);
});

test('saving passes baseVersion and explains a conflict', async () => {
  const calls = [];
  const conn = {call: async (node, method, input) => { calls.push([node, method, input]); if (input.baseVersion === 3) throw new RpcError('The value changed since it was read', 'pappai.conflict'); return {version: input.baseVersion + 1}; }};
  assert.deepEqual(await saveVersioned(conn, 'n', 'permissions', null, 1), {version: 2});
  assert.deepEqual(calls[0], ['n', '$.permissions.set', {permissions: null, baseVersion: 1}]);
  await assert.rejects(saveVersioned(conn, 'n', 'files', {open: []}, 3), e => errorText(e) === 'Changed elsewhere. Reload to see the current value.');
  assert.equal(errorText(new RpcError('Not allowed to call $.files.set on n', 'pappai.permission_denied')), 'Not allowed to call $.files.set on n');
});

test('tabs follow the methods the node offers; warnings read as text', () => {
  const methods = {'$.node.get': {}, '$.permissions.get': {}, '$.files.get': {}, '$.files.state': {}, '$.members.get': {}, '$.app.get': {}};
  assert.deepEqual(tabsFor(methods), ['overview', 'access', 'files', 'members', 'app']);
  assert.deepEqual(tabsFor({'$.node.get': {}, '$.lease.get': {}, '$.permissions.get': {}}), ['overview', 'access', 'lease']);
  assert.equal(describeWarning({code: 'source_missing', key: 'home'}), 'Key home has no source: its origin does not pass it on.');
  assert.equal(describeWarning({code: 'exclude_overridden', key: 'data', path: '/w/secret'}), 'The exclusion /w/secret of data is opened by another key.');
});

import { editorReducer, menuActions, nodeRef, suggestNodes } from '../src/logic/forms.ts';

test('the workspace has no Limits tab', () => {
  assert.deepEqual(tabsFor({'$.node.get': {}, '$.limits.get': {}}, '~'), ['overview']);
  assert.deepEqual(tabsFor({'$.node.get': {}, '$.limits.get': {}}, 'T'), ['overview', 'limits']);
});

test('a JSON setting: a remote change replaces an unedited text, but only warns over unsaved edits', () => {
  let s = editorReducer(undefined, {type: 'loaded', text: 'A', version: 1});
  assert.deepEqual(s, {text: 'A', base: 'A', version: 1, stale: false});
  s = editorReducer(s, {type: 'loaded', text: 'B', version: 2});
  assert.deepEqual(s, {text: 'B', base: 'B', version: 2, stale: false}, 'unedited: follows the change');
  s = editorReducer(s, {type: 'edit', text: 'mine'});
  s = editorReducer(s, {type: 'loaded', text: 'B', version: 2});
  assert.equal(s.stale, false, 'the same version again is no change');
  s = editorReducer(s, {type: 'loaded', text: 'C', version: 3});
  assert.deepEqual(s, {text: 'mine', base: 'B', version: 2, stale: true}, 'edits stay, the save keeps the old baseVersion and conflicts');
  s = editorReducer(s, {type: 'reload', text: 'C', version: 3});
  assert.deepEqual(s, {text: 'C', base: 'C', version: 3, stale: false});
});

test('a node is shown by its name when visible, otherwise by its ID', () => {
  const nodes = new Map([['u1', {id: 'u1', name: 'Ana', type: 'user'}]]);
  assert.deepEqual(nodeRef('u1', nodes), {id: 'u1', name: 'Ana', visible: true});
  assert.deepEqual(nodeRef('zz', nodes), {id: 'zz', name: 'zz', visible: false});
});

test('Members search suggests visible nodes by name or ID, without current members', () => {
  const nodes = [{id: 'a1', name: 'Ana', type: 'user'}, {id: 'b2', name: 'Bob', type: 'user'}, {id: 'ca', name: 'Cassandra', type: 'app'}, {id: 'T', name: 'Team', type: 'team'}];
  assert.deepEqual(suggestNodes(nodes, 'an', ['b2']).map(n => n.id), ['a1', 'ca']);
  assert.deepEqual(suggestNodes(nodes, 'b2', []).map(n => n.id), ['b2']);
  assert.deepEqual(suggestNodes(nodes, 'an', ['a1']).map(n => n.id), ['ca']);
  assert.deepEqual(suggestNodes(nodes, '', []), []);
});

test('context menu items and the permission each needs', () => {
  const team = {id: 'T', type: 'team', name: 'T'};
  assert.deepEqual(menuActions(team, {identity: 'u1', owner: false}).map(a => [a.label, a.check?.method ?? a.check?.type ?? null]),
    [['New team', '$.new.team'], ['New app', '$.new.app'], ['New user', '$.new.user'], ['Open', null], ['Delete', '$.node.delete']]);
  assert.deepEqual(menuActions(team, {identity: 'u1', owner: false})[0].check, {type: 'call', node: 'T/+', method: '$.new.team'});
  const user = {id: 'u1', type: 'user', name: 'me'};
  assert.deepEqual(menuActions(user, {identity: 'u1', owner: false}).map(a => [a.label, a.check ? 'check' : null]),
    [['New lease', null], ['Open', null], ['Delete', 'check']], 'a lessor may always lend');
  assert.deepEqual(menuActions({id: '~', type: 'workspace', name: 'W'}, {identity: '~', owner: true}).map(a => a.label), ['New team', 'New app', 'New user', 'Open']);
  assert.ok(menuActions(user, {identity: '~', owner: true}).some(a => a.label === 'Act as this node'));
});
