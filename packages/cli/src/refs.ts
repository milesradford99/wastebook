// How wb names a block (step 18d): the last characters of its id, at least
// MIN_REF of them, and more where that many would name two blocks. The last
// six are random (ids.ts), about 16.8 million ways; a year of writing is some
// 5,600 blocks, and then two of them share their last six more often than
// not. `wb` takes any ending that names one block, so a longer code printed
// is a code that works.
export const MIN_REF = 6;

/** For each id that needs more than `min` characters to tell it apart, the ending that does. */
export function longRefs(ids: string[], min = MIN_REF): Map<string, string> {
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const key = id.slice(-min);
    const g = groups.get(key);
    if (g) g.push(id);
    else groups.set(key, [id]);
  }
  const out = new Map<string, string>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    for (const id of g) {
      let n = min;
      while (n < id.length && g.some((o) => o !== id && o.endsWith(id.slice(-n)))) n++;
      out.set(id, id.slice(-n));
    }
  }
  return out;
}
