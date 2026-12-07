// The page: loads the bottom of the stream into the editor, puts the caret at
// the end, ready to type, saves as you go, slides the window as you scroll
// (loading near an edge, unloading far from it), and
// shows the blocks the top row sits in at the top of the window, and floats
// the format bar over selected words.
import type { Around, FoldRequest, FoldResult, Found, PageBelow, PageChunk, RefTarget, SaveBatch, SaveResult } from '../rows.ts';
import { SAVED, startAutosave, Unsaved } from './autosave.ts';
import { rowsToDoc } from './doc.ts';
import { createEditor } from './editor.ts';
import { startFormatBar } from './format-bar.ts';
import { folding } from './fold.ts';
import { startWindow } from './load.ts';
import { startPath } from './path.ts';
import { linkOpener } from './marks.ts';
import { forgetTargets, refs, startRefs } from './refs.ts';
import { startSearch } from './search.ts';

declare global {
  interface Window {
    wastebook: {
      before(id: string | null): Promise<PageChunk>;
      after(id: string | null): Promise<PageBelow>;
      save(batch: SaveBatch): SaveResult;
      fold(req: FoldRequest): FoldResult;
      // Step 17: links and references.
      openLink(url: string): Promise<boolean>;
      targets(ids: string[]): Promise<RefTarget[]>;
      search(query: string, limit?: number): Promise<Found[]>;
      referrers(id: string): Promise<Found[]>;
      counts(ids: string[]): Promise<[string, number][]>;
      around(id: string): Around;
    };
  }
}

const page = document.getElementById('page')!;
const notice = document.querySelector<HTMLElement>('.notice')!;

async function start(): Promise<void> {
  try {
    const api = window.wastebook;
    refs.api = api; // before the editor: its references ask for their blocks' words as they are drawn
    linkOpener.run = (href) => { void api.openLink(href); };
    const chunk = await api.before(null);
    const editor = createEditor(page, rowsToDoc(chunk.rows, chunk.context), [Unsaved]);
    const autosave = startAutosave(editor, chunk, window.wastebook, notice);
    const path = document.querySelector<HTMLElement>('.path')!;
    startPath(editor, path, notice);
    startFormatBar(editor, document.querySelector<HTMLElement>('.format-bar')!, () => Math.max(0, notice.getBoundingClientRect().bottom, path.getBoundingClientRect().bottom));
    editor.commands.focus('end');
    // Tiptap focuses on the next animation frame. Wait for that frame (this
    // callback runs after Tiptap's) so "ready" means the caret is really there.
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    window.scrollTo(0, document.documentElement.scrollHeight); // open where you left off: the bottom
    const win = startWindow(editor, window.wastebook, autosave, chunk.atTop, notice);
    folding.run = win.fold; // the fold toggles and keys (fold.ts)
    refs.jump = (id) => { forgetTargets(); return win.jump(id); }; // a click on a reference, or on a block that refers to one (refs.ts)
    refs.back = win.back; // ⌘[
    startSearch(editor, api, (id) => refs.jump!(id)); // ⌘K
    startRefs(editor, SAVED); // how many blocks refer to each block on the page; references' copies kept up to date
    await win.ready; // more, if that is not a screenful
  } catch (e) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = `读不到数据：${(e as Error).message}`; // as text, never HTML
    page.append(p);
  }
  document.body.dataset.ready = '1';
}

// While ⌘ (Ctrl off macOS) is held, links look clickable: ⌘-click opens one (marks.ts).
const modHeld = (e: KeyboardEvent | MouseEvent) => { if (e.metaKey || e.ctrlKey) document.body.dataset.mod = '1'; else delete document.body.dataset.mod; };
for (const type of ['keydown', 'keyup', 'mousemove'] as const) window.addEventListener(type, modHeld);
window.addEventListener('blur', () => { delete document.body.dataset.mod; });

void start();
