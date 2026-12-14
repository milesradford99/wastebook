// Electron entry for perf.ts: opens the real window (shown: a hidden window
// draws no frames) on WASTEBOOK_DB and plays each scenario with real input
// events, recording a Chromium trace and a CPU profile. Prints, per
// scenario: frames and how many missed their slot, the longest frame, input
// latency (Event Timing: from the key to the frame that shows it), where the
// main thread spent its time, and the functions that took longest.
import { app, type WebContents } from 'electron';
import { writeFileSync } from 'node:fs';
import { openWindow } from './src/app.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type TraceEvent = { name: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: Record<string, any>; cat?: string };
type Profile = { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }[]; samples: number[]; timeDeltas: number[] };

const COLLECT = `(() => {
  const p = window.__perf = { on: false, frames: [], events: [], keys: 0 };
  const loop = (t) => { if (p.on) p.frames.push(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  new PerformanceObserver((list) => {
    if (!p.on) return;
    for (const e of list.getEntries()) p.events.push({ name: e.name, d: e.duration, wait: e.processingStart - e.startTime, run: e.processingEnd - e.processingStart });
  }).observe({ type: 'event', durationThreshold: 16, buffered: false });
  for (const t of ['keydown', 'wheel', 'mousedown']) addEventListener(t, () => { if (p.on) p.keys++; }, { capture: true });
  return true;
})()`;

const SCENARIOS: Record<string, (wc: WebContents, js: (c: string) => Promise<any>) => Promise<void>> = {
  // A fast typist at the end of the page: 240 characters, a key every 45 ms.
  async type(wc) {
    for (let i = 0; i < 240; i++) {
      const ch = 'the quick brown fox jumps over the lazy dog '[i % 44]!;
      wc.sendInputEvent({ type: 'keyDown', keyCode: ch === ' ' ? 'Space' : ch });
      wc.sendInputEvent({ type: 'char', keyCode: ch });
      wc.sendInputEvent({ type: 'keyUp', keyCode: ch === ' ' ? 'Space' : ch });
      await sleep(45);
    }
    await sleep(900); // the autosave after the last key
  },
  // New blocks: Enter, a few words, 40 times.
  async enter(wc) {
    for (let i = 0; i < 40; i++) {
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      wc.sendInputEvent({ type: 'char', keyCode: '\r' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      await sleep(60);
      for (const ch of 'note ' + i) {
        wc.sendInputEvent({ type: 'keyDown', keyCode: ch === ' ' ? 'Space' : ch });
        wc.sendInputEvent({ type: 'char', keyCode: ch });
        wc.sendInputEvent({ type: 'keyUp', keyCode: ch === ' ' ? 'Space' : ch });
        await sleep(45);
      }
    }
    await sleep(900);
  },
  // A trackpad flick up through the notes (loading as it goes), then back down.
  async scroll(wc, js) {
    const [w, h] = await js(`[innerWidth, innerHeight]`);
    for (const dir of [1, -1]) {
      for (let i = 0; i < 180; i++) {
        wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(w / 2), y: Math.round(h / 2), deltaX: 0, deltaY: dir * 60, canScroll: true } as any);
        await sleep(16);
      }
      await sleep(400);
    }
  },
  // With the panel shown, an item's blocks between its first and last opened
  // and closed (the chevrons on its thread), and where it stands opened whole.
  async fold(wc, js) {
    const click = async (sel: string, k: number) => {
      const r = await js(`(() => { const e = document.querySelectorAll(${JSON.stringify(sel)})[${k}]; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`);
      if (!r) return false;
      wc.sendInputEvent({ type: 'mouseDown', x: r[0], y: r[1], button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: r[0], y: r[1], button: 'left', clickCount: 1 });
      await sleep(700);
      return true;
    };
    if (!(await js(`!document.querySelector('.pane').hidden`))) await click('.topbar .bar button', 0);
    for (const k of [0, 1, 0, 1]) await click('.pane .fold', k % 2 === 0 ? 0 : 0);
    await click('.pane .quote.cut', 0);
    await click('.pane .quote.cut', 0);
    await click('.topbar .bar button', 0); // hidden again for what follows
  },
  // The panel shown and hidden, four times.
  async panel(wc, js) {
    for (let i = 0; i < 4; i++) {
      const r = await js(`(() => { const b = document.querySelector('.topbar .bar button'); if (!b) return null; const r = b.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`);
      if (!r) return;
      wc.sendInputEvent({ type: 'mouseDown', x: r[0], y: r[1], button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: r[0], y: r[1], button: 'left', clickCount: 1 });
      await sleep(700);
    }
  },
};

