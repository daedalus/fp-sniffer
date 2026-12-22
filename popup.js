'use strict';
const $ = id => document.getElementById(id);
// Script URLs are untrusted: build with textContent only, never innerHTML.
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const LABEL = { likely: 'Likely fingerprinting', suspicious: 'Suspicious', low: 'Low' };
let current = null, tabId = null;

function origin(script, page) {
  try {
    const u = new URL(script.replace(/^blob:/, ''));
    const file = u.pathname.split('/').pop() || u.pathname;
    const base = page.replace(/^www\./, '');
    const same = u.hostname === base || u.hostname.endsWith('.' + base);
    return { name: u.hostname ? `${u.hostname} · ${file}` : file, same };
  } catch { return { name: script, same: true }; }
}

function render(tab) {
  current = tab;
  const open = new Set([...document.querySelectorAll('details[open]')].map(d => d.dataset.script));
  const list = $('list');
  list.replaceChildren();
  $('export').disabled = !tab;
  if (!tab) {
    $('verdict').textContent = 'No data for this tab';
    $('host').textContent = 'Reload the page to start watching it. Browser pages and extension stores can’t be watched.';
    return;
  }
  const rows = Object.entries(tab.scripts).map(([script, apis]) => ({ script, apis, ...fpScore(apis) }))
    .sort((a, b) => b.score - a.score);
  const likely = rows.filter(r => r.level === 'likely').length;
  const sus = rows.filter(r => r.level === 'suspicious').length;
  const s = n => `${n} script${n === 1 ? '' : 's'}`;
  $('verdict').textContent = likely ? `${s(likely)} likely fingerprinting you`
    : sus ? `${s(sus)} worth a look` : 'No fingerprinting pattern seen';
  $('host').textContent = tab.host || tab.url;
  if (!rows.length) list.append(el('p', 'empty', 'No watched API has been called yet.'));

  for (const r of rows) {
    const o = origin(r.script, tab.host);
    // No url means the page's nav message never arrived, so its host is unknown.
    const where = !tab.url ? '' : o.same ? ', same site' : ', other host';
    const d = el('details', r.level);
    d.dataset.script = r.script;
    d.open = open.has(r.script);
    const sum = el('summary'), main = el('div');
    main.append(el('div', 'name', o.name),
      el('div', 'why', LABEL[r.level] + where));
    sum.append(el('div', 'score', r.score), main);
    const body = el('div', 'body'), ul = el('ul'), table = el('table');
    for (const t of r.techniques) {
      const li = el('li');
      li.append(el('strong', '', t.name), `: ${t.why}${t.points ? ` (+${t.points})` : ''}`);
      ul.append(li);
    }
    for (const [api, h] of Object.entries(r.apis).sort((a, b) => b[1].n - a[1].n)) {
      const tr = el('tr');
      tr.append(el('td', '', api), el('td', '', `${h.n}×`));
      table.append(tr);
    }
    body.append(el('p', 'url', r.script), ul, table);
    d.append(sum, body);
    list.append(d);
  }
}

$('export').onclick = () => {
  const scripts = Object.entries(current.scripts).map(([script, apis]) => ({ script, ...fpScore(apis), apis }));
  const blob = new Blob([JSON.stringify({ ...current, scripts }, null, 2)], { type: 'application/json' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = `fp-sniffer-${(current.host || 'page').replace(/[^\w.-]/g, '_')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

(async () => {
  // ?tab=ID lets the popup be opened as a normal page for debugging.
  const forced = new URLSearchParams(location.search).get('tab');
  tabId = forced ? Number(forced) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  const k = `tab:${tabId}`;
  render((await chrome.storage.session.get(k))[k]);
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'session' && ch[k]) render(ch[k].newValue); });
})();
