import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleInput, leaseSummary } from '../src/logic/app-logic.ts';

test('a method input form starts from its schema', () => {
  assert.deepEqual(exampleInput(undefined), {});
  assert.deepEqual(exampleInput({type: 'object', properties: {text: {type: 'string'}, count: {type: 'integer', default: 3}, flag: {type: 'boolean'}, tags: {type: 'array'}, opt: {type: 'string'}}, required: ['text', 'count', 'flag', 'tags']}),
    {text: '', count: 3, flag: false, tags: []});
  assert.deepEqual(exampleInput({type: 'object', properties: {mode: {enum: ['a', 'b']}, inner: {type: 'object', properties: {x: {const: 1}}, required: ['x']}}, required: ['mode', 'inner']}),
    {mode: 'a', inner: {x: 1}});
});

test('a lease reads as one line', () => {
  assert.equal(leaseSummary({to: ['u1', 'u2'], exec: true, delegate: false, expires: null, bind: null, suspended: false, tmp: true}),
    'Held by u1, u2 · runs processes · lends the whole /tmp');
  assert.equal(leaseSummary({to: ['u1'], exec: {network: false}, delegate: 1, expires: '2027-01-01T00:00:00.000Z', bind: 'app', suspended: true, tmp: false}),
    'Held by u1 · runs processes without network · holders may add holders (depth 1) · expires 2027-01-01T00:00:00.000Z · ends when the app stops · suspended');
});

test('expiry round-trips through a local datetime input', async () => {
  const {toLocalInput, fromLocalInput} = await import('../src/logic/app-logic.ts');
  const iso = '2027-01-01T12:30:00.000Z';
  assert.equal(fromLocalInput(toLocalInput(iso)), iso);
  assert.equal(toLocalInput(null), '');
  assert.equal(fromLocalInput(''), null);
});

test('the lease form sends only what changed', async () => {
  const {leaseChanges, toLocalInput} = await import('../src/logic/app-logic.ts');
  const l = {to: ['u1'], exec: true, delegate: false, expires: '2027-01-01T12:30:00.000Z', bind: null, suspended: false, tmp: false};
  assert.deepEqual(leaseChanges(l, {exec: true, delegate: false, expires: toLocalInput(l.expires)}), {});
  assert.deepEqual(leaseChanges(l, {exec: true, delegate: false, expires: ''}), {expires: null});
  assert.deepEqual(leaseChanges(l, {exec: {network: false}, delegate: 2, expires: toLocalInput(l.expires)}), {exec: {network: false}, delegate: 2});
  assert.deepEqual(leaseChanges({...l, exec: null}, {exec: false, delegate: false, expires: toLocalInput(l.expires)}), {}, 'no processes: null and false alike');
});
