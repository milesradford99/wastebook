import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planFor, linksIn } from './check.ts';

test('documents and pictures need no tests; code needs all the ordinary ones; what is not known counts as code', () => {
  const none = { typecheck: false, tests: [], window: false, ci: false };
  assert.deepEqual(planFor(['README.md', 'docs/assets/demo.gif', '.claude/rules/core.md', 'LICENSE']), none);
  assert.deepEqual(planFor(['.github/workflows/ci.yml', 'README.md']), { ...none, ci: true });
  for (const f of ['packages/core/src/store.ts', 'packages/cli/test/cli.test.ts', 'package-lock.json', 'tsconfig.json', 'new-thing.xyz', 'packages/desktop/package.ts'])
    assert.deepEqual(planFor([f, 'README.md']), { ...none, typecheck: true, tests: 'all' }, f);
});

test('a change to the page or the main process says the window tests are wanted', () => {
  for (const f of ['packages/desktop/src/app.ts', 'packages/desktop/src/preload.cjs', 'packages/desktop/src/renderer/page.css', 'packages/desktop/test/window.test.ts', 'packages/desktop/test/smoke-main.ts'])
    assert.deepEqual(planFor([f]), { typecheck: true, tests: 'all', window: true, ci: false }, f);
});

test('the scripts run by hand need the typecheck and their own test, unless other code changed too', () => {
  const demo = 'packages/desktop/test/demo.test.ts';
  assert.deepEqual(planFor(['packages/desktop/demo-notes.ts', 'packages/desktop/demo.ts', 'docs/guide.md']), { typecheck: true, tests: [demo], window: false, ci: false });
  assert.deepEqual(planFor(['packages/desktop/perf.ts']).tests, []);
  assert.equal(planFor(['packages/desktop/demo-notes.ts', 'packages/core/src/plans.ts']).tests, 'all');
});

test('links: files a page points at, not web addresses, places in the page or code', () => {
  assert.deepEqual(linksIn('[a](docs/a.md#x) [b](https://b.c/d.md) [c](#here) ![p](<img/p.png>) `[no](no.md)`\n<source srcset="x-dark.png"><img src="x.png">\n```md\n[no](no.md)\n```\n[m](mailto:a@b.c) [s](%E4%B8%80.md)'),
    ['docs/a.md', 'img/p.png', 'x-dark.png', 'x.png', '一.md']);
});
