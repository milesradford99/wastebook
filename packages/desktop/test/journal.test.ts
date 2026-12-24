// The contrasts of Wastebook's own theme (step 53), worked out from page.css:
// soft on purpose (the user: high contrast is tiring), and not to drift
// softer still. The words you write are held to 4.5 to 1; the small ones to
// what was chosen by eye and written down in docs/design/53-look.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/renderer/page.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
type Rgb = [number, number, number];
const block = (selector: string, from = 0): Record<string, string> => {
  const at = css.indexOf(`${selector} {`, from);
  assert.ok(at >= 0, selector);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
};
const dark = css.indexOf('@media (prefers-color-scheme: dark)');
const LIGHT = { ...block(':root, [data-theme]'), ...block('[data-theme="journal"]') };
const DARK = { ...LIGHT, ...block(':root, [data-theme]', dark), ...block('[data-theme="journal"]', dark) };

/** A colour of the theme (`#hex`, `rgb(r g b / a)`), as it reads over `under`. */
function over(value: string, under: Rgb, alpha = 1): Rgb {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value);
  assert.ok(hex || rgb, `a colour written out, not worked out: ${value}`);
  const c = (hex ? hex.slice(1, 4).map((x) => parseInt(x, 16)) : rgb!.slice(1, 4).map(Number)) as Rgb;
  const a = alpha * (rgb?.[4] ? Number(rgb[4]) : 1);
  return c.map((x, i) => x * a + under[i]! * (1 - a)) as Rgb;
}
const lum = (c: Rgb): number => { const [r, g, b] = c.map((x) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as Rgb; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: Rgb, b: Rgb): number => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return Math.round(((x + 0.05) / (y + 0.05)) * 10) / 10; };

function contrasts(t: Record<string, string>) {
  const page = over(t['--bg']!, [0, 0, 0]), pane = over(t['--pane-bg']!, page), fill = over(t['--now-fill']!, pane), left = over(t['--now-bg']!, pane);
  const faint = Number(t['--time-opacity']);
  const ground = over(t['--ink']!, page, parseFloat(t['--tag-ink']!) / 100);
  return {
    正文: ratio(over(t['--ink']!, page), page),
    小字: ratio(over(t['--muted']!, page), page),
    页面上的时间: ratio(over(t['--muted']!, page, faint), page),
    面板上的日期: ratio(over(t['--muted']!, pane, faint), pane),
    灰标签: ratio(over(t['--muted']!, ground), ground),
    今天: ratio(over(t['--now-ink']!, page), page),
    '正在做的那一格：标题': ratio(over(t['--ink']!, fill), fill),
    '正在做的那一格：小字': ratio(over(t['--now-muted']!, fill), fill),
    '正在做的那一格：还剩': ratio(over(t['--now-ink']!, left), left), // at the slot's right end: the ground there is what is left
    做了按钮: ratio(over(t['--on-done']!, over(t['--done']!, page)), over(t['--done']!, page)),
  };
}
/** The table in docs/design/53-look.md. */
const CHOSEN = {
  light: { 正文: 12.3, 小字: 3.4, 页面上的时间: 2.2, 面板上的日期: 2.1, 灰标签: 3.1, 今天: 3.5, '正在做的那一格：标题': 10.8, '正在做的那一格：小字': 3.3, '正在做的那一格：还剩': 3.3, 做了按钮: 3.4 },
  dark: { 正文: 11.5, 小字: 5.8, 页面上的时间: 3.4, 面板上的日期: 3.3, 灰标签: 5.2, 今天: 8.3, '正在做的那一格：标题': 8.2, '正在做的那一格：小字': 4.4, '正在做的那一格：还剩': 6.9, 做了按钮: 6.9 },
};

for (const [look, tokens] of [['light', LIGHT], ['dark', DARK]] as const) {
  test(`Wastebook's own theme, ${look}: the words you write at least 4.5 to 1; nothing fainter than was chosen`, () => {
    const now = contrasts(tokens);
    assert.ok(now.正文 >= 4.5, `正文 ${now.正文}`);
    const fainter = Object.entries(CHOSEN[look]).filter(([k, v]) => now[k as keyof typeof now] < v).map(([k, v]) => `${k}: ${now[k as keyof typeof now]} < ${v}`);
    assert.deepEqual(fainter, [], JSON.stringify(now));
  });
}
