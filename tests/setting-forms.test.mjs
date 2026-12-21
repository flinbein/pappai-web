import assert from 'node:assert/strict';
import test from 'node:test';
import { filesForm, filesValue, keyRows, keySources, parseExclude, rowWarnings, setRow } from '../src/logic/files-form.ts';
import { inheritedRows, overrideValue, parseValue, previewValue, validName, valueText } from '../src/logic/env-form.ts';

const received = [
  {origin: 'team', key: 'home', via: '..', mode: 'RW', root: '/workspace/team', paths: ['/workspace/team'], exclude: false, opened: 'RW', rule: 0},
  {origin: 'team', key: 'home', via: 'group', mode: 'R', root: '/workspace/team', paths: ['/workspace/team'], exclude: true, opened: null, rule: null},
  {origin: '~', key: 'workspace', via: '..', mode: 'R', root: '/workspace', paths: ['/workspace'], exclude: false, opened: null, rule: null},
];

test('the files form reads key rules followed by one default rule and writes them back unchanged', () => {
  const files = {open: [{origin: 'team', key: 'home', action: 'open-r'}, {action: 'open'}], keys: {logs: {path: '/workspace/logs', access: 'R'}}};
  const form = filesForm(files);
  assert.deepEqual(form, {rows: [{origin: 'team', key: 'home', action: 'open-r'}], fallback: 'open', keys: files.keys});
  assert.deepEqual(filesValue(form), files);
  assert.deepEqual(filesValue(filesForm({open: []})), {open: [], keys: {}});
});

test('settings the form cannot express are edited as JSON', () => {
  assert.equal(filesForm({open: [{via: '..', action: 'open'}]}), null);
  assert.equal(filesForm({open: [{action: 'open'}, {origin: 'a', key: 'b', action: 'ignore'}]}), null);
  assert.equal(filesForm({open: [{origin: 'a', key: 'b', action: 'open'}, {origin: 'a', key: 'b', action: 'ignore'}]}), null);
  assert.equal(filesForm({open: [{origin: 'a', action: 'open'}]}), null);
});

test('rows merge channels of one received key and keep rules for keys that are not received', () => {
  const form = filesForm({open: [{origin: 'gone', key: 'old', action: 'open'}, {origin: '~', key: 'workspace', action: 'open'}]});
  const rows = keyRows(form, received);
  assert.deepEqual(rows.map(r => [r.origin, r.key, r.action, !!r.received, r.readOnly, r.exclude]), [
    ['team', 'home', 'default', true, false, true],
    ['~', 'workspace', 'open', true, true, false],
    ['gone', 'old', 'open', false, false, false],
  ]);
  assert.deepEqual(rowWarnings(rows), ['Key workspace is received read-only; Read & Write gives read-only access.']);
});

test('changing a row keeps its place, Default removes the rule, a new rule goes last', () => {
  const form = filesForm({open: [{origin: 'a', key: 'x', action: 'open'}, {origin: 'b', key: 'y', action: 'open'}]});
  assert.deepEqual(setRow(form, 'a', 'x', 'ignore').rows.map(r => r.key + r.action), ['xignore', 'yopen']);
  assert.deepEqual(setRow(form, 'a', 'x', 'default').rows.map(r => r.key), ['y']);
  assert.deepEqual(setRow(form, 'c', 'z', 'open-r').rows.map(r => r.key), ['x', 'y', 'z']);
});

test('own keys derive from opened received keys, named by origin as the setting writes it', () => {
  assert.deepEqual(keySources('me', 'team', received), [{origin: '..', key: 'home', label: 'home (parent)', root: '/workspace/team'}]);
  assert.deepEqual(parseExclude(' /a\n\n/b \n'), ['/a', '/b']);
});

test('environment values round-trip between parts and editor text', () => {
  const parts = [{$: 'env.PATH'}, ':/opt/bin:', {$key: 'home'}, '/x', {$key: 'data', origin: '..'}];
  const text = valueText(parts);
  assert.equal(text, '{{env.PATH}}:/opt/bin:{{key:home}}/x{{key:data@..}}');
  assert.deepEqual(parseValue(text), parts);
  assert.equal(parseValue('plain'), 'plain');
  assert.equal(valueText(null), '');
});

test('the environment preview fills parent references and reports missing ones', () => {
  assert.deepEqual(previewValue([{$: 'env.PATH'}, ':', {$: 'env.NOPE'}, {$key: 'home'}], {PATH: '/bin'}), {text: '/bin:‹home›', missing: ['NOPE']});
  assert.deepEqual(inheritedRows({inherit: true, vars: {HOME: '/h'}}, {HOME: '/w', PATH: '/bin'}), [{name: 'PATH', value: '/bin'}]);
  assert.deepEqual(inheritedRows({inherit: false}, {PATH: '/bin'}), []);
  assert.deepEqual(overrideValue('PATH'), [{$: 'env.PATH'}]);
  assert.equal(validName('PAPPAI_X'), false);
  assert.equal(validName('MY_VAR1'), true);
  assert.equal(validName('1X'), false);
});
