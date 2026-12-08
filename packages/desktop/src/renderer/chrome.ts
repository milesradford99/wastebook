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
import { THEMES, type Appearance, type Settings, type SettingsPatch, type ThemeId } from '../rows.ts';
import { clock, offsetOf, timeOf } from './clock.ts';

export type ChromeApi = {
  settings(): Promise<Settings>;
  setSettings(patch: SettingsPatch): Promise<Settings>;
};

const SVG = 'http://www.w3.org/2000/svg';

/** A small line icon, 16 by 16, in the text's colour. Paths only: built with the DOM, never from HTML. */
function icon(paths: string[], fill = false): SVGSVGElement {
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

const ICONS = {
  search: () => icon(['M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9Z', 'M10.3 10.3 13.5 13.5']),
  pin: () => icon(['M6 2.5h4l-.6 4 2.1 2.1v1H4.5v-1L6.6 6.5Z', 'M8 9.6v4']),
  sun: () => icon(['M8 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z', 'M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1']),
  moon: () => icon(['M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8Z']),
  gear: () => icon(['M8 5.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4Z', 'M8 1.5l1.1 1.7 2-.4.4 2 1.7 1.1-1 1.8 1 1.8-1.7 1.1-.4 2-2-.4L8 14.5l-1.1-1.8-2 .4-.4-2-1.7-1.1 1-1.8-1-1.8 1.7-1.1.4-2 2 .4Z']),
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
export function startChrome(api: ChromeApi, first: Settings, opts: { onZone: () => void; openSearch: () => void; refocus: () => void }): { open(): void; update(s: Settings): void } {
  let s = first;
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  const tools = document.createElement('div');
  tools.className = 'tools';
  const pin = button('pin', '窗口置顶（⌘⇧P）', ICONS.pin(), () => void set({ pinned: !s.pinned }));
  const mode = button('mode', '', ICONS.sun(), () => void set({ appearance: isDark(s.appearance) ? 'light' : 'dark' }));
  tools.append(
    button('find', '搜索（⌘K）', ICONS.search(), () => opts.openSearch()),
    pin,
    mode,
    button('gear', '设置（⌘,）', ICONS.gear(), () => open()),
  );
  bar.append(tools);
  // Room for the window's buttons only where the system draws them in the bar (macOS).
  if (!/Mac/.test(navigator.userAgent)) bar.classList.add('no-lights');
  const scrolled = (): void => { bar.classList.toggle('scrolled', window.scrollY > 0); };
  window.addEventListener('scroll', scrolled, { passive: true });
  scrolled();

  const set = async (patch: SettingsPatch): Promise<void> => { update(await api.setSettings(patch)); };

  // ----- the settings box -----
  const box = document.createElement('div');
  box.className = 'settings-box';
  box.hidden = true;
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '设置');
  box.append(panel);
  document.body.append(box);

  const head = document.createElement('div');
  head.className = 'head';
  const title = document.createElement('h3');
  title.textContent = '设置';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = 'esc';
  close.setAttribute('aria-label', '关闭');
  close.addEventListener('click', () => hide());
  head.append(title, close);

  const section = (name: string, hint?: string): HTMLElement => {
    const sec = document.createElement('section');
    const h = document.createElement('h4');
    h.textContent = name;
    sec.append(h);
    if (hint) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = hint; sec.append(p); }
    panel.append(sec);
    return sec;
  };
  panel.append(head);

  // Appearance: three choices side by side.
  const look = section('外观');
  const seg = document.createElement('div');
  seg.className = 'segmented';
  seg.setAttribute('role', 'radiogroup');
  const segButtons = (['system', 'light', 'dark'] as const).map((a) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.value = a;
    b.setAttribute('role', 'radio');
    b.textContent = { system: '跟随系统', light: '浅色', dark: '深色' }[a];
    b.addEventListener('click', () => void set({ appearance: a }));
    seg.append(b);
    return b;
  });
  look.append(seg);

  // Theme: a small picture of each, drawn in its own colours (page.css reads
  // data-theme on the card as it does on the page).
  const themes = section('主题', '照这几个 App 各自的默认样子做的，每个都有浅色和深色。');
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
    h.textContent = 'Aa 标题';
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
    name.textContent = t.name;
    b.append(sample, name);
    b.addEventListener('click', () => void set({ theme: t.id as ThemeId }));
    grid.append(b);
    return b;
  });
  themes.append(grid);

  // The window.
  const win = section('窗口');
  const pinRow = document.createElement('label');
  pinRow.className = 'switch-row';
  const pinText = document.createElement('span');
  pinText.textContent = '窗口置顶：总在其他窗口前面';
  const pinBox = document.createElement('input');
  pinBox.type = 'checkbox';
  pinBox.className = 'switch';
  pinBox.addEventListener('change', () => void set({ pinned: pinBox.checked }));
  pinRow.append(pinText, pinBox);
  win.append(pinRow);

  // The time zone days are counted in.
  const tz = section('日期与时间', '每天的分隔和每块的时间按这个时区算。这个设置跟着数据走，不跟着电脑走：出门在外也还是按它分日子。');
  const now = document.createElement('div');
  now.className = 'zone-now';
  const useSystem = document.createElement('button');
  useSystem.type = 'button';
  useSystem.className = 'link-button';
  useSystem.addEventListener('click', () => void set({ timeZone: s.systemZone }));
  const filter = document.createElement('input');
  filter.type = 'search';
  filter.className = 'zone-filter';
  filter.placeholder = '搜时区：Shanghai、Tokyo、New York、UTC…';
  filter.setAttribute('aria-label', '搜时区');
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

  const draw = (): void => {
    for (const b of segButtons) b.setAttribute('aria-checked', String(b.dataset.value === s.appearance));
    for (const c of cards) c.setAttribute('aria-checked', String(c.dataset.theme === s.theme));
    pinBox.checked = s.pinned;
    now.replaceChildren();
    const z = document.createElement('strong');
    z.textContent = s.timeZone.replaceAll('_', ' ');
    const o = document.createElement('span');
    o.className = 'offset';
    o.textContent = `${offsetOf(s.timeZone)} · 现在 ${timeOf(Date.now(), s.timeZone)}`;
    now.append(z, o);
    useSystem.hidden = s.systemZone === s.timeZone;
    useSystem.textContent = `改用这台电脑的时区（${s.systemZone.replaceAll('_', ' ')}，${offsetOf(s.systemZone)}）`;
    drawZones();
    pin.setAttribute('aria-pressed', String(s.pinned));
    const dark = isDark(s.appearance);
    mode.replaceChildren(dark ? ICONS.moon() : ICONS.sun());
    mode.title = dark ? '换成浅色' : '换成深色';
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
