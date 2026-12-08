// Which day, and what time of day, a moment is in the time zone the user set
// (step 18c). Times are stored as Unix ms, which mean the same everywhere;
// only showing them needs a zone. The page has its own copy of this
// (renderer/clock.ts: it must not import core); test/time.test.ts keeps the
// two in step.

const formats = new Map<string, Intl.DateTimeFormat>();

function format(zone: string): Intl.DateTimeFormat {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formats.set(zone, f);
  }
  return f;
}

function parts(ms: number, zone: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of format(zone).formatToParts(ms)) out[p.type] = p.value;
  return out;
}

/** The day `ms` falls on in `zone`, as YYYY-MM-DD. */
export function dayKey(ms: number, zone: string): string {
  const p = parts(ms, zone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The time of day `ms` is in `zone`, as HH:MM (24 hours). */
export function clockTime(ms: number, zone: string): string {
  const p = parts(ms, zone);
  return `${p.hour}:${p.minute}`;
}

/** Whether `zone` is a time zone name this system knows (an IANA name such as Asia/Shanghai, or UTC). */
export function zoneOk(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone.length === 0 || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The time zone this computer is set to. */
export function systemZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
