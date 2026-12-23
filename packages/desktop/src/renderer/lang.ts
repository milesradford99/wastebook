// The language the page is in: said in its own address (`?lang=en`, app.ts)
// so it is known before anything is drawn. Changing it in the settings loads
// the page again. In Node's tests there is no address: Chinese.
import { WORDS, type Lang } from '../words.ts';

const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lang');
export const LANG: Lang = asked === 'en' ? 'en' : 'zh';
/** The words, in that language. */
export const W = WORDS[LANG];
