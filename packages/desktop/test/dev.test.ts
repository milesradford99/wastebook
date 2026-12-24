import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDevUrl } from '../src/dev-url.ts';

const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
const html = fileURLToPath(new URL('../src/renderer/index.html', import.meta.url));
// Step 18c adds images, and only from the app's own wb-file: scheme (app.ts answers it from the files folder).
const STRICT = "default-src 'none'; script-src 'self'; style-src 'self'; img-src wb-file:";
const cspOf = (page: string) => /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page)?.[1];

test('the window loads a dev server only on this machine: anything else is refused', () => {
  assert.equal(parseDevUrl(undefined), null, 'not set: the built page, as before');
  assert.equal(parseDevUrl(''), null);
  assert.equal(parseDevUrl('http://localhost:5173/'), 'http://localhost:5173/');
  assert.equal(parseDevUrl('http://localhost:5174'), 'http://localhost:5174/');
  assert.equal(parseDevUrl('http://127.0.0.1:5173/'), 'http://127.0.0.1:5173/');
  // The page gets the database through preload: a page from anywhere else must never get it.
  for (const bad of [
    'https://example.com/', 'http://example.com:5173/', 'http://localhost.example.com:5173/',
    'http://localhost@example.com:5173/', 'http://user:pw@localhost:5173/', 'http://192.168.1.2:5173/',
    'http://0.0.0.0:5173/', 'http://localhost/', 'https://localhost:5173/', 'http://localhost:5173/other.html',
    'http://localhost:5173/?x=1', 'file:///etc/passwd', 'javascript:alert(1)', 'localhost:5173', 'not a url',
  ]) assert.throws(() => parseDevUrl(bad), /WASTEBOOK_DEV_URL/, bad);
});

test('the built page keeps the strict CSP; only the dev server adds one thing: talking back to itself, for reloads', async () => {
  const { build, createServer } = await import('vite');
  const outDir = mkdtempSync(join(tmpdir(), 'wb-build-'));
  await build({ configFile, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  assert.equal(cspOf(readFileSync(join(outDir, 'index.html'), 'utf8')), STRICT, 'what `npm run desktop` loads is unchanged');

  const server = await createServer({ configFile, logLevel: 'warn', server: { ws: false } });
  try {
    const served = await server.transformIndexHtml('/', readFileSync(html, 'utf8'));
    assert.equal(cspOf(served), `${STRICT}; connect-src 'self'`, 'scripts and styles still only from the page itself; no inline styles, no eval');
    assert.match(served, /<script type="module" src="\/@vite\/client">/, "Vite's client, which reloads the page, is a file, not inline");
    assert.equal(server.config.server.host ?? 'localhost', 'localhost', 'the server listens on this machine only');
    assert.equal((server.config.server.hmr as { overlay?: boolean }).overlay, false, 'its error overlay styles itself inline: the CSP would refuse it');
  } finally {
    await server.close();
  }
});
