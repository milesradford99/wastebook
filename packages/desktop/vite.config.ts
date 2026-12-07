// Builds the page: src/renderer/index.html and everything it imports, into
// build/. The window loads build/index.html from disk. In development
// (`npm run dev`, see dev.ts) the same config serves the page instead, and the
// window reloads when the page's code changes.
// Editor plugins, workers or wasm that the page needs later are added here.
import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// The dev server only: the page keeps talking to the server it came from (a
// WebSocket), which tells it to reload. 'self' covers ws:// to the same host
// and port. Nothing else is loosened: no inline styles, no eval. The built
// page keeps the CSP in index.html exactly as written.
const devCsp: Plugin = {
  name: 'wastebook-dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) => {
    const csp = /(http-equiv="Content-Security-Policy" content=")([^"]*)"/;
    if (!csp.test(html)) throw new Error('index.html has no CSP meta tag');
    return html.replace(csp, `$1$2; connect-src 'self'"`);
  },
};

export default defineConfig({
  root: here('./src/renderer'),
  base: './', // loaded from file://, so every path must be relative
  build: {
    outDir: here('./build'),
    emptyOutDir: true,
    target: 'es2024', // Electron 45's Chromium; nothing older to support
    sourcemap: true,
    modulePreload: { polyfill: false }, // Chromium has it built in
  },
  server: {
    host: 'localhost', // this machine only
    hmr: { overlay: false }, // its error overlay styles itself inline, which the CSP refuses; errors show in the terminal and the console
  },
  plugins: [devCsp],
  logLevel: 'warn',
});
