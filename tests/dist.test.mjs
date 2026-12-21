import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

for (const entry of ['index.html', 'console.html']) {
  test(`${entry} loads its JavaScript and styles from /assets/ at the site root`, async () => {
    const html = await readFile(new URL('dist/' + entry, root), 'utf8');
    const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, url]) => url);
    assert.ok(urls.some(url => url.endsWith('.js')));
    assert.ok(urls.some(url => url.endsWith('.css')));
    for (const url of urls) {
      assert.ok(url.startsWith('/assets/'), 'Unexpected resource URL: ' + url);
      assert.ok((await stat(new URL('dist/assets/' + url.slice('/assets/'.length), root))).isFile());
    }
  });
}
