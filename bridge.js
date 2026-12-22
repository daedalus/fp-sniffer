// Isolated world: relays reports from hook.js to the background script.
(() => {
  'use strict';
  const send = msg => { try { chrome.runtime.sendMessage(msg)?.catch?.(() => {}); } catch {} };

  if (window === window.top) send({ type: 'nav', host: location.hostname, url: location.origin + location.pathname });

  document.addEventListener('fps-hello', e => {
    document.addEventListener(e.detail, ev => {
      try { send({ type: 'hits', hits: JSON.parse(ev.detail) }); } catch {}
    });
    // Consume hook.js's one-shot listener if it is still armed; otherwise page
    // code could trigger it later and learn the token.
    document.dispatchEvent(new CustomEvent('fps-ready'));
  }, { once: true });
  document.dispatchEvent(new CustomEvent('fps-ready'));
})();
