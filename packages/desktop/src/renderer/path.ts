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
    const hit = view.posAtCoords({ left: box.right - 2, top: Math.max(y, box.top) });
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
    // just below it; and its height depends on that row. Settle in a few
    // tries. Where a deep block ends and a shallower row follows, the two can
    // flip each other for ever (a long path uncovers the shallow row, which
    // needs a short one, which uncovers the deep row): keep the longer path
    // then, so no block around the row in view is left out.
    let longest: Crumb[] = [];
    for (let i = 0, h = el.offsetHeight; ; i++) {
      const crumbs = at(top + h + 1);
      if (crumbs.length > longest.length) longest = crumbs;
      render(crumbs);
      const now = el.offsetHeight;
      if (now === h) break;
      if (i === 3) { render(longest); break; }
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
