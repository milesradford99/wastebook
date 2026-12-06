// The page's only door to the main process. Sandboxed preloads cannot load
// .ts or ES modules, so this one file is plain CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wastebook', {
  /** The bottom of the page: [{ id, depth, text, createdAt }]. */
  tail: () => ipcRenderer.invoke('page:tail'),
});
