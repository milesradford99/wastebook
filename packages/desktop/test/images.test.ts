// Images (step 18c): what the main process keeps (src/images.ts), and how an
// image block behaves on the page (renderer/images.ts, kinds.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { Store, text } from '@wastebook/core';
import { imageFile, MAX_IMAGE_BYTES, putImage, sizeOf, sniff } from '../src/images.ts';
import { kindOf, pageBefore, typeOf } from '../src/page.ts';
import { applySave, parseBatch } from '../src/save.ts';
import { extensions } from '../src/renderer/editor.ts';
import { parseType, readRows, rowsToDoc } from '../src/renderer/doc.ts';
import { imageTr, imageUrl, shownWidth } from '../src/renderer/images.ts';
import { clearTypeAtStart, clearTypeWhenEmpty, keepImages, setType, toggleTodo } from '../src/renderer/kinds.ts';
import { afterSave, planSave, savedFrom } from '../src/renderer/save-plan.ts';
import type { ImageType } from '../src/rows.ts';

// The first bytes of each format, enough to tell what it is and how big.
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const bytes = (...xs: (number | string)[]) => new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
const png = (w: number, h: number, salt = 0) => bytes(0x89, 'PNG\r\n', 0x1a, '\n', 0, 0, 0, 13, 'IHDR', ...be32(w), ...be32(h), 8, 6, 0, 0, 0, salt);
const gif = (w: number, h: number) => bytes('GIF89a', ...le16(w), ...le16(h), 0, 0, 0);
const webpX = (w: number, h: number) => bytes('RIFF', 0, 0, 0, 0, 'WEBP', 'VP8X', 10, 0, 0, 0, 0, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, (w - 1) >> 16, (h - 1) & 255, ((h - 1) >> 8) & 255, (h - 1) >> 16);
// A JPEG: SOI, an EXIF block saying "turned a quarter" (orientation 6) or not, then the frame header.
function jpeg(w: number, h: number, orientation?: number): Uint8Array {
  const exif = orientation === undefined ? [] : (() => {
    const tiff = [...'MM'].map((c) => c.charCodeAt(0)).concat([0, 42], be32(8), [0, 1], [0x01, 0x12, 0, 3], be32(1), [0, orientation, 0, 0], be32(0));
    const body = [...'Exif\0\0'].map((c) => c.charCodeAt(0)).concat(tiff);
    return [0xff, 0xe1, ...[(body.length + 2) >> 8, (body.length + 2) & 255], ...body];
  })();
  return new Uint8Array([0xff, 0xd8, ...exif, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
}
const heic = () => bytes(0, 0, 0, 24, 'ftyp', 'heic', 0, 0, 0, 0, 'mif1heic');
const dir = () => join(mkdtempSync(join(tmpdir(), 'wb-img-')), 'files');

test('what an image is, from its bytes, and how big it is shown', () => {
  assert.equal(sniff(png(1, 1)), 'png');
  assert.equal(sniff(jpeg(1, 1)), 'jpg');
  assert.equal(sniff(gif(1, 1)), 'gif');
  assert.equal(sniff(webpX(1, 1)), 'webp');
  assert.equal(sniff(heic()), 'heic');
  for (const b of [bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'), bytes('%PDF-1.7'), bytes('BM....'), new Uint8Array()]) assert.equal(sniff(b), null);
  assert.deepEqual(sizeOf(png(1600, 900), 'png'), { w: 1600, h: 900 });
  assert.deepEqual(sizeOf(gif(320, 200), 'gif'), { w: 320, h: 200 });
  assert.deepEqual(sizeOf(webpX(4032, 3024), 'webp'), { w: 4032, h: 3024 });
  assert.deepEqual(sizeOf(jpeg(4032, 3024), 'jpg'), { w: 4032, h: 3024 });
  assert.deepEqual(sizeOf(jpeg(4032, 3024, 1), 'jpg'), { w: 4032, h: 3024 }, 'upright');
  assert.deepEqual(sizeOf(jpeg(4032, 3024, 6), 'jpg'), { w: 3024, h: 4032 }, 'a phone photo held upright: shown turned, so its size is too');
});

test('an image is kept once, under the hash of its bytes; anything else is refused and nothing is written', () => {
  const d = dir();
  const a = putImage(d, png(1600, 900));
  assert.deepEqual(a, { kind: 'image', file: `${createHash('sha256').update(png(1600, 900)).digest('hex')}.png`, w: 1600, h: 900 });
  assert.deepEqual(putImage(d, png(1600, 900)), a, 'the same picture again: the same file');
  assert.deepEqual(readdirSync(d), [a.file]);
  assert.deepEqual(new Uint8Array(readFileSync(join(d, a.file))), png(1600, 900));
  putImage(d, png(1600, 900, 1));
  assert.equal(readdirSync(d).length, 2, 'other bytes, another file');
  assert.throws(() => putImage(d, bytes('<svg/>')), /不支持的格式/);
  assert.throws(() => putImage(d, png(0, 10)), /尺寸/);
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
  big.set(png(10, 10));
  assert.throws(() => putImage(d, big), /太大/);
  assert.equal(readdirSync(d).length, 2);
});

test('HEIC is turned into JPEG first, and kept as that JPEG', () => {
  const d = dir();
  let asked = 0;
  const out = putImage(d, heic(), () => { asked++; return jpeg(3024, 4032); });
  assert.equal(asked, 1);
  assert.match(out.file, /\.jpg$/);
  assert.deepEqual([out.w, out.h], [3024, 4032]);
  assert.throws(() => putImage(d, heic(), () => heic()), /不支持的格式/, 'a conversion that gives no JPEG is refused');
});

test('the window gets image files and nothing else: no other names, no paths', () => {
  const name = `${'ab'.repeat(32)}.webp`;
  assert.deepEqual(imageFile('/data/files', name), { path: join('/data/files', name), type: 'image/webp' });
  for (const bad of ['../wastebook.db', 'wastebook.db', `${'ab'.repeat(32)}.png/../../x`, `${'ab'.repeat(32)}.svg`, `..%2f${'ab'.repeat(32)}.png`, '']) assert.equal(imageFile('/data/files', bad), null, bad);
  assert.equal(imageUrl(name), `wb-file://img/${name}`);
  assert.equal(imageUrl('../x.png'), null);
});

test('a picture is shown no wider than itself, nor than it may be at 480px tall', () => {
  assert.equal(shownWidth(400, 300), 400);
  assert.equal(shownWidth(4000, 3000), 640);
  assert.equal(shownWidth(1000, 4000), 120);
});

// ----- on the page -----

const schema = getSchema(extensions);
const FILE = `${'cd'.repeat(32)}.png`;
const IMG: ImageType = { kind: 'image', file: FILE, w: 800, h: 600 };
const lines = (s: EditorState) => readRows(s.doc).map((r) => `${'  '.repeat(r.depth)}${r.type?.kind === 'image' ? '[图] ' : r.type ? `[${r.type.kind}] ` : ''}${r.text}`);
const caretIn = (st: EditorState, t: string) => {
  const r = readRows(st.doc).find((x) => x.text === t && !x.stub)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2)));
};

function page(): { store: Store; state: EditorState } {
  const store = new Store(':memory:');
  const p = store.add(text('开会'));
  store.add(text('白板'), { parent: p.id });
  store.add(text('之后'));
  store.add(text('一张旧图'), { kind: 'image', props: { file: FILE, w: 10, h: 20 } });
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(pageBefore(store, null, 100).rows)), plugins: [history(), keepImages] });
  return { store, state };
}

