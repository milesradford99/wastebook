// The page: loads the bottom of the stream into the editor, puts the caret at
// the end, ready to type, saves as you go, slides the window as you scroll
// (loading near an edge, unloading far from it), and
// shows the blocks the top row sits in at the top of the window, and floats
// the format bar over selected words.
import type { FoldRequest, FoldResult, PageBelow, PageChunk, SaveBatch, SaveResult } from '../rows.ts';
import { startAutosave, Unsaved } from './autosave.ts';
import { rowsToDoc } from './doc.ts';
import { createEditor } from './editor.ts';
import { startFormatBar } from './format-bar.ts';
import { folding } from './fold.ts';
import { startWindow } from './load.ts';
import { startPath } from './path.ts';

declare global {
  interface Window {
    wastebook: { before(id: string | null): Promise<PageChunk>; after(id: string | null): Promise<PageBelow>; save(batch: SaveBatch): SaveResult; fold(req: FoldRequest): FoldResult };
  }
}

const page = document.getElementById('page')!;
const notice = document.querySelector<HTMLElement>('.notice')!;

async function start(): Promise<void> {
  try {
    const chunk = await window.wastebook.before(null);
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
    await win.ready; // more, if that is not a screenful
  } catch (e) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = `读不到数据：${(e as Error).message}`; // as text, never HTML
    page.append(p);
  }
  document.body.dataset.ready = '1';
}

void start();
