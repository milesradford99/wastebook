// Step 41: what the bar at the window's bottom (habit-bar.ts) takes of the
// window, in px; 0 when it is not there. The page's part of the window ends
// above it: the editor's own scrolling keeps the caret over it (editor.ts),
// dragging scrolls from its edge (drag.ts), the panel leaves the page its
// room above it (panel.ts). Imports nothing, so Node's tests load it.
export const foot = { h: 0 };