test('an image read from the database is an image block on the page, and goes back the same', () => {
  const { store, state } = page();
  assert.deepEqual(lines(state), ['开会', '  白板', '之后', '[图] 一张旧图']);
  const b = store.get(readRows(state.doc).at(-1)!.blockId!)!;
  assert.deepEqual(kindOf(typeOf(b)), { kind: 'image', props: { file: FILE, w: 10, h: 20 } });
  assert.deepEqual(parseType({ kind: 'image', file: FILE, w: 10, h: 20 }), { kind: 'image', file: FILE, w: 10, h: 20 });
  assert.equal(parseType({ kind: 'image', file: 'x.png', w: 10, h: 20 }), null);
});

test('an image comes in after the caret\'s block and everything under it, the caret in its caption; in place of a new empty line', () => {
  let { state } = page();
  state = caretIn(state, '开会');
  state = state.apply(imageTr(state, IMG)!);
  assert.deepEqual(lines(state), ['开会', '  白板', '[图] ', '之后', '[图] 一张旧图']);
  assert.equal(state.selection.$from.node(-1).attrs.blockType.kind, 'image', 'the caret is in its caption');
  // An empty new line (Enter at the end, say): the image takes its place, no blank line left behind.
  const s2 = state.schema;
  const at = readRows(state.doc).find((r) => r.text === '之后')!.pos;
  state = state.apply(state.tr.insert(at, s2.nodes.block!.create(null, s2.nodes.line!.create())));
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at + 2)));
  state = state.apply(imageTr(state, { ...IMG, w: 300 })!);
  assert.deepEqual(lines(state), ['开会', '  白板', '[图] ', '[图] ', '之后', '[图] 一张旧图']);
});

