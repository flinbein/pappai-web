import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';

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

test('the image layer of the terminal is not a desynchronized canvas, which Android draws as opaque black', async () => {
  const assets = new URL('dist/assets/', root);
  let layers = 0;
  for (const name of (await readdir(assets)).filter(name => name.endsWith('.js'))) {
    const code = await readFile(new URL(name, assets), 'utf8');
    for (const {index} of code.matchAll(/xterm-image-layer/g)) {
      layers++;
      assert.doesNotMatch(code.slice(index, index + 400), /desynchronized:\s*(?:!0|true)/, name);
    }
  }
  assert.ok(layers, 'The image layer is not in the build');
});
