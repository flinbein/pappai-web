import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_ACCESS, acceptedLease, callLease, canLendAll, grantTargets, leaseKey } from '../src/logic/call-lease.ts';
import { methodStreams, screenBytes, streamKey } from '../src/logic/method-streams.ts';

test('grant rows become one target per path; create lends the folder; the higher mode wins', () => {
  assert.deepEqual(grantTargets([
    {path: '/workspace/in.txt', modes: ['read']},
    {path: '/workspace/in.txt', modes: ['write']},
    {path: '/workspace/out/report.md', modes: ['create']},
    {path: '/workspace/data/', modes: ['read']},
    {path: '/workspace/skip', modes: []},
  ]), [
    {path: '/workspace/in.txt', access: 'RW'},
    {path: '/workspace/out', access: 'RW'},
    {path: '/workspace/data', access: 'R'},
  ]);
});

test('a lease key derives from the caller key that gives access; /tmp paths are absolute keys', async () => {
  assert.deepEqual(leaseKey({path: '/workspace/a/b', access: 'R'}, {origin: '..', key: 'home', root: '/workspace/a'}),
    {origin: '..', key: 'home', path: '/b', access: 'R'});
  assert.deepEqual(leaseKey({path: '/workspace', access: 'RW'}, {origin: '~', key: 'workspace', root: '/workspace'}),
    {origin: '~', key: 'workspace', path: '', access: 'RW'});
  assert.deepEqual(leaseKey({path: '/tmp/x', access: 'R'}), {path: '/tmp/x', access: 'R'});
  assert.throws(() => leaseKey({path: '/etc/passwd', access: 'R'}), /no access/);
  const asked = [];
  const lease = await callLease([{path: '/tmp/in', modes: ['read']}, {path: '/workspace/out/', modes: ['create']}],
    async path => { asked.push(path); return {sources: [{origin: '~', key: 'workspace', root: '/workspace'}]}; });
  assert.deepEqual(asked, ['/workspace/out']);
  assert.deepEqual(lease, {files: {open: [], keys: {call0: {path: '/tmp/in', access: 'R'}, call1: {origin: '~', key: 'workspace', path: '/out', access: 'RW'}}}});
  assert.equal(await callLease([{path: '/x', modes: []}], async () => ({sources: []})), undefined);
});

test('method streams follow the declaration, the mode and the routing', () => {
  const both = {stdin: 'optional', stdout: 'optional', terminal: 'optional'};
  assert.deepEqual(methodStreams(both, 'terminal', {stdin: 'keyboard', stdout: 'screen'}), ['terminal']);
  assert.deepEqual(methodStreams(both, 'pipe', {stdin: 'keyboard', stdout: 'screen'}), ['stdout']);
  assert.deepEqual(methodStreams(both, 'pipe', {stdin: 'file', stdout: 'download'}), ['stdin', 'stdout']);
  assert.deepEqual(methodStreams({stdin: 'required'}, 'pipe', {stdin: 'keyboard', stdout: 'screen'}), ['stdin']);
  assert.deepEqual(methodStreams({terminal: 'required', stdout: 'required'}, 'terminal', {stdin: 'keyboard', stdout: 'screen'}), ['terminal', 'stdout']);
  assert.throws(() => methodStreams({terminal: 'required'}, 'pipe', {stdin: 'keyboard', stdout: 'screen'}), /needs a terminal/);
  assert.throws(() => methodStreams({stdout: 'optional'}, 'terminal', {stdin: 'keyboard', stdout: 'screen'}), /no terminal/);
});

test('pipe output on a screen turns bare LF into CRLF across chunks', () => {
  const dec = b => new TextDecoder().decode(b);
  const a = screenBytes(new TextEncoder().encode('a\nb\r'), false);
  assert.equal(dec(a.bytes), 'a\r\nb\r');
  assert.equal(a.lastCR, true);
  assert.equal(dec(screenBytes(new TextEncoder().encode('\nc'), a.lastCR).bytes), '\nc');
  assert.ok(streamKey().length >= 16);
});

test('File access is offered only by methods that accept a lease, with their description', () => {
  assert.equal(acceptedLease({}), undefined);
  assert.deepEqual(acceptedLease({lease: true}), {});
  assert.deepEqual(acceptedLease({lease: 'The file to send.'}), {hint: 'The file to send.'});
});

test('all permissions are offered to a method that takes a lease, by somebody who has rights of their own', () => {
  const takes = {lease: 'What the agent may use.'}, node = type => ({type});
  assert.deepEqual(ALL_ACCESS, {files: true, rpc: true, exec: true, delegate: 1});
  assert.deepEqual(['user', 'app', 'lease', 'workspace'].map(type => canLendAll(takes, node(type))), [true, true, false, false]);
  assert.deepEqual([canLendAll({}, node('user')), canLendAll({lease: true}, node('user')), canLendAll(takes, undefined), canLendAll(undefined, node('user'))], [false, true, false, false]);
});
