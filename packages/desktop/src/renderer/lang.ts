// The language the page is in: said in its own address (`?lang=en`, app.ts)
// so it is known before anything is drawn. Changing it in the settings loads
// the page again. In Node's tests there is no address: Chinese.
import { wordsFor, type Lang } from '../words.ts';

const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lang');
export const LANG: Lang = asked === 'en' ? 'en' : 'zh';
/** On a Mac (Node's tests count as one): its keys are ⌘, ⇧ and ⌥. */
export const MAC = typeof location === 'undefined' || navigator.userAgent.includes('Mac OS');
/** The words, in that language, its keys as this system writes them. */
export const W = wordsFor(MAC)[LANG];
