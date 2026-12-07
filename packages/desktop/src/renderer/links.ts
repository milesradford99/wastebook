// Links in text (step 17): which addresses a link may have, and where links
// are in a stretch of plain text (typed, or pasted). Pure, no imports: the
// page, the main process (through doc.ts) and Node tests all use it.

/** The longest link address kept (core/content.ts: MAX_LINK). */
export const MAX_LINK = 2048;

/**
 * Whether `h` is an address a link may have: a web page (http, https) or an
 * email address (mailto), as the URL parser reads it, with no space or
 * control character in it. The same rule as core's `linkOk`, which the
 * database checks on every write; this copy is for the page, which must not
 * import core. A test keeps the two in step.
 */
export function linkOk(h: unknown): h is string {
  if (typeof h !== 'string' || h.length === 0 || h.length > MAX_LINK || /[\s\u0000-\u001f\u007f]/.test(h)) return false;
  let u: URL;
  try { u = new URL(h); } catch { return false; }
  if (u.protocol === 'mailto:') return u.pathname.length > 0;
  return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.length > 0;
}

/** A block id: a UUIDv7, as core writes them (core/content.ts: BLOCK_ID). */
export const BLOCK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// An address in running text: http(s):// or mailto:, up to a space or a
// character that ends a Chinese clause (a Chinese sentence runs straight on
// after a link: "看https://a.com，然后"). Not right after a Latin letter or
// digit ("xhttps://" is not a link).
const ADDRESS = /(?<![A-Za-z0-9])(?:https?:\/\/|mailto:)[^\s<>"'`，。；：！？、（）【】《》「」『』“”‘’　]+/g;
// What ends a sentence in English, at the end of an address, is not part of it ("see https://a.com.").
const TRAILING = /[.,;:!?'"\]}>]+$/;

/** The links in `text`: where each starts and ends, and its address. */
export function findLinks(text: string): { from: number; to: number; href: string }[] {
  const out: { from: number; to: number; href: string }[] = [];
  for (const m of text.matchAll(ADDRESS)) {
    let href = m[0].replace(TRAILING, '');
    // A ')' closes the address only if it opened inside it: (https://a.com/x_(y)) keeps one.
    while (href.endsWith(')') && (href.match(/\(/g)?.length ?? 0) < (href.match(/\)/g)?.length ?? 0)) href = href.slice(0, -1).replace(TRAILING, '');
    if (linkOk(href)) out.push({ from: m.index, to: m.index + href.length, href });
  }
  return out;
}

/**
 * The address just typed: `text` (a line's words up to the caret, with what
 * was just typed last) ends with an address and then one character that ends
 * it (a space, or Chinese punctuation). The address and where it starts; null if not.
 */
export function linkBeforeEnd(text: string): { from: number; href: string } | null {
  const end = text.at(-1);
  // Not a newline: Enter runs the input rules with '\n', and a rule that matched would type it into the block.
  if (end === undefined || !/[ \t，。；：！？、）】》」』”’　]/.test(end)) return null;
  const last = findLinks(text.slice(0, -1)).at(-1);
  if (!last) return null;
  const rest = text.slice(last.to, -1); // what is between the address and the end: only the punctuation trimmed off it
  return /^[.,;:!?'"\]}>)]*$/.test(rest) ? { from: last.from, href: last.href } : null;
}
