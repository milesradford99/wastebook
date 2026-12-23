// This computer's settings (step 18c): light or dark, the theme, whether the
// window stays on top; and (step 22) whether the panel shows, and how tall;
// (step 40b) which of its sections are folded; (step 47) whether it shows the
// items or the day's timeline, and the timeline's own height. A small JSON file next to the database (settings.json),
// never in Chromium's folder (~/Library/Caches/Wastebook, which cleaners may
// empty). The time zone is not here: it belongs to the space, in the
// database, so every device counts days the same way (Store.setTimeZone).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { APPEARANCES, DEFAULT_THEME, LANGUAGES, PANEL_SECTIONS, PANEL_SHARE, PANEL_VIEWS, THEMES, type Appearance, type Language, type PanelSection, type PanelView, type ThemeId } from './rows.ts';

export type LocalSettings = { language: Language; appearance: Appearance; theme: ThemeId; pinned: boolean; panel: boolean; panelShare: number; panelFolded: PanelSection[]; panelView: PanelView; dayShare: number };

export const DEFAULTS: LocalSettings = { language: 'system', appearance: 'system', theme: DEFAULT_THEME, pinned: false, panel: true, panelShare: PANEL_SHARE.initial, panelFolded: [], panelView: 'items', dayShare: PANEL_SHARE.initial };

const isAppearance = (v: unknown): v is Appearance => (APPEARANCES as readonly unknown[]).includes(v);
const isTheme = (v: unknown): v is ThemeId => THEMES.some((t) => t.id === v);
const isLanguage = (v: unknown): v is Language => (LANGUAGES as readonly unknown[]).includes(v);
/** The panel's sections folded: each one known, once; kept in the panel's order, so the same set is always written the same way. */
const isFolded = (v: unknown): v is PanelSection[] => Array.isArray(v) && v.every((x) => (PANEL_SECTIONS as readonly unknown[]).includes(x)) && new Set(v).size === v.length;
const inOrder = (v: PanelSection[]): PanelSection[] => PANEL_SECTIONS.filter((x) => v.includes(x));
const isView = (v: unknown): v is PanelView => (PANEL_VIEWS as readonly unknown[]).includes(v);
const isShare = (v: unknown): v is number => typeof v === 'number' && v >= PANEL_SHARE.min && v <= PANEL_SHARE.max;

/**
 * The settings in a file, each checked on its own: one that is missing or
 * not understood (written by hand, or by a later version) falls back to its
 * default, and the others are kept.
 */
export function parseLocal(v: unknown): LocalSettings {
  const o = typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  return {
    language: isLanguage(o.language) ? o.language : DEFAULTS.language,
    appearance: isAppearance(o.appearance) ? o.appearance : DEFAULTS.appearance,
    theme: isTheme(o.theme) ? o.theme : DEFAULTS.theme,
    pinned: typeof o.pinned === 'boolean' ? o.pinned : DEFAULTS.pinned,
    panel: typeof o.panel === 'boolean' ? o.panel : DEFAULTS.panel,
    panelShare: isShare(o.panelShare) ? o.panelShare : DEFAULTS.panelShare,
    panelFolded: isFolded(o.panelFolded) ? inOrder(o.panelFolded) : DEFAULTS.panelFolded,
    panelView: isView(o.panelView) ? o.panelView : DEFAULTS.panelView,
    dayShare: isShare(o.dayShare) ? o.dayShare : DEFAULTS.dayShare,
  };
}

/**
 * What the page sent to change: only these keys, each a value it may take
 * (the time zone is checked by the store). Anything else is refused whole.
 */
export function parsePatch(v: unknown): Partial<LocalSettings> & { timeZone?: string } {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('settings: expected an object');
  const o = v as Record<string, unknown>;
  const out: Partial<LocalSettings> & { timeZone?: string } = {};
  for (const [k, x] of Object.entries(o)) {
    if (k === 'language' && isLanguage(x)) out.language = x;
    else if (k === 'appearance' && isAppearance(x)) out.appearance = x;
    else if (k === 'theme' && isTheme(x)) out.theme = x;
    else if (k === 'pinned' && typeof x === 'boolean') out.pinned = x;
    else if (k === 'panel' && typeof x === 'boolean') out.panel = x;
    else if (k === 'panelShare' && isShare(x)) out.panelShare = x;
    else if (k === 'panelFolded' && isFolded(x)) out.panelFolded = inOrder(x); // step 40b
    else if (k === 'panelView' && isView(x)) out.panelView = x; // step 47
    else if (k === 'dayShare' && isShare(x)) out.dayShare = x;
    else if (k === 'timeZone' && typeof x === 'string' && x.length <= 64) out.timeZone = x;
    else throw new Error(`settings: ${k} cannot be set to ${JSON.stringify(x)}`);
  }
  return out;
}

/** The settings in `path`; the defaults if there is no file, or it cannot be read. */
export function loadLocal(path: string): LocalSettings {
  try {
    return parseLocal(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return { ...DEFAULTS };
  }
}

/**
 * The first time a version that has a language opens notes: written down at
 * once, so it is asked only then. Notes from before it had one were in a
 * Chinese app and stay so, whatever the computer's language; new notes follow
 * the computer. `hadNotes`: the database was there before it was opened.
 */
export function settleLanguage(path: string, s: LocalSettings, hadNotes: boolean): LocalSettings {
  let known = false;
  try { known = isLanguage((JSON.parse(readFileSync(path, 'utf8')) as { language?: unknown }).language); } catch { /* no file, or not one we wrote */ }
  if (known) return s;
  const settled = { ...s, language: hadNotes ? 'zh' as const : 'system' as const };
  saveLocal(path, settled);
  return settled;
}

/** Write the settings to `path`: to a new file first, then renamed over it, so a crash leaves the old file or the new one, never half of one. */
export function saveLocal(path: string, s: LocalSettings): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n');
  renameSync(tmp, path);
}
