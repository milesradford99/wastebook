// The page's only door to the main process. Sandboxed preloads cannot load
// .ts or ES modules, so this one file is plain CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wastebook', {
  /** The rows just above block `id` (null: the bottom of the page): { context, rows, atTop }, rows as { id, depth, text, createdAt, rev }. */
  before: (id) => ipcRenderer.invoke('page:before', id),
  /** The rows just below block `id`: { parent, rows, atBottom }. */
  after: (id) => ipcRenderer.invoke('page:after', id),
  /** Write the page's changes: { ops: [...] } in, what was done out. Waits for the answer. */
  save: (batch) => ipcRenderer.sendSync('page:save', batch),
  /** Fold or unfold a block: { id, collapsed, fit } in; { ok, below } or { ok: false, reason } out. Waits for the answer. */
  fold: (req) => ipcRenderer.sendSync('page:fold', req),
  // Step 17: links and references.
  /** Open a link outside the app (http, https, mailto only; checked again there): true if it was opened. */
  openLink: (url) => ipcRenderer.invoke('link:open', url),
  /** The blocks these references point at, as they are now: [{ id, text, own, gone? }]. */
  targets: (ids) => ipcRenderer.invoke('page:targets', ids),
  /** Blocks for the (( box and the search box (at most `limit`, default 8): [{ id, text, createdAt, path? }], own words first, then newest first. */
  search: (query, limit) => ipcRenderer.invoke('page:search', query, limit),
  /** The blocks that refer to block `id`: [{ id, text, createdAt, path? }], newest first. */
  referrers: (id) => ipcRenderer.invoke('page:referrers', id),
  /** How many blocks refer to each of these: [[id, n], ...]; blocks nothing refers to are left out. */
  counts: (ids) => ipcRenderer.invoke('page:counts', ids),
  /** The page around block `id`, to jump there: { ok, context, rows, atTop, atBottom }. Waits for the answer. */
  around: (id) => ipcRenderer.sendSync('page:around', id),
});
