import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CORE_VERSION } from '../src/index.ts';

// Proves Node runs our TypeScript directly: the import above is a .ts file
// with a type annotation, and there is no build step.
test('core loads as TypeScript without a build step', () => {
  assert.equal(typeof CORE_VERSION, 'string');
});