const pct = (xs: number[], p: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };
const r1 = (x: number) => Math.round(x * 10) / 10;

function mainThread(events: TraceEvent[]): { pid: number; tid: number } | null {
  // The page's renderer main thread: the one running our script with the most work.
  const named = events.filter((e) => e.ph === 'M' && e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
  let best: { pid: number; tid: number; n: number } | null = null;
  for (const m of named) {
    const n = events.filter((e) => e.pid === m.pid && e.tid === m.tid && e.ph === 'X').length;
    if (!best || n > best.n) best = { pid: m.pid, tid: m.tid, n };
  }
  return best;
}

function breakdown(events: TraceEvent[]) {
  const t = mainThread(events);
  if (!t) return null;
  const mine = events.filter((e) => e.pid === t.pid && e.tid === t.tid && e.ph === 'X' && e.dur !== undefined);
  const sum = (names: string[]) => mine.filter((e) => names.includes(e.name)).reduce((a, e) => a + e.dur!, 0) / 1000;
  // Top-level tasks only: RunTask and ThreadControllerImpl::RunTask nest.
  const all = mine.filter((e) => e.name === 'ThreadControllerImpl::RunTask' || e.name === 'RunTask').sort((a, b) => a.ts - b.ts || b.dur! - a.dur!);
  const tasks: TraceEvent[] = [];
  for (const e of all) if (!tasks.length || e.ts >= tasks.at(-1)!.ts + tasks.at(-1)!.dur!) tasks.push(e);
  const busy = tasks.reduce((a, e) => a + e.dur!, 0) / 1000;
  const long = tasks.filter((e) => e.dur! > 16_000).map((e) => e.dur! / 1000);
  // A layout or style pass inside script: forced synchronously by a read.
  const forced = mine.filter((e) => (e.name === 'Layout' || e.name === 'UpdateLayoutTree') && (e.args?.beginData?.stackTrace?.length ?? 0) > 0);
  const forcedBy = new Map<string, { n: number; ms: number }>();
  for (const e of forced) {
    const f = e.args!.beginData.stackTrace[0];
    const k = `${f.functionName || '(anon)'} ${String(f.url).split('/').pop()}:${f.lineNumber + 1}`;
    const v = forcedBy.get(k) ?? { n: 0, ms: 0 };
    v.n++; v.ms += e.dur! / 1000;
    forcedBy.set(k, v);
  }
  return {
    busyMs: r1(busy),
    longTasks: long.length,
    longestTaskMs: r1(Math.max(0, ...long)),
    scriptMs: r1(sum(['FunctionCall', 'EventDispatch', 'TimerFire', 'FireAnimationFrame', 'EvaluateScript', 'v8.callFunction', 'RunMicrotasks'])),
    styleMs: r1(sum(['UpdateLayoutTree', 'RecalculateStyles'])),
    layoutMs: r1(sum(['Layout'])),
    paintMs: r1(sum(['PrePaint', 'Paint', 'PaintImage', 'Layerize', 'UpdateLayer', 'Commit'])),
    forcedLayouts: forced.length,
    forcedMs: r1(forced.reduce((a, e) => a + e.dur! / 1000, 0)),
    forcedBy: [...forcedBy].sort((a, b) => b[1].ms - a[1].ms).slice(0, 8).map(([k, v]) => `${r1(v.ms)}ms ×${v.n} ${k}`),
  };
}

// What reached the screen: Chromium's frame reporter, per frame the
// compositor meant to draw, says whether it was presented whole, partly
// (the main thread's part late: the compositor drew without it) or dropped.
function screenFrames(events: TraceEvent[]) {
  const page = mainThread(events)?.pid;
  const states = new Map<string, number>();
  for (const e of events) {
    if (e.name !== 'PipelineReporter' || e.ph !== 'b' || e.pid !== page) continue;
    const st = String(e.args?.frame_reporter?.state ?? '?').replace('STATE_', '');
    if (st === 'NO_UPDATE_DESIRED') continue;
    states.set(st, (states.get(st) ?? 0) + 1);
  }
  return Object.fromEntries(states);
}

function hotspots(p: Profile, top = 14): string[] {
  const self = new Map<number, number>();
  p.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (p.timeDeltas[i] ?? 0)));
  const by = new Map<string, number>();
  const parent = new Map<number, number>();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const nodes = new Map(p.nodes.map((n) => [n.id, n]));
  const name = (id: number | undefined): string => {
    const n = id === undefined ? undefined : nodes.get(id);
    if (!n) return '?';
    const { functionName, url, lineNumber } = n.callFrame;
    return `${functionName || '(anon)'} ${String(url).split('/').pop() || '(native)'}${url ? ':' + (lineNumber + 1) : ''}`;
  };
  for (const n of p.nodes) {
    const { functionName, url } = n.callFrame;
    if (['(idle)', '(program)', '(root)'].includes(functionName)) continue;
    // A built-in is named with whoever called it.
    const k = url ? name(n.id) : `${name(n.id)} ← ${name(parent.get(n.id))}`;
    by.set(k, (by.get(k) ?? 0) + (self.get(n.id) ?? 0) / 1000);
  }
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, top).filter(([, ms]) => ms >= 0.5).map(([k, ms]) => `${r1(ms)}ms ${k}`);
}

