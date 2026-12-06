// Bundles the page (src/renderer/main.ts and the editor it imports) into one
// file the window loads. `npm run desktop` and the window tests call this.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export async function buildRenderer(): Promise<void> {
  await build({
    entryPoints: [here('./src/renderer/main.ts')],
    outfile: here('./build/page.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2024',
    sourcemap: true,
    logLevel: 'warning',
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildRenderer();
