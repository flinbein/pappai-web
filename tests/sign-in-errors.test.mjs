import assert from 'node:assert/strict';
import test from 'node:test';
import { signIn } from '../src/panel/auth.ts';

test('a refused sign-in (too many from this address) rejects with the controller\'s message', async () => {
  const message = 'Too many sign-ins from your address. Try again in a few minutes';
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({code: 'pappai.failed', message}), {status: 503, headers: {'content-type': 'application/json'}});
  try { await assert.rejects(signIn(), {message}); }
  finally { globalThis.fetch = original; }
});
