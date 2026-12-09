// The path at the top of the window. When the row at the top of the screen
// sits inside blocks whose own lines have scrolled away (or are not loaded
// yet: stubs), their lines float there, outermost first, indented as on the
// page, so you can tell what you are reading the inside of.
import type { Editor } from '@tiptap/core';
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
    if (y >= box.bottom) return [];
    const top = Math.max(y, box.top);
    // The page's own element there, looking through anything over it (the
    // panel's grip hangs a few pixels below its edge, and ProseMirror, hit
    // on something not its own, guesses from the outer block's box).
    const under = document.elementsFromPoint(box.right - 2, top).find((e) => e !== view.dom && view.dom.contains(e))?.closest('.block');
    const line = under?.querySelector(':scope > .line');
    if (line) return pathAt(view.state.doc, view.posAtDOM(line, 0));
    const hit = view.posAtCoords({ left: box.right - 2, top });
    return hit ? pathAt(view.state.doc, hit.pos) : [];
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
    el.style.top = `${top}px`;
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
    const tried: Crumb[][] = [];
    let fit: Crumb[] | null = null;
    for (let i = 0, h = el.offsetHeight; ; i++) {
      const crumbs = at(top + h + 0.5);
      if (tried.length && fits(tried.at(-1)!, crumbs) && (!fit || tried.at(-1)!.length > fit.length)) fit = tried.at(-1)!;
      tried.push(crumbs);
      render(crumbs);
      const now = el.offsetHeight;
      if (now === h) break;
      if (i === 5) { render(fit ?? tried.reduce((a, b) => (b.length > a.length ? b : a))); break; }
      h = now;
    }
  };

  let queued = false;
  const later = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; update(); });
  };
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', later);
  editor.on('update', later); // a line in the path edited, or stubs opened by loading
  later();
}
