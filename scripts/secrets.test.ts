import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secretsIn, keyFiles } from './secrets.ts';

// Made here, in pieces, so this file holds nothing that looks like a key.
const x = (n: number): string => 'aB3'.repeat(n).slice(0, n);
const diff = (...added: string[]): string => ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', `@@ -3,0 +4,${added.length} @@`, ...added.map((l) => `+${l}`)].join('\n');

test('a commit that adds a key is stopped, told where and what kind, never the key itself', () => {
  for (const key of ['ghp' + `_${x(36)}`, 'github' + `_pat_${x(40)}`, 'sk' + `-ant-api03-${x(40)}`, 'AKIA' + 'A1B2'.repeat(4), 'AIza' + x(35), 'xoxb' + `-${x(20)}`, 'npm' + `_${x(36)}`, '-----BEGIN' + ' OPENSSH PRIVATE KEY-----', 'pass' + `word: "${x(12)}"`]) {
    const found = secretsIn(diff('const a = 1;', `x ${key}`));
    assert.equal(found.length, 1, key.slice(0, 6));
    assert.match(found[0]!, /^a\.ts:5: /);
    assert.ok(!found[0]!.includes(x(12)), 'the key is not printed');
  }
});

test('what is only taken out, or only talks about keys, goes through; an added line that starts with ++ is still read', () => {
  const key = 'ghp' + `_${x(36)}`;
  assert.deepEqual(secretsIn(`diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -4 +3,0 @@\n-${key}`), []);
  assert.deepEqual(secretsIn(diff('Never commit a key, token or password', 'const password = process.env.PASSWORD;', 'task-force', "const SECRET = '张律师说离婚协议下周三签';", '"integrity": "sha512-' + x(80) + '"')), []);
  assert.equal(secretsIn(diff(`++ b/${key}`)).length, 1);
});

test('files that hold keys are stopped by name', () => {
  assert.deepEqual(keyFiles(['.env', 'a/.env.local', 'b/c.pem', 'secrets/x.txt', 'src/environment.ts', 'key.ts']).length, 4);
});
