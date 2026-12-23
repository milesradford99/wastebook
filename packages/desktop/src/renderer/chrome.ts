// The window's own top bar and the settings (step 18c). On macOS the system's
// title bar is gone (app.ts): the window's buttons sit in this bar, which you
// drag to move the window (page.css: -webkit-app-region). On the right:
// search, keep on top, light / dark, settings.
//
// The settings belong partly to this computer (light or dark, the theme,
// keep on top: a file next to the database) and partly to the data (the
// time zone days are counted in: in the database). The main process keeps
// both and tells the page whenever either changes, from here or from the
// menu; the page only shows them (applySettings).
import { type Deleted, type Language, AGENTS, THEMES, type AgentId, type Appearance, type Settings, type SettingsPatch, type SkillStatus, type ThemeId } from '../rows.ts';
import { clock, offsetOf, timeOf, whenOf } from './clock.ts';
import { icon, PATHS } from './icons.ts';
import { W } from './lang.ts';

export type ChromeApi = {
  deleted(): Promise<Deleted>;
  restore(id: string): Promise<boolean>;
  erase(id: string | null): Promise<void>;
  settings(): Promise<Settings>;
  setSettings(patch: SettingsPatch): Promise<Settings>;
  skill(agent: AgentId): Promise<SkillStatus>;
  installSkill(agent: AgentId): Promise<SkillStatus>;
};

const ICONS = {
  search: () => icon([...PATHS.search]),
  pin: () => icon([...PATHS.pin]),
  sun: () => icon([...PATHS.sun]),
  moon: () => icon([...PATHS.moon]),
  gear: () => icon([...PATHS.settings]),
};

function button(cls: string, label: string, ic: SVGSVGElement, onPress: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `tool ${cls}`;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(ic);
  // Pressing it never takes the focus (or the caret) from the editor.
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', onPress);
  return b;
}

/** Whether the page is dark now: as set, or as the system is when it follows the system. */
const isDark = (a: Appearance): boolean => a === 'dark' || (a === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);

/**
 * Show the settings on the page: the theme (html[data-theme]), and whether
 * the window is pinned (the bar's button). Light or dark is the system's
 * job: the main process sets it for the window, and page.css follows
 * prefers-color-scheme.
 */
export function applySettings(s: Settings): void {
  document.documentElement.dataset.theme = s.theme;
  document.documentElement.dataset.appearance = s.appearance;
  clock.zone = s.timeZone;
}

/**
 * Start the top bar and the settings box. `onZone` runs when the time zone
 * changed (the page draws its days and times again); `openSearch` is ⌘K's box.
 */
