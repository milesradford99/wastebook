// Which blocks the page's days follow (asked for after trying 0.18.3: a line
// written today in the middle of yesterday split yesterday in two). Shared by
// the page's day headers (editor.ts) and the day rail (page.ts): imports
// nothing, so both sides can.

/**
 * The page's main line of days: of the top-level blocks' days, in page order
 * (YYYY-MM-DD, null for one not saved yet), the longest run that never goes
 * back a day, true for each block on it. Day headers go only on this line; a
 * block off it (written another day, then put among these) keeps its real day
 * by its time instead. Of two runs as long, the one with the earlier days:
 * the block that is out of place is the one written later into older days,
 * which is how it usually comes about. A block with no day is on no line
 * and counts for none (false). Patience sorting: O(n log n).
 */
export function mainline(days: readonly (string | null)[]): boolean[] {
  const tails: number[] = []; // tails[k]: the index ending the best run k + 1 long (the smallest day)
  const prev = new Array<number>(days.length).fill(-1);
  days.forEach((d, i) => {
    if (d === null) return;
    // The first run whose end is later than d: d ends a run one longer than the one before it.
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (days[tails[mid]!]! <= d) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = i;
  });
  const on = new Array<boolean>(days.length).fill(false);
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) on[i] = true;
  return on;
}
