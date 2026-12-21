import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// xterm 6 probes window for requestIdleCallback even in its headless build, which runs in the shared worker.
const headlessXterm = () => ({
  name: 'headless-xterm-worker-global',
  transform(code: string, id: string) {
    if ((id.includes('/@xterm/headless/') || id.includes('/deps/@xterm_headless.js')) && code.includes('in window')) {
      return code.replaceAll('in window','in globalThis');
    }
  },
});

export default defineConfig(() => ({
  // The controller serves the panel from the site root (paths.web); /console serves console.html.
  base: '/',
  // The shared worker imports modules (xterm, the transport): build it as an ES module.
  worker: { format: 'es' as const, plugins: () => [headlessXterm()] },
  plugins: [react(), headlessXterm()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/': { target: 'http://127.0.0.1:3000', changeOrigin: false, ws: true },
      '^/(oauth|\.well-known)/': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
  build: {
    license: true,
    target: 'chrome140',
    rolldownOptions: {
      input: {main:'index.html', console:'console.html'},
    },
  },
}));
