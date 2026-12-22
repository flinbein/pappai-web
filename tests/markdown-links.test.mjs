import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceFileUrl } from '../src/logic/markdown-links.ts';

test('a /workspace path in a document opens through the file API as the tab\'s identity', () => {
  const key = {identity: 'u1'};
  assert.equal(workspaceFileUrl('/workspace/docs/a%20b.png', key), '/api/files/workspace/docs/a%20b.png?as=u1');
  assert.equal(workspaceFileUrl('/workspace/r.md', {identity: '~', elevation: 'e1'}), '/api/files/workspace/r.md?as=~&elevation=e1');
});

test('other targets and unsafe paths are not file URLs', () => {
  const key = {identity: 'u1'};
  for (const src of ['https://x.test/a.png', '/workspacex/a', '/workspace/../etc/passwd', '/workspace/a?x=1', '/workspace/', 'relative.png', undefined])
    assert.equal(workspaceFileUrl(src, key), undefined, String(src));
  assert.equal(workspaceFileUrl('/workspace/a.png', undefined), undefined, 'no connection, no URL');
});
