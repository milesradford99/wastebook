// Order keys: strings whose sort order is the order of blocks on the page.
// Compared bytewise (SQLite's default BINARY collation; JS < on ASCII agrees).
//
// Two kinds of key:
// - appending (by far the most common write) uses a time-based key: fixed
//   width, larger than every older key, so keys stay short forever;
// - inserting between two blocks uses a midpoint: a key strictly between its
//   neighbours, which grows by about one character per repeated squeeze.
// Midpoint algorithm adapted from rocicorp/fractional-indexing (CC0).

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

const digit = (i: number): string => DIGITS.charAt(i);
const value = (c: string): number => DIGITS.indexOf(c);

function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new Error(`order key ${a} is not below ${b}`);
  if (a.endsWith('0') || (b !== null && b.endsWith('0'))) throw new Error('order keys must not end with 0');
  if (b !== null) {
    // Shared prefix: keep it and find a midpoint in what follows.
    let n = 0;
    while ((a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a ? value(a.charAt(0)) : 0;
  const digitB = b !== null ? value(b.charAt(0)) : BASE;
  if (digitB - digitA > 1) return digit(Math.round(0.5 * (digitA + digitB)));
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return digit(digitA) + midpoint(a.slice(1), null);
}

/** A key strictly between a and b. null means "no bound" on that side. */
export function between(a: string | null, b: string | null): string {
  return midpoint(a ?? '', b);
}

/** 8 base-62 digits of the ms timestamp + 2 random digits + 'V' (never ends in 0). */
export function timeKey(nowMs: number): string {
  let n = Math.floor(nowMs);
  let s = '';
  for (let i = 0; i < 8; i++) {
    s = digit(n % BASE) + s;
    n = Math.floor(n / BASE);
  }
  const r = crypto.getRandomValues(new Uint8Array(2));
  return s + digit(r[0]! % BASE) + digit(r[1]! % BASE) + 'V';
}

/** The smallest key above every key that starts with `prefix`, or null on overflow. */
function nextPrefix(prefix: string): string | null {
  const d = Array.from(prefix, value);
  for (let i = d.length - 1; i >= 0; i--) {
    if (d[i]! < BASE - 1) {
      d[i]!++;
      // Drop trailing zeros: midpoint() rejects them, and 'AB' is still above
      // every 'AA…' key and not above any 'AB0…' key.
      return d.map(digit).join('').replace(/0+$/, '');
    }
    d[i] = 0;
  }
  return null;
}

/** Key for appending after `last` (the current last key, or null when empty). */
export function appendKey(last: string | null, nowMs: number): string {
  const k = timeKey(nowMs);
  if (last === null || k > last) return k;
  // Same millisecond, or a clock behind the last key. An unbounded midpoint
  // here would return a 1-digit key above every future time key and break all
  // later appends, so stay below the next millisecond's prefix instead.
  const up = last.length >= 8 ? nextPrefix(last.slice(0, 8)) : null;
  return between(last, up);
}
