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

// Chrome on Android composites a desynchronized canvas as opaque: the image layer hid the text of the terminal behind black.
// xterm.js dropped the option after addon-image 0.9.0; remove this plugin once a release without it is used.
const synchronizedImageLayer = () => ({
  name: 'xterm-image-layer-synchronized',
  transform(code: string, id: string) {
    if (id.includes('/@xterm/addon-image/') || id.includes('/deps/@xterm_addon-image.js')) {
      return code.replace(/desynchronized:\s*(?:!0|true)/g, 'desynchronized:false');
    }
  },
});

export default defineConfig(() => ({
  // The controller serves the panel from the site root (paths.web); /console serves console.html.
  base: '/',
  // The shared worker imports modules (xterm, the transport): build it as an ES module.
  worker: { format: 'es' as const, plugins: () => [headlessXterm()] },
  plugins: [react(), headlessXterm(), synchronizedImageLayer()],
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
