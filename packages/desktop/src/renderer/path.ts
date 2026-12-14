// The path at the top of the window. When the row at the top of the screen
// sits inside blocks whose own lines have scrolled away (or are not loaded
// yet: stubs), their lines float there, outermost first, indented as on the
// page, so you can tell what you are reading the inside of.
import type { Editor } from '@tiptap/core';
import { ReplaceAroundStep, ReplaceStep } from '@tiptap/pm/transform';
import { pathAt, type Crumb } from './doc.ts';
import { timeOf } from './clock.ts';

/**
 * Keep `el` showing the path to the row at the top of the window, just under
 * `notice`. Updated once per frame at most, on scroll, resize and edits.
 */
export function startPath(editor: Editor, el: HTMLElement, notice: HTMLElement): void {
  const { view } = editor;
  let shown = '';

  // The crumbs for the row at height y (window coordinates). The line's right
  // edge is inside every line, however deep: lines run to the column's edge.
  const at = (y: number): Crumb[] => {
    const box = view.dom.getBoundingClientRect();
    if (y >= box.bottom) { upTo = -1; return []; }
    const top = Math.max(y, box.top);
    // Lines run to the column's edge and stack in page order: the line
    // across `top`, found by halving (perf-feel: a hit test there, on every
    // scroll frame and keystroke, cost 1 to 2 ms). Only between lines (a day
    // header, a picture) is the page asked what is there: its own element,
    // looking through anything over it (the panel's grip hangs a few pixels
    // below its edge, and ProseMirror, hit on something not its own, guesses
    // from the outer block's box). One hit first; the list of everything at
    // the point only when that hit is not the page's.
    const mine = (e: Element | null): e is Element => e !== null && e !== view.dom && view.dom.contains(e);
    const under = (): Element | undefined => { const e = document.elementFromPoint(box.right - 2, top); return mine(e) ? e : document.elementsFromPoint(box.right - 2, top).find(mine); };
    const line = lineAcross(top) ?? under()?.closest('.block')?.querySelector(':scope > .line');
    if (line) {
      const pos = view.posAtDOM(line, 0);
      upTo = Math.min(upTo, view.state.doc.resolve(pos).end()); // the row's whole line: its words wrapping differently move what is under it
      return pathAt(view.state.doc, pos);
    }
    const hit = view.posAtCoords({ left: box.right - 2, top });
    if (!hit) { upTo = -1; return []; }
    upTo = Math.min(upTo, hit.pos);
    return pathAt(view.state.doc, hit.pos);
  };
  // Where the page was last read from: what the path shows comes from the
  // document up to here (the row's blocks, and their lines, come before it)
  // and from the layout above it, which nothing after it moves. -1: it must
  // be read again whatever changes.
  let upTo = -1;

  const lines = view.dom.getElementsByClassName('line'); // live, in page order
  const lineAcross = (y: number): Element | null => {
    let lo = 0, hi = lines.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = lines[mid]!.getBoundingClientRect();
      if (y < r.top) hi = mid - 1;
      else if (y >= r.bottom) lo = mid + 1;
      else return lines[mid]!;
    }
    return null;
  };

  const render = (crumbs: Crumb[]): void => {
    const key = JSON.stringify(crumbs.map((c) => [c.blockId, c.text, c.createdAt]));
    if (key === shown) return;
    shown = key;
    el.replaceChildren(...crumbs.map((c) => {
      const d = document.createElement('div');
      d.className = 'crumb'; // never 'stub': that class means a stub node on the page
      d.dataset.depth = String(c.depth);
      d.dataset.time = c.createdAt === null ? '' : timeOf(c.createdAt);
      d.style.setProperty('--depth', String(c.depth)); // CSSOM, which the CSP allows (not a style attribute)
      d.textContent = c.text; // as text, never HTML
      return d;
    }));
  };

  const update = (): void => {
    // Below the window's top bar (step 18c) and the notice, whichever reaches lower.
    const top = Math.max(0, notice.getBoundingClientRect().bottom, document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0);
    // Written only when it moved: a write, then the height read below, made
    // every scroll frame restyle and lay out the page out of turn.
    if (el.style.top !== `${top}px`) el.style.top = `${top}px`;
    // The path covers the top of the page, so the row it is for is the one
    // just below it (the first with half a pixel showing); and its height
    // depends on that row. Settle in a few tries. Where blocks end at
    // different depths, the tries can go round for ever (a long path uncovers
    // a shallow row, which needs a short one, which uncovers a deep row...).
    // Then keep a path that holds every block its own row sits in, if one was
    // tried (second round of steps 24 and 25: the path's height changed and a
    // three-way round showed up, where the longest was for another block);
    // else the longest, so as little as possible is left out.
    const fits = (c: Crumb[], below: Crumb[]) => below.every((b, k) => c[k]?.blockId === b.blockId);
    const settle = (guess: boolean): Crumb[] => {
      const tried: Crumb[][] = [];
      let fit: Crumb[] | null = null;
      for (let i = 0, h = el.offsetHeight; ; i++) {
        const crumbs = at(top + h + 0.5);
        if (tried.length && fits(tried.at(-1)!, crumbs) && (!fit || tried.at(-1)!.length > fit.length)) fit = tried.at(-1)!;
        tried.push(crumbs);
        // Each try's height, from what a crumb and the box round them were
        // last seen to take, without drawing it (perf-feel: drawn and
        // measured, each try laid the page out, up to six a scroll frame).
        const told = guess ? heightOf(crumbs.length) : null;
        if (told === null) render(crumbs);
        const now = told ?? el.offsetHeight;
        if (now === h) return crumbs;
        if (i === 5) return fit ?? tried.reduce((a, b) => (b.length > a.length ? b : a));
        h = now;
      }
    };
    upTo = Infinity;
    const crumbs = settle(true);
    const said = heightOf(crumbs.length);
    render(crumbs);
    const drawn = el.offsetHeight;
    learn();
    // Guessed wrong (a theme drew crumbs another height): settled again, drawing each try.
    if (said !== null && said !== drawn) { upTo = Infinity; render(settle(false)); learn(); }
  };
  // A crumb's height and the box's round them, as last drawn (null until a crumb has been).
  let per: number | null = null, pad = 0;
  const heightOf = (n: number): number | null => (n === 0 ? 0 : per === null ? null : pad + n * per);
  const learn = (): void => {
    const first = el.firstElementChild as HTMLElement | null;
    if (!first) return;
    per = first.offsetHeight;
    pad = el.offsetHeight - el.childElementCount * per;
  };

  let queued = false;
  const later = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; update(); });
  };
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', later);
  // It hangs from the top bar's bottom (the panel's edge) and the notice's:
  // when either moves, in the same frame, before it is drawn. Found after
  // trying perf-feel (2026-12-13): the panel's edge dragged up left it where
  // the edge had been, over the page, since only a scroll moved it.
  const hangs = new ResizeObserver(() => update());
  for (const e of [document.querySelector('.topbar'), notice]) if (e) hangs.observe(e);
  // A line in the path edited, or stubs opened by loading. Not a change
  // that is all after where the page was read from (perf-feel: typing at
  // the bottom read the page under the path again on every key, a hit test
  // each time): each of its replacements starts after that place.
  editor.on('update', ({ transaction: tr }) => {
    let from = upTo;
    const after = from >= 0 && from !== Infinity && tr.steps.every((step, i) => {
      if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return false; // an attribute step's map is empty: it says nothing of where
      const map = tr.mapping.maps[i]!;
      let past = true;
      map.forEach((start) => { if (start <= from) past = false; });
      from = map.map(from, -1);
      return past;
    });
    if (after) { upTo = from; return; }
    later();
  });
  later();
}
