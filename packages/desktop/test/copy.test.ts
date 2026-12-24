// Words on screen (AGENTS.md, step 18c's review): no happy talk, no words
// about the interface itself. This catches the phrases that were taken out
// and their kind; reading every new string before a commit is still the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const files = [
  ...readdirSync(join(src, 'renderer')).filter((f) => /\.(ts|css|html)$/.test(f)).map((f) => join(src, 'renderer', f)),
  ...['app.ts', 'images.ts', 'main.ts', 'page.ts', 'words.ts'].map((f) => join(src, f)),
];

// Quoted text (strings, CSS content) on lines that are not comments.
function shown(file: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  readFileSync(file, 'utf8').split('\n').forEach((l, i) => {
    const code = l.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
    if (/^\s*(\*|\/\*|\/\/)/.test(l)) return;
    for (const m of code.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)) {
      const text = m[1] ?? m[2] ?? m[3] ?? '';
      if (/[一-鿿]/.test(text) || (file.endsWith('words.ts') && / /.test(text))) out.push({ line: i + 1, text });
    }
  });
  return out;
}

const BANNED: [RegExp, string][] = [
  [/就好|就行|轻松|方便地|欢迎|太棒|放心/, 'happy talk'],
  [/输入几个字|点一下|点这里|你可以|试试|在这里|下面是|这里显示|这个设置/, 'words about the interface'],
  [/\b(please|welcome|great|awesome|easily|simply|just (click|type)|don.t worry|sorry|oops)\b|!/i, 'happy talk'],
  [/\b(click|tap|try it|here you|you can|this setting)\b/i, 'words about the interface'],
  [/照这几个|每个都有|总在其他|跟着数据走|会丢|离开窗口|卸掉/, 'explaining instead of saying what happened'],
];

test('no happy talk and no words about the interface in anything shown', () => {
  const found: string[] = [];
  for (const f of files) for (const s of shown(f)) for (const [re, why] of BANNED) if (re.test(s.text)) found.push(`${f.slice(src.length)}:${s.line} ${why}: ${s.text}`);
  assert.deepEqual(found, []);
});

test('the check reads what it should: strings, not comments', () => {
  assert.ok(files.length > 10);
  const all = files.flatMap(shown).map((s) => s.text);
  assert.ok(all.includes('有块未保存，暂不跳转。'), 'a notice is read');
  assert.ok(all.includes('This block was deleted.'), 'the English too');
  assert.ok(all.includes('图片文件缺失'), 'CSS content is read');
});
