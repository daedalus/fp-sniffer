'use strict';
if (typeof importScripts === 'function') importScripts('score.js');

const MAX_SCRIPTS = 300;
const key = id => `tab:${id}`;
let queue = Promise.resolve();   // serialise read-modify-write on storage
const enqueue = job => (queue = queue.then(job).catch(console.error));

async function badge(tabId, tab) {
  const n = Object.values(tab?.scripts || {}).filter(s => fpScore(s).level === 'likely').length;
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#b3261e' });
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' });
  } catch {} // tab already closed
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  const id = sender.tab?.id;
  if (id === undefined) return;
  enqueue(async () => {
    const k = key(id);
    if (msg.type === 'nav') {
      const tab = { host: msg.host, url: msg.url, started: Date.now(), scripts: {} };
      await chrome.storage.session.set({ [k]: tab });
      return badge(id, tab);
    }
    if (msg.type !== 'hits') return;
    const tab = (await chrome.storage.session.get(k))[k] || { host: '', url: '', started: Date.now(), scripts: {} };
    for (const h of msg.hits) {
      if (!Object.hasOwn(tab.scripts, h.script)) {
        if (Object.keys(tab.scripts).length >= MAX_SCRIPTS) continue;
        tab.scripts[h.script] = {};
      }
      const a = tab.scripts[h.script][h.api] ??= { n: 0, strong: false, distinct: 0 };
      a.n += h.n;
      a.strong ||= h.strong;
      a.distinct = Math.max(a.distinct, h.distinct);
    }
    await chrome.storage.session.set({ [k]: tab });
    return badge(id, tab);
  });
});

chrome.tabs.onRemoved.addListener(id => enqueue(() => chrome.storage.session.remove(key(id))));