app.whenReady().then(async () => {
  const want = process.argv.slice(2).filter((a) => a in SCENARIOS);
  const jsonAt = process.argv.indexOf('--json');
  const win = await openWindow(process.env.WASTEBOOK_DB!, { show: true });
  win.setBounds({ x: 80, y: 40, width: 900, height: 900 });
  win.focus();
  const wc = win.webContents;
  const js = (code: string) => wc.executeJavaScript(code);
  while (!(await js(`document.body.dataset.ready === '1'`))) await sleep(20);
  await js(COLLECT);
  await sleep(500);
  const dbg = wc.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Profiler.enable');
  await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 200 });
  const results: Record<string, unknown> = {};
  for (const name of want.length ? want : Object.keys(SCENARIOS)) {
    // Each scenario starts with the caret at the end of the page, at the bottom.
    await js(`window.scrollTo(0, document.documentElement.scrollHeight); document.querySelector('.ProseMirror')?.focus(); true`);
    await sleep(400);
    const events: TraceEvent[] = [];
    const got = (_e: unknown, method: string, params: any) => { if (method === 'Tracing.dataCollected') events.push(...params.value); };
    dbg.on('message', got);
    const done = new Promise<void>((res) => dbg.on('message', (_e, m) => { if (m === 'Tracing.tracingComplete') res(); }));
    await dbg.sendCommand('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack', 'disabled-by-default-devtools.timeline.frame', 'benchmark', 'rail', 'toplevel', 'blink', 'v8.execute'] }, transferMode: 'ReportEvents' });
    await dbg.sendCommand('Profiler.start');
    await js(`Object.assign(window.__perf, { on: true, frames: [], events: [], keys: 0 }); true`);
    const t0 = Date.now();
    await SCENARIOS[name]!(wc, js);
    const ms = Date.now() - t0;
    const page = await js(`(() => { const p = window.__perf; p.on = false; return { frames: p.frames, events: p.events, keys: p.keys, blocks: document.querySelectorAll('.block').length }; })()`);
    const { profile } = await dbg.sendCommand('Profiler.stop') as { profile: Profile };
    await dbg.sendCommand('Tracing.end');
    await done;
    dbg.removeListener('message', got);
    const gaps = (page.frames as number[]).slice(1).map((t, i) => t - page.frames[i]);
    const vsync = pct(gaps, 0.25) || 16.7;
    const missed = gaps.filter((g) => g > vsync * 1.5);
    const lat = (page.events as { name: string; d: number; run: number }[]).filter((e) => ['keydown', 'keypress', 'beforeinput', 'input', 'wheel', 'mousedown', 'pointerdown', 'click'].includes(e.name));
    const r = {
      seconds: r1(ms / 1000),
      blocksOnPage: page.blocks,
      vsyncMs: r1(vsync),
      frames: gaps.length,
      missedFrames: missed.length,
      droppedFrameTimeMs: r1(missed.reduce((a, g) => a + g - vsync, 0)),
      longestFrameMs: r1(Math.max(0, ...gaps)),
      inputs: page.keys,
      slowInputs16: lat.length,
      slowInputs50: lat.filter((e) => e.d >= 50).length,
      worstInputMs: r1(Math.max(0, ...lat.map((e) => e.d))),
      screen: screenFrames(events),
      mainThread: breakdown(events),
      hot: hotspots(profile),
    };
    if (process.env.PERF_TRACE) writeFileSync(`${process.env.PERF_TRACE}/${name}.json`, JSON.stringify({ traceEvents: events }));
    results[name] = r;
    console.log(`\n=== ${name} ===\n${JSON.stringify(r, null, 2)}`);
    await sleep(300);
  }
  if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1]!, JSON.stringify(results, null, 2));
  dbg.detach();
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
