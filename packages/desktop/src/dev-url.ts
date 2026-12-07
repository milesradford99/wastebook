// Development only (`npm run dev`): the window loads the page from Vite's dev
// server instead of build/, so a change to the page's code reloads the window.
// The page reaches the database through preload, so whatever the window loads
// must be ours: only Vite's server on this machine, at its root, is accepted.

/** `WASTEBOOK_DEV_URL` checked: null when unset (load the built page), else the URL. Throws on anything else. */
export function parseDevUrl(v: string | undefined): string | null {
  if (v === undefined || v === '') return null;
  let u: URL;
  try { u = new URL(v); } catch { u = new URL('about:blank'); }
  const ok = u.protocol === 'http:'
    && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    && u.port !== ''
    && u.username === '' && u.password === ''
    && u.pathname === '/' && u.search === '' && u.hash === '';
  if (!ok) throw new Error(`WASTEBOOK_DEV_URL must be Vite's dev server on this machine, like http://localhost:5173/ (got ${JSON.stringify(v)})`);
  return u.href;
}
