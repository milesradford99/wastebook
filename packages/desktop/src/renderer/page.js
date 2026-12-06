// Read-only for now: shows the bottom of the page, one row per block,
// indented by depth, with a header whenever the day changes.
const page = document.getElementById('page');
const p2 = (n) => String(n).padStart(2, '0');
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const timeOf = (ms) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text; // always as text, never parsed as HTML
  return e;
}

async function show() {
  try {
    const rows = await window.wastebook.tail();
    if (rows.length === 0) page.append(el('p', 'note', '还没有记录。先在终端里写一句：npm run -s wb -- add 第一句'));
    let day = '';
    for (const r of rows) {
      // Headers follow top-level blocks; a child stays with its parent.
      if (r.depth === 0 && dayOf(r.createdAt) !== day) {
        day = dayOf(r.createdAt);
        page.append(el('h2', '', day));
      }
      const row = el('div', 'row');
      row.dataset.depth = String(r.depth);
      row.style.setProperty('--depth', String(r.depth));
      row.append(el('span', 'time', timeOf(r.createdAt)), el('span', 'text', r.text));
      page.append(row);
    }
  } catch (e) {
    page.append(el('p', 'note', `读不到数据：${e.message}`));
  }
  window.scrollTo(0, document.documentElement.scrollHeight); // open where you left off: the bottom
  document.body.dataset.ready = '1';
}

show();
