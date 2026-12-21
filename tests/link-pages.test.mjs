import assert from 'node:assert/strict';
import test from 'node:test';
import { leaveNotice, passkeyName, takeNotice, takeToken, tokenReader } from '../src/logic/link-pages.ts';

test('a link token is taken from the address and removed from it', () => {
  const token = 'A'.repeat(43);
  assert.deepEqual(takeToken(`http://x/enroll?token=${token}&a=1#h`), {token, clean: '/enroll?a=1#h'});
  assert.deepEqual(takeToken('http://x/enroll?token=bad!'), {token: null, clean: '/enroll'});
  assert.deepEqual(takeToken('http://x/enroll'), {token: null, clean: '/enroll'});
});

test('the sign-in notice is read once', () => {
  const map = new Map();
  const store = {getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k)};
  leaveNotice(store, 'Passkey created — sign in with it');
  assert.equal(takeNotice(store), 'Passkey created — sign in with it');
  assert.equal(takeNotice(store), '');
});

test('a passkey is named after the browser and system', () => {
  assert.equal(passkeyName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'), 'Chrome on Windows');
  assert.equal(passkeyName(''), 'Browser');
});

test('a link page reads its token once, even when it renders again from scratch', () => {
  const token = 'B'.repeat(43);
  let href = `http://x/enroll?token=${token}`;
  const replaced = [];
  const read = tokenReader();
  const replace = clean => { replaced.push(clean); href = 'http://x' + clean; };
  assert.equal(read(() => href, replace), token);
  assert.equal(read(() => href, replace), token);
  assert.deepEqual(replaced, ['/enroll']);
});
