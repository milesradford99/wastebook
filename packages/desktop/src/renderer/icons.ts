// The app's small line icons (the top bar, the format bar, the / menu): 16 by 16, drawn
// in the text's colour with one stroke width (page.css: `.tool svg`,
// `.format-bar svg`), so they read as one set.

const SVG = 'http://www.w3.org/2000/svg';

/** A small line icon, 16 by 16, in the text's colour. Paths only: built with the DOM, never from HTML. */
export function icon(paths: string[], fill = false): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    if (fill) p.setAttribute('fill', 'currentColor');
    svg.append(p);
  }
  return svg;
}

/** The icons' paths. */
export const PATHS = {
  search: ['M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9Z', 'M10.3 10.3 13.5 13.5'],
  pin: ['M6 2.5h4l-.6 4 2.1 2.1v1H4.5v-1L6.6 6.5Z', 'M8 9.6v4'],
  sun: ['M8 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z', 'M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1'],
  moon: ['M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8Z'],
  // Settings: two sliders, each with its knob.
  settings: ['M2.5 5.5h6M12.5 5.5h1', 'M10.5 3.7a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6Z', 'M2.5 10.5h1M7.5 10.5h6', 'M5.5 8.7a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6Z'],
  bold: ['M4.5 2.8h4.2a2.6 2.6 0 0 1 0 5.2H4.5Z', 'M4.5 8h4.8a2.6 2.6 0 0 1 0 5.2H4.5Z'],
  italic: ['M7 2.8h5.5M3.5 13.2H9M9.75 2.8 6.25 13.2'],
  strike: ['M11.2 4.6C10.6 3.5 9.4 2.8 8 2.8c-1.8 0-3.1 1-3.1 2.4 0 .9.5 1.6 1.6 2.1', 'M2.5 8h11', 'M10.8 9.6c.3.4.4.8.4 1.3 0 1.4-1.4 2.3-3.2 2.3-1.5 0-2.7-.7-3.2-1.7'],
  code: ['M5.5 4.5 2 8l3.5 3.5', 'M10.5 4.5 14 8l-3.5 3.5'],
  link: ['M6.8 9.2a2.8 2.8 0 0 0 4 0l2.1-2.1a2.8 2.8 0 0 0-4-4l-.9.9', 'M9.2 6.8a2.8 2.8 0 0 0-4 0l-2.1 2.1a2.8 2.8 0 0 0 4 4l.9-.9'],
  // Plain text: a T.
  paragraph: ['M3.5 3.5h9M8 3.5v9'],
  // A reference: the arrow its chip on the page starts with (page.css .ref::before).
  ref: ['M4.5 11.5 11.5 4.5', 'M5.5 4.5h6v6'],
  // H and the level, the digit a little smaller than the letter.
  h1: ['M2.5 3.5v9M8.5 3.5v9M2.5 8h6', 'M11.2 7.6 13 6.5v6'],
  h2: ['M2.5 3.5v9M8.5 3.5v9M2.5 8h6', 'M10.8 7.6c.2-.7.8-1.1 1.6-1.1.9 0 1.5.6 1.5 1.4 0 1.5-3.1 2.3-3.1 4.6h3.2'],
  h3: ['M2.5 3.5v9M8.5 3.5v9M2.5 8h6', 'M10.9 6.5h2.9l-1.6 2.1c1.1 0 1.8.7 1.8 1.7 0 1.3-.9 2.2-2.1 2.2-.7 0-1.3-.3-1.6-.9'],
  // A to-do: the box with its tick. A quote: the bar down its left, its lines.
  todo: ['M4 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5Z', 'M5.4 8.2 7.2 10l3.4-3.9'],
  quote: ['M3 3v10', 'M6.5 4.5h7M6.5 8h7M6.5 11.5h4.5'],
  // An item (steps 24 and 25): a flag, on a block an item holds.
  item: ['M4 13.5V2.8', 'M4 3h7.8l-2 2.9 2 2.9H4'],
  // Step 53: an item done, on the panel; and the bar's timer, not started.
  done: ['M3 8.5 6.5 12 13 4.5'],
  play: ['M5 3.2v9.6L13 8Z'],
  // Step 25b: an item's blocks folded on the panel (two chevrons, down: there is more) and open (up: fold them again).
  unfold: ['M5 3.5 8 6.5l3-3', 'M5 8.5 8 11.5l3-3'],
  fold: ['M5 7.5 8 4.5l3 3', 'M5 12.5 8 9.5l3 3'],
} as const satisfies Record<string, readonly string[]>;
