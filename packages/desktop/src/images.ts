// Images (step 18c): each kept as a file of its own next to the database
// (files/), named by the SHA-256 of its bytes. The same picture pasted twice
// is kept once; a name always means the same bytes, so a file is never
// changed once written, and upgrades never touch it. The database keeps only
// the name and the size (an `image` block, core/kind.ts).
//
// What is kept is checked here, from the bytes, not from what the page or
// the file's name says: PNG, JPEG, GIF and WebP as they are. HEIC (iPhone
// photos), which the window cannot show, is turned into JPEG first with
// macOS's own `sips`. Anything else is refused.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IMAGE_FILE } from '@wastebook/core';
import type { ImageType } from './rows.ts';

/** The largest image kept, in bytes, as it comes in. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export type Format = 'png' | 'jpg' | 'gif' | 'webp';

export class ImageError extends Error {
  constructor(why: string) {
    super(why);
    this.name = 'ImageError';
  }
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** What the bytes are, by their first bytes: a format kept as it is, 'heic' (to be turned into JPEG), or null. */
export function sniff(b: Uint8Array): Format | 'heic' | null {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp' && ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(ascii(b, 8, 4))) return 'heic';
  return null;
}

const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u16le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u32be = (b: Uint8Array, i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;

/**
 * The size an image is shown at, in pixels, read from its header; null if
 * the header cannot be read. For a JPEG turned on its side by its EXIF
 * orientation (a phone photo), width and height are swapped, as the window
 * shows it.
 */
export function sizeOf(b: Uint8Array, f: Format): { w: number; h: number } | null {
  if (f === 'png') return b.length >= 24 && ascii(b, 12, 4) === 'IHDR' ? { w: u32be(b, 16), h: u32be(b, 20) } : null;
  if (f === 'gif') return b.length >= 10 ? { w: u16le(b, 6), h: u16le(b, 8) } : null;
  if (f === 'webp') {
    if (b.length < 30) return null;
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8 ') return { w: u16le(b, 26) & 0x3fff, h: u16le(b, 28) & 0x3fff };
    if (chunk === 'VP8L') {
      const [b1, b2, b3, b4] = [b[21]!, b[22]!, b[23]!, b[24]!];
      return { w: 1 + (((b2 & 0x3f) << 8) | b1), h: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { w: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), h: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
    return null;
  }
  // JPEG: walk the markers to the frame header (SOF), noting the EXIF orientation on the way.
  let turned = false;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; } // padding
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // no length
    const len = u16be(b, i + 2);
    if (m === 0xe1 && ascii(b, i + 4, 6) === 'Exif\0\0') turned = exifTurned(b.subarray(i + 10, i + 2 + len));
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = u16be(b, i + 5);
      const w = u16be(b, i + 7);
      return turned ? { w: h, h: w } : { w, h };
    }
    i += 2 + len;
  }
  return null;
}

/** Whether an EXIF block (from its TIFF header) says the picture is turned a quarter (orientation 5 to 8). */
function exifTurned(t: Uint8Array): boolean {
  if (t.length < 8) return false;
  const le = ascii(t, 0, 2) === 'II';
  const u16 = (i: number) => (le ? u16le(t, i) : u16be(t, i));
  const u32 = (i: number) => (le ? (t[i]! | (t[i + 1]! << 8) | (t[i + 2]! << 16)) + t[i + 3]! * 0x1000000 : u32be(t, i));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return false;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return false;
    if (u16(e) === 0x0112) { const o = u16(e + 8); return o >= 5 && o <= 8; }
  }
  return false;
}

/** HEIC to JPEG, with macOS's own `sips` (no library). Elsewhere: refused. */
export function heicToJpeg(b: Uint8Array): Uint8Array {
  if (process.platform !== 'darwin') throw new ImageError('这台电脑转不了 HEIC 图片，请先存成 JPG 或 PNG');
  const dir = mkdtempSync(join(tmpdir(), 'wb-heic-'));
  try {
    writeFileSync(join(dir, 'in.heic'), b);
    execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', join(dir, 'in.heic'), '--out', join(dir, 'out.jpg')], { stdio: 'ignore', timeout: 30_000 });
    return new Uint8Array(readFileSync(join(dir, 'out.jpg')));
  } catch (e) {
    if (e instanceof ImageError) throw e;
    throw new ImageError('这张 HEIC 图片转不成 JPG');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The bytes the page sent, as bytes; anything else is refused. */
export function parseBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  throw new ImageError('不是图片');
}

/**
 * Keep an image in `dir`: check what it is, turn HEIC into JPEG, read its
 * size, and write it under the hash of its bytes, unless a file of that name
 * is already there (then it is the same picture). Written to a new file and
 * renamed, so a file under its final name is always whole.
 */
export function putImage(dir: string, bytes: Uint8Array, convert: (b: Uint8Array) => Uint8Array = heicToJpeg): ImageType {
  if (bytes.length > MAX_IMAGE_BYTES) throw new ImageError(`图片太大（${(bytes.length / 1048576).toFixed(1)} MB），最大 ${MAX_IMAGE_BYTES / 1048576} MB`);
  let b = bytes;
  let f = sniff(b);
  if (f === 'heic') { b = convert(b); f = sniff(b); }
  if (f === null || f === 'heic') throw new ImageError('认不出这种图片：只收 PNG、JPG、GIF、WebP 和 HEIC');
  const size = sizeOf(b, f);
  if (!size || size.w < 1 || size.h < 1 || size.w > 100_000 || size.h > 100_000) throw new ImageError('读不出这张图片的大小');
  const file = `${createHash('sha256').update(b).digest('hex')}.${f}`;
  const path = join(dir, file);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, b);
    renameSync(tmp, path);
  }
  return { kind: 'image', file, w: size.w, h: size.h };
}

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/**
 * Where image `name` is, and its media type, if `name` is the name of an
 * image file as `putImage` writes them; null for anything else (another
 * file, a path, '..'). The window asks for images only through this.
 */
export function imageFile(dir: string, name: string): { path: string; type: string } | null {
  if (!IMAGE_FILE.test(name)) return null;
  return { path: join(dir, name), type: TYPES[name.slice(name.lastIndexOf('.') + 1)]! };
}
