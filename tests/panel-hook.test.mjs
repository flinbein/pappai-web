import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer } from 'vite';

const chrome = [process.env.PAPPAI_CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));

for (const [fixture, title, reducedMotion] of [
  ['transfer','SharedWorker finishes binary input and output after the initiating frame closes'],
  ['chat','Chat reconciles queued sends, reads paged history and preserves the reading position'],
  ['hook', 'React event hook orders registration before effects, updates callbacks and cleans up'],
  ['cli', 'Terminal drawer keeps the workspace, CLI forms, file tree and shell sessions available'],
  ['cli', 'Terminal tree status indicators respect reduced motion', true],
  ['drawer-mobile','Two-finger terminal swipes reveal the tree and the original form'],
  ['runner', 'Workspace runner preparation survives navigation and retries registration without reinstalling'],
  ['app-desktop','Desktop Custom JSON keeps the manifest editor mounted while switching the workspace theme'],
  ['app-template','Manifest preview, hidden values, secret references, file listing and staged option changes'],
  ['catalog', 'Feature tree, mobile navigation, interface versions and TEAM permission modes'],
  ['overview', 'Overview reads independently and the rename dialog supports touch'],
  ['tree', 'Tree actions, membership targets, USER recovery email and force deletion'],
  ['files', 'Files tree selection, conflict resolution and terminal input drops'],
  ['auth', 'Passkey sign-in, email recovery and one-time registration links'],
]) test(title, {
  skip: chrome ? false : 'Set PAPPAI_CHROME_BIN to run this Chromium test',
}, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'pappai-hook-'));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 5 }));
  const finished = Promise.withResolvers();
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
    cacheDir: join(temp, 'vite'), logLevel: 'error',
    plugins: [{name: 'fixture-completion', configureServer(server) {
      if (fixture === 'chat') {
        server.middlewares.use('/api/session', (_req,res) => {
          res.setHeader('Content-Type','application/json'); res.end('{"user":"user"}');
        });
        server.middlewares.use('/tests/chat.html', (_req,res,next) => {
          res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'");
          next();
        });
        server.middlewares.use('/files/workspace/blue%20die.png', (_req,res) => {
          res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment','X-Content-Type-Options':'nosniff'});
          res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=','base64'));
        });
        server.middlewares.use('/files/workspace/missing.png', (_req,res) => res.writeHead(404).end());
      }
      if (fixture === 'app-desktop') {
        const dist=new URL('../dist/',import.meta.url);
        server.middlewares.use(async (req,res,next)=>{
          if(req.url==='/built-panel') {res.setHeader('Content-Type','text/html');res.end(await readFile(new URL('index.html',dist)));return;}
          const file=req.url?.match(/^\/_web\/[\w.+-]+\/assets\/([\w.-]+)$/)?.[1];
          if(!file) return next();
          const types={js:'text/javascript',css:'text/css',ttf:'font/ttf'};
          res.setHeader('Content-Type',types[file.split('.').at(-1)] || 'application/octet-stream');
          res.end(await readFile(new URL('assets/'+file,dist)));
        });
      }
      if (fixture === 'transfer') {
        const uploaded = Promise.withResolvers();
        server.middlewares.use('/api/streams/1234/stdin', async (req,res) => {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          uploaded.resolve(Buffer.concat(chunks)); res.writeHead(204).end();
        });
        server.middlewares.use('/api/streams/1234/stdout', async (_req,res) => res.end(await uploaded.promise));
      }
      server.middlewares.use('/test-pending', (_req, res) => {
        void finished.promise.then(() => { res.writeHead(204); res.end(); });
      });
      server.middlewares.use('/test-finished', (_req, res) => {
        finished.resolve(); res.writeHead(204); res.end();
      });
    }}],
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  t.after(() => server.close());
  await server.listen();
  const { port } = server.httpServer.address();
  const { stdout } = await promisify(execFile)(chrome, [
    '--headless', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    '--no-default-browser-check', '--user-data-dir=' + join(temp, 'chrome'),
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    ...(reducedMotion ? ['--force-prefers-reduced-motion=reduce'] : []),
    ...(['catalog','app-template','tree','drawer-mobile'].includes(fixture) ? ['--window-size=390,760'] : []),
    '--dump-dom', 'http://127.0.0.1:' + port + '/tests/' + (fixture==='app-desktop'?'app-template':fixture==='drawer-mobile'?'cli':fixture) + '.html' + (reducedMotion ? '?reduced' : fixture==='app-desktop'?'?desktop':fixture==='drawer-mobile'?'?mobile':''),
  ], { windowsHide: true, timeout: 45000 });
  assert.equal(stdout.match(/<output>([\s\S]*?)<\/output>/)?.[1], 'pass');
});
