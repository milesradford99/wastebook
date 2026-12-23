// Images on the page (step 18c). An image is a block of its own (kind
// 'image'): the picture above its line, the line its caption, which search
// and the AI read. The picture is a decoration, drawn from the block's type
// (its file and size), never part of the text. It is asked for by name at
// wb-file://img/<name>; the main process answers only for image files it
// kept itself (src/images.ts).
//
// Images come in by ⌘V (a screenshot, an image copied from another app), by
// dropping files from the Finder, and by the menu's Insert Image… The page
// hands the bytes over (images.put); the main process checks them, turns
// HEIC into JPEG, and keeps them under the hash of their bytes. Each comes
// in as a new block after the caret's block (or in place of the caret's
// block, if that is new and empty); never by changing a block's type
// (kinds.ts, keepFixed).
import { Extension } from '@tiptap/core';
import { Plugin, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { ImageType, PutImage } from '../rows.ts';
import { IMAGE_FILE } from './doc.ts';
import { W } from './lang.ts';

/** How the page reaches the main process for images, and says what went wrong; set by main.ts. */
export const images: { put: ((bytes: Uint8Array) => Promise<PutImage>) | null; warn: (msg: string) => void } = {
  put: null,
  warn: () => {},
};

/** How tall a picture is shown at most, in pixels; a taller one is shown narrower. Click it to see it whole. */
export const MAX_SHOWN_H = 480;

/** Where the window asks for image `file`. Only names of image files: anything else is not asked for at all. */
export const imageUrl = (file: string): string | null => (IMAGE_FILE.test(file) ? `wb-file://img/${file}` : null);

/**
 * The width a picture is shown at, at most (pixels): its own width, but no
 * wider than it may be at MAX_SHOWN_H tall. The column may make it narrower
 * still (CSS). The height then follows from its shape, so the room it takes
 * is known before it has loaded: nothing below it moves when it arrives.
 */
export const shownWidth = (w: number, h: number): number => Math.max(1, Math.min(w, Math.round((MAX_SHOWN_H * w) / h)));

/**
 * Put an image in: in place of the caret's block if that is a new, empty
 * line of plain text with nothing under it (just made by Enter), else as a
 * new block right after the caret's block and everything under it. The caret
 * goes into its caption. Null if the caret is not in a line.
 */
export function imageTr(state: EditorState, image: ImageType): Transaction | null {
  const { $from } = state.selection;
  if ($from.parent.type.name !== 'line') return null;
  const block = $from.node(-1);
  const at = $from.before(-1);
  const { schema } = state;
  const node = schema.nodes.block!.create({ blockType: image }, schema.nodes.line!.create());
  const tr = state.tr;
  const fresh = block.childCount === 1 && block.firstChild!.content.size === 0 && !block.attrs.blockId && !block.attrs.blockType;
  const pos = fresh ? at : $from.after(-1);
  if (fresh) tr.replaceWith(at, at + block.nodeSize, node);
  else tr.insert(pos, node);
  return tr.setSelection(TextSelection.create(tr.doc, pos + 2)).scrollIntoView();
}

/** Put the image in at the caret (see imageTr). False if it could not go there. */
export function insertImage(view: EditorView, image: ImageType): boolean {
  const tr = imageTr(view.state, image);
  if (!tr) { images.warn(W.noCaretForImage); return false; }
  view.dispatch(tr);
  view.focus();
  return true;
}

/** Hand each file to the main process to keep, then put the ones it kept in, in order. */
async function bringIn(view: EditorView, files: File[]): Promise<void> {
  if (!images.put) return;
  for (const f of files) {
    const r = await images.put(new Uint8Array(await f.arrayBuffer()));
    if (r.ok) insertImage(view, r.image);
    else images.warn(W.imageError(f.name, r.error));
  }
}

const imageFiles = (list: FileList | null | undefined): File[] =>
  [...(list ?? [])].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));

/** The picture, big, over the page; a click anywhere or Escape puts it away. */
function showLarge(file: string): void {
  const url = imageUrl(file);
  if (!url) return;
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', W.image);
  const img = document.createElement('img');
  img.src = url;
  img.alt = '';
  box.append(img);
  const close = (): void => { box.remove(); window.removeEventListener('keydown', key, true); };
  const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  box.addEventListener('mousedown', (e) => { e.preventDefault(); close(); });
  window.addEventListener('keydown', key, true);
  document.body.append(box);
}

/** The picture above an image block's line: a decoration, drawn from the block's type. */
function picture(image: ImageType): HTMLElement {
  const fig = document.createElement('div');
  fig.className = 'image';
  fig.contentEditable = 'false';
  const img = document.createElement('img');
  const url = imageUrl(image.file);
  if (url) img.src = url;
  img.alt = '';
  img.draggable = false; // the browser's own drag would carry the picture out as HTML
  img.decoding = 'async';
  // Its shape and largest width, so its room is known before it loads. CSSOM, which the CSP allows.
  img.style.aspectRatio = `${image.w} / ${image.h}`;
  img.style.setProperty('--shown-w', `${shownWidth(image.w, image.h)}px`);
  img.addEventListener('error', () => fig.classList.add('missing'));
  fig.append(img);
  fig.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // the caret stays where it is
    showLarge(image.file);
  });
  return fig;
}

export const Images = Extension.create({
  name: 'images',
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        decorations(state) {
          const decos: Decoration[] = [];
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'line') return false;
            const t = node.attrs.blockType as ImageType | null | undefined;
            if (node.type.name !== 'block' || t?.kind !== 'image') return true;
            const image = t;
            decos.push(Decoration.widget(pos + 1, () => picture(image), { side: -1, key: `image-${image.file}-${image.w}x${image.h}`, ignoreSelection: true, stopEvent: () => true }));
            const line = node.firstChild!;
            if (line.content.size === 0) decos.push(Decoration.node(pos + 1, pos + 1 + line.nodeSize, { class: 'caption-empty' }));
            return true;
          });
          return DecorationSet.create(state.doc, decos);
        },
        // Pictures on the clipboard (a screenshot, an image copied from a
        // browser) come in as images. Not when the clipboard also has text
        // of its own: a table copied from a spreadsheet carries a picture of
        // itself too, and the words are what was meant. A file copied in the
        // Finder brings its name as the text: that still counts as a picture.
        handlePaste(view, event) {
          const files = imageFiles(event.clipboardData?.files);
          if (files.length === 0) return false;
          const text = (event.clipboardData?.getData('text/plain') ?? '').trim();
          if (text !== '' && !files.some((f) => f.name === text)) return false;
          event.preventDefault();
          void bringIn(view, files);
          return true;
        },
        // Image files dropped from the Finder: put in after the block they were dropped on.
        handleDrop(view, event, _slice, moved) {
          const files = moved ? [] : imageFiles((event as DragEvent).dataTransfer?.files);
          if (files.length === 0) return false;
          event.preventDefault();
          const hit = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
          if (hit) {
            const $p = view.state.doc.resolve(hit.pos);
            if ($p.parent.type.name === 'line') view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, $p.end())));
          }
          void bringIn(view, files);
          return true;
        },
      },
    }),
  ],
});
