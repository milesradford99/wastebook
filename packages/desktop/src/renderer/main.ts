// The page: loads the bottom of the stream into the editor and puts the caret
// at the end, ready to type. Nothing is saved yet (step 12).
import type { PageRow } from '../rows.ts';
import { rowsToDoc } from './doc.ts';
import { createEditor } from './editor.ts';

declare global {
  interface Window {
    wastebook: { tail(): Promise<PageRow[]> };
  }
}

const page = document.getElementById('page')!;

async function start(): Promise<void> {
  try {
    const editor = createEditor(page, rowsToDoc(await window.wastebook.tail()));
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
