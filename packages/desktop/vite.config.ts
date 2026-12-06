// Builds the page: src/renderer/index.html and everything it imports, into
// build/. The window loads build/index.html from disk (no dev server yet).
// Editor plugins, workers or wasm that the page needs later are added here.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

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
  logLevel: 'warn',
});
