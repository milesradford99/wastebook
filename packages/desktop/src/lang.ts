// The language the main process speaks now (its menus, its boxes, what an
// image is refused with): set by app.ts from the settings. The page has its
// own (renderer/lang.ts), told in its address as it loads.
import { wordsFor, type Lang, type Words } from './words.ts';

const WORDS = wordsFor(process.platform === 'darwin');
let now: Lang = 'zh';
export const speak = (l: Lang): void => { now = l; };
export const lang = (): Lang => now;
export const w = (): Words => WORDS[now];