export function startChrome(api: ChromeApi, first: Settings, opts: { onZone: () => void; openSearch: () => void; refocus: () => void; lead?: HTMLElement[]; saved: (or: string) => boolean; warn: (words: string) => void; show: (id: string) => void }): { open(): void; update(s: Settings): void } {
  let s = first;
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  const tools = document.createElement('div');
  tools.className = 'tools';
  const pin = button('pin', W.pinKey, ICONS.pin(), () => void set({ pinned: !s.pinned }));
  const mode = button('mode', '', ICONS.sun(), () => void set({ appearance: isDark(s.appearance) ? 'light' : 'dark' }));
  tools.append(
    ...(opts.lead ?? []), // the panel's buttons (step 22; step 47: 今天 before 事项), right before the rest
    button('find', W.searchKey, ICONS.search(), () => opts.openSearch()),
    pin,
    mode,
    button('gear', W.settingsKey, ICONS.gear(), () => open()),
  );
  bar.querySelector('.bar')!.append(tools); // the bar's row; the panel grows under it (step 22)
  // Room for the window's buttons only where the system draws them in the bar (macOS).
  if (!/Mac/.test(navigator.userAgent)) bar.classList.add('no-lights');
  const scrolled = (): void => { bar.classList.toggle('scrolled', window.scrollY > 0); };
  window.addEventListener('scroll', scrolled, { passive: true });
  scrolled();

  // The page shows the change at once; the main process's answer (what was kept) follows a few milliseconds later.
  const set = async (patch: SettingsPatch): Promise<void> => {
    if (patch.timeZone === undefined) update({ ...s, ...patch });
    update(await api.setSettings(patch));
  };

  // ----- the settings box -----
  const box = document.createElement('div');
  box.className = 'settings-box';
  box.hidden = true;
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', W.settings);
  box.append(panel);
  document.body.append(box);

  const head = document.createElement('div');
  head.className = 'head';
  const title = document.createElement('h3');
  title.textContent = W.settings;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = 'esc';
  close.setAttribute('aria-label', W.shut);
  close.addEventListener('click', () => hide());
  head.append(title, close);

  const section = (name: string): HTMLElement => {
    const sec = document.createElement('section');
    const h = document.createElement('h4');
    h.textContent = name;
    sec.append(h);
    panel.append(sec);
    return sec;
  };
  panel.append(head);

  // Appearance: three choices side by side.
  const look = section(W.look);
  const segmented = <T extends string>(choices: readonly (readonly [T, string])[], onPress: (value: T) => void): { el: HTMLElement; buttons: HTMLButtonElement[] } => {
    const el = document.createElement('div');
    el.className = 'segmented';
    el.setAttribute('role', 'radiogroup');
    const buttons = choices.map(([value, name]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.value = value;
      b.setAttribute('role', 'radio');
      b.textContent = name;
      b.addEventListener('click', () => onPress(value));
      el.append(b);
      return b;
    });
    return { el, buttons };
  };
  const check = (buttons: HTMLButtonElement[], value: string): void => {
    for (const b of buttons) b.setAttribute('aria-checked', String(b.dataset.value === value));
  };
  const { el: seg, buttons: segButtons } = segmented<Appearance>([['system', W.looks.system], ['light', W.looks.light], ['dark', W.looks.dark]], (a) => void set({ appearance: a }));
  look.append(seg);

  // The language of the app's own words; the page is loaded again in it.
  const { el: langSeg, buttons: langButtons } = segmented<Language>([['system', W.systemLanguage], ['zh', '中文'], ['en', 'English']], (l) => { if (l !== s.language) void set({ language: l }); });
  section(W.language).append(langSeg);

  // Theme: a small picture of each, drawn in its own colours (page.css reads
  // data-theme on the card as it does on the page).
  const themes = section(W.theme);
  const grid = document.createElement('div');
  grid.className = 'themes';
  grid.setAttribute('role', 'radiogroup');
  const cards = THEMES.map((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-card';
    b.dataset.theme = t.id;
    b.setAttribute('role', 'radio');
    const sample = document.createElement('span');
    sample.className = 'sample';
    const h = document.createElement('span');
    h.className = 's-head';
    h.textContent = W.sample;
    sample.append(h);
    for (const w of ['s-line', 's-line short']) {
      const row = document.createElement('span');
      row.className = 's-row';
      const dot = document.createElement('span');
      dot.className = 's-dot';
      const line = document.createElement('span');
      line.className = w;
      row.append(dot, line);
      sample.append(row);
    }
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = t.id === 'notes' ? W.notesTheme : t.name;
    b.append(sample, name);
    b.addEventListener('click', () => void set({ theme: t.id as ThemeId }));
    grid.append(b);
    return b;
  });
  themes.append(grid);

  // Pinning the window on top is not here: the bar's pin and the menu (⌘⇧P) do it (step 18c's review).

  // The time zone days are counted in.
  const tz = section(W.zone);
  const now = document.createElement('div');
  now.className = 'zone-now';
  const useSystem = document.createElement('button');
  useSystem.type = 'button';
  useSystem.className = 'link-button';
  useSystem.addEventListener('click', () => void set({ timeZone: s.systemZone }));
  const filter = document.createElement('input');
  filter.type = 'search';
  filter.className = 'zone-filter';
  filter.placeholder = W.searchZone;
  filter.setAttribute('aria-label', W.searchZone);
  const list = document.createElement('div');
  list.className = 'zones';
  list.setAttribute('role', 'listbox');
  tz.append(now, useSystem, filter, list);
  const ZONES: string[] = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();
  if (!ZONES.includes('UTC')) ZONES.push('UTC');
  const drawZones = (): void => {
    const q = filter.value.trim().toLowerCase().replace(/\s+/g, '_');
    const found = q === '' ? [] : ZONES.filter((z) => z.toLowerCase().includes(q)).slice(0, 40);
    list.replaceChildren(...found.map((z) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'zone';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(z === s.timeZone));
      const n = document.createElement('span');
      n.textContent = z.replaceAll('_', ' ');
      const o = document.createElement('span');
      o.className = 'offset';
      o.textContent = `${offsetOf(z)} · ${timeOf(Date.now(), z)}`;
      b.append(n, o);
      b.addEventListener('click', () => { filter.value = ''; drawZones(); void set({ timeZone: z }); });
      return b;
    }));
    list.hidden = found.length === 0;
  };
  filter.addEventListener('input', drawZones);

  // Step 18d: the skill an agent uses to read the notes and review them into
  // the panel. Which agent, where its link is, what it points at now, and a
  // button to point it at this app and this database (src/skill.ts). Read
  // each time the box opens or another agent is chosen: another app may have
  // taken the link over since.
  const skillBox = section(W.skill);
  skillBox.classList.add('skill');
  let agent: AgentId = AGENTS[0].id;
  const { el: agentSeg, buttons: agentButtons } = segmented<AgentId>(AGENTS.map((a) => [a.id, a.name] as const), (a) => {
    if (a === agent) return;
    agent = a;
    readSkill();
  });
  const state = document.createElement('div');
  state.className = 'skill-state';
  const details = document.createElement('div');
  details.className = 'skill-details';
  const install = document.createElement('button');
  install.type = 'button';
  install.className = 'link-button';
  install.textContent = W.install;
  skillBox.append(agentSeg, state, details, install);
  const drawSkill = (k: SkillStatus): void => {
    state.textContent = k.error ? W.installFailed(k.error) : W.skillState[k.state];
    state.classList.toggle('error', k.error !== undefined);
    const rows: [string, string][] = [[W.place, k.link], ...(k.db
      ? [[W.data, k.db], ['App', `${k.app ?? ''}${k.version ? ` ${k.version}` : ''}`]] as [string, string][]
      : k.state === 'other' && k.to ? [[W.pointsTo, k.to]] as [string, string][] : [])];
    details.replaceChildren(...rows.map(([name, value]) => {
      const row = document.createElement('div');
      const n = document.createElement('span');
      n.className = 'offset';
      n.textContent = name;
      const v = document.createElement('span');
      v.textContent = value;
      row.append(n, v);
      return row;
    }));
    install.hidden = k.state === 'this' || k.state === 'taken';
  };
  // An answer about an agent no longer chosen is not shown under another's name.
  const showSkill = (of: AgentId, answer: Promise<SkillStatus>): void => { void answer.then((k) => { if (of === agent) drawSkill(k); }); };
  const readSkill = (): void => { check(agentButtons, agent); showSkill(agent, api.skill(agent)); };
  install.addEventListener('click', () => showSkill(agent, api.installSkill(agent)));

  // What was deleted (ADR 0008): back on the page, or erased for good. Last,
  // and only when there is something. Read each time the box opens.
  const gone = section(W.deleted);
  gone.classList.add('deleted');
  const readGone = (): void => { void api.deleted().then((d) => {
    gone.hidden = d.total === 0;
    const act = (cls: string, words: string, run: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = words;
      b.addEventListener('click', run);
      return b;
    };
    const span = (cls: string, words: string): HTMLElement => { const e = document.createElement('span'); e.className = cls; e.textContent = words; return e; };
    const eraseIt = (id: string | null): void => { if (opts.saved(W.unsavedNoErase)) void api.erase(id); };
    const rows = d.rows.map((r) => {
      const row = document.createElement('div');
      row.className = 'gone-row';
      const blank = r.text === '';
      row.append(
        span(blank ? 'words empty' : 'words', blank ? (r.image ? W.image : W.emptyBlock) : r.text),
        span('offset', [r.under ? W.withUnder(r.under) : '', W.deletedAt(whenOf(r.at))].filter(Boolean).join(' · ')),
        act('link-button', W.restore, () => {
          if (!opts.saved(W.unsavedNoJump)) return;
          void api.restore(r.id).then((ok) => { if (!ok) { opts.warn(W.notRestored); readGone(); return; } hide(); opts.show(r.id); });
        }),
        act('link-button danger', W.erase, () => eraseIt(r.id)),
      );
      return row;
    });
    gone.replaceChildren(gone.firstChild!, ...rows, act('link-button danger', `${W.eraseAll} · ${d.total}`, () => eraseIt(null)));
  }); };

  const draw = (): void => {
    check(segButtons, s.appearance);
    check(langButtons, s.language);
    for (const c of cards) c.setAttribute('aria-checked', String(c.dataset.theme === s.theme));
    now.replaceChildren();
    const z = document.createElement('strong');
    z.textContent = s.timeZone.replaceAll('_', ' ');
    const o = document.createElement('span');
    o.className = 'offset';
    o.textContent = `${offsetOf(s.timeZone)} · ${timeOf(Date.now(), s.timeZone)}`;
    now.append(z, o);
    useSystem.hidden = s.systemZone === s.timeZone;
    useSystem.textContent = W.useSystemZone(s.systemZone.replaceAll('_', ' '), offsetOf(s.systemZone));
    drawZones();
    pin.setAttribute('aria-pressed', String(s.pinned));
    const dark = isDark(s.appearance);
    mode.replaceChildren(dark ? ICONS.moon() : ICONS.sun());
    mode.title = dark ? W.toLight : W.toDark;
    mode.setAttribute('aria-label', mode.title);
  };

  const update = (next: Settings): void => {
    const zoneChanged = next.timeZone !== s.timeZone;
    s = next;
    applySettings(s);
    draw();
    if (zoneChanged) opts.onZone();
  };

  const open = (): void => {
    if (!box.hidden) { hide(); return; }
    box.hidden = false;
    draw();
    readSkill();
    readGone();
    filter.value = '';
    drawZones();
    (segButtons.find((b) => b.dataset.value === s.appearance) ?? segButtons[0]!).focus();
  };
  const hide = (): void => {
    if (box.hidden) return;
    box.hidden = true;
    opts.refocus();
  };
  box.addEventListener('mousedown', (e) => { if (e.target === box) { e.preventDefault(); hide(); } });
  window.addEventListener('keydown', (e) => { if (!box.hidden && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); } }, true);
  // The system turned dark or light while following it: the bar's icon follows.
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => draw());

  applySettings(s);
  draw();
  return { open, update };
}