test('an image stays an image: no Backspace, marker, ⌘Enter or other type change turns it into text, nor text into one', () => {
  let { state } = page();
  state = caretIn(state, '一张旧图');
  let out = state;
  assert.equal(clearTypeAtStart(state, (tr) => { out = state.apply(tr); }), true, 'Backspace at the start of its caption is taken');
  assert.equal(out, state, '... and does nothing');
  assert.equal(clearTypeWhenEmpty(state, () => assert.fail('not when it has words')), false);
  const pos = readRows(state.doc).at(-1)!.pos;
  assert.equal(state.applyTransaction(setType(state.tr, pos, null)).state.doc.eq(state.doc), true, 'any command that sets its type is refused');
  assert.equal(state.applyTransaction(setType(state.tr, pos, { kind: 'todo', done: false })).state.doc.eq(state.doc), true);
  assert.equal(state.applyTransaction(setType(state.tr, pos, { ...IMG })).state.doc.eq(state.doc), true, 'not even another picture');
  const textPos = readRows(state.doc)[0]!.pos;
  assert.equal(state.applyTransaction(setType(state.tr, textPos, IMG)).state.doc.eq(state.doc), true, 'text does not become a picture');
  out = state;
  toggleTodo(state, (tr) => { out = state.apply(tr); });
  assert.deepEqual(lines(out), lines(state), '⌘Enter leaves it as it is');
  // Its caption empty: Enter is an ordinary Enter (a new block below), not "back to text".
  let e = state.apply(imageTr(caretIn(state, '之后'), IMG)!);
  assert.equal(clearTypeWhenEmpty(e, () => assert.fail('an empty caption keeps its picture')), false);
  e = e.apply(e.tr.insertText('说明'));
  assert.deepEqual(lines(e), ['开会', '  白板', '之后', '[图] 说明', '[图] 一张旧图']);
});

test('an image with no caption is saved (an empty new line is not), and undo takes it out again', () => {
  const { store, state: s0 } = page();
  let saved = savedFrom(pageBefore(store, null, 100).rows);
  let state = caretIn(s0, '之后');
  state = state.apply(imageTr(state, IMG)!);
  const plan = planSave(saved, readRows(state.doc));
  assert.equal(plan.batch.ops.length, 1);
  assert.deepEqual(plan.batch.ops[0], { kind: 'add', key: 'new:3', text: '', place: { after: readRows(state.doc)[2]!.blockId! }, type: IMG });
  const result = applySave(store, parseBatch(plan.batch));
  assert.equal(result.ok, true);
  saved = afterSave(saved, plan, result).saved;
  assert.deepEqual(pageBefore(store, null, 100).rows.map((r) => r.type?.kind ?? 'text'), ['text', 'text', 'text', 'image', 'image']);
  // Undo the insert: the image block goes, as a whole.
  let back = state;
  undo(state, (tr) => { back = state.apply(tr); });
  assert.deepEqual(lines(back), ['开会', '  白板', '之后', '[图] 一张旧图']);
});
