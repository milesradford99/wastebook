// The page: loads the bottom of the stream into the editor, puts the caret at
// the end, ready to type, and saves as you go.
import type { PageRow, SaveBatch, SaveResult } from '../rows.ts';
import { startAutosave, Unsaved } from './autosave.ts';
import { rowsToDoc } from './doc.ts';
import { createEditor } from './editor.ts';

declare global {
  interface Window {
    wastebook: { tail(): Promise<PageRow[]>; save(batch: SaveBatch): SaveResult };
  }
}

const page = document.getElementById('page')!;
const notice = document.querySelector<HTMLElement>('.notice')!;

async function start(): Promise<void> {
  try {
    const rows = await window.wastebook.tail();
    const editor = createEditor(page, rowsToDoc(rows), [Unsaved]);
    startAutosave(editor, rows, window.wastebook, notice);
    editor.commands.focus('end');
    // Tiptap focuses on the next animation frame. Wait for that frame (this
    // callback runs after Tiptap's) so "ready" means the caret is really there.
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
  } catch (e) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = `读不到数据：${(e as Error).message}`; // as text, never HTML
    page.append(p);
  }
  window.scrollTo(0, document.documentElement.scrollHeight); // open where you left off: the bottom
  document.body.dataset.ready = '1';
}

void start();
