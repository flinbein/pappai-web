import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSize, parseSize, sizeUnits, limitsValue, limitsForm } from '../src/logic/size-units.ts';

test('a stored size shows in the largest unit that keeps at most 2 decimals and the same bytes', () => {
  assert.deepEqual(formatSize(10957619), {text: '10.45', unit: 'MiB'});
  assert.deepEqual(formatSize(1536), {text: '1.5', unit: 'KiB'});
  assert.deepEqual(formatSize(1000), {text: '1000', unit: 'B'});
  assert.deepEqual(formatSize(1048576), {text: '1', unit: 'MiB'});
  assert.deepEqual(formatSize(1073741824), {text: '1', unit: 'GiB'});
  assert.deepEqual(formatSize(1099511627776 * 3), {text: '3', unit: 'TiB'});
  assert.deepEqual(formatSize(0), {text: '0', unit: 'B'});
  // 1048577 B is 1024.00 KiB after rounding, which converts back to 1048576: only B keeps the bytes.
  assert.deepEqual(formatSize(1048577), {text: '1048577', unit: 'B'});
  assert.deepEqual(formatSize(536870912), {text: '0.5', unit: 'GiB'});
});

test('the rule round-trips: what is shown parses back to the stored bytes', () => {
  for (const bytes of [1, 1023, 1024, 1536, 10957619, 1048576, 1048577, 5368709120, 123456789, 999999999999]) {
    const {text, unit} = formatSize(bytes);
    assert.equal(parseSize(text, unit), bytes, `${bytes} → ${text} ${unit}`);
  }
});

test('input is rounded to 2 decimals in its unit and converted to whole bytes; empty is no limit', () => {
  assert.equal(parseSize('10.45', 'MiB'), 10957619);
  assert.equal(parseSize('1.999', 'KiB'), 2048);
  assert.equal(parseSize('1.234', 'KiB'), 1260);
  assert.equal(parseSize(' 512 ', 'MiB'), 536870912);
  assert.equal(parseSize('', 'MiB'), null);
  assert.equal(parseSize('  ', 'GiB'), null);
  assert.ok(Number.isNaN(parseSize('abc', 'MiB')));
  assert.ok(Number.isNaN(parseSize('-1', 'MiB')));
  assert.deepEqual(sizeUnits, ['B', 'KiB', 'MiB', 'GiB', 'TiB']);
});

test('the limits form reads stored numbers and writes only the fields that are set, with clear errors', () => {
  const form = limitsForm({memory: 536870912, cpu: 1.5, processes: 64});
  assert.deepEqual(form, {memory: {text: '0.5', unit: 'GiB'}, tmp: {text: '', unit: 'MiB'}, cpu: '1.5', processes: '64'});
  assert.deepEqual(limitsValue(form), {ok: true, value: {memory: 536870912, cpu: 1.5, processes: 64}});
  assert.deepEqual(limitsValue({...form, tmp: {text: '512', unit: 'KiB'}}), {ok: false, errors: {tmp: 'At least 1 MiB.'}});
  assert.deepEqual(limitsValue({...form, cpu: '0'}), {ok: false, errors: {cpu: 'Enter a number of cores above 0.'}});
  assert.deepEqual(limitsValue({...form, processes: '2.5'}), {ok: false, errors: {processes: 'Enter a whole number of at least 1.'}});
  assert.deepEqual(limitsValue(limitsForm({})), {ok: true, value: {}});
});
