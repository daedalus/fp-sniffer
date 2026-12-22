// Runs in the page's own JS world, before any page script.
// Wraps fingerprinting-relevant APIs, records who called them, and always
// returns the genuine value: this observes, it does not block or spoof.
(() => {
  'use strict';
  const { apply, defineProperty: setProp, deleteProperty: delProp } = Reflect;  // these don't throw on failure
  const { getOwnPropertyDescriptor: gopd, defineProperty } = Object;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const CE = CustomEvent, Err = Error, later = setTimeout, stringify = JSON.stringify;
  const doc = document;

  // --- private channel to bridge.js -------------------------------------
  // The token is exchanged before page code exists, so pages can neither
  // read nor forge reports.
  const token = 'fps-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
  const emit = (name, detail) => apply(dispatch, doc, [new CE(name, { detail })]);
  const hello = () => emit('fps-hello', token);
  doc.addEventListener('fps-ready', hello, { once: true });
  hello();

  // --- recording ---------------------------------------------------------
  const STACKS_PER_API = 300;   // stop paying for stack traces on hot APIs
  const seen = new Map();       // api -> { n, last }
  let pending = new Map();      // script \n api -> hit
  let scheduled = false;

  // The location ends the line, or, for Chrome eval frames, is followed by
  // "), <anonymous>:1:1)": credit the script that called eval.
  const FRAME = /((?:https?|file|blob:https?):\/\/.+?)(?: line \d+ > .*?)?:\d+(?::\d+)?(?:\)?$|\)+, )/;
  function caller() {
    // Restore the exact descriptor, or its absence (Firefox has none), so the
    // page can't see that the limit was touched.
    const old = gopd(Err, 'stackTraceLimit');
    setProp(Err, 'stackTraceLimit', { value: 25, writable: true, enumerable: true, configurable: true });
    let stack;
    try { stack = new Err().stack || ''; }
    finally {
      if (old) setProp(Err, 'stackTraceLimit', old);
      else delProp(Err, 'stackTraceLimit');
    }
    for (const line of stack.split('\n')) {
      if (line.includes('-extension://')) continue;
      const m = FRAME.exec(line);
      if (m) return m[1].replace(/[?#].*$/, '');
    }
    return '(unknown)';
  }

  function whoCalled(api) {
    let s = seen.get(api);
    if (!s) seen.set(api, (s = { n: 0, last: '' }));
    if (s.n++ < STACKS_PER_API) s.last = caller();
    return s.last;
  }

  function flush() {
    scheduled = false;
    if (!pending.size) return;
    const hits = [...pending.values()];
    pending = new Map();
    emit(token, stringify(hits));
  }

  function record(api, { strong = false, distinct = 0, script = whoCalled(api) } = {}) {
    const key = script + '\n' + api;
    let h = pending.get(key);
    if (!h) pending.set(key, (h = { script, api, n: 0, strong: false, distinct: 0 }));
    h.n++;
    h.strong ||= strong;
    h.distinct = Math.max(h.distinct, distinct);
    if (!scheduled) { scheduled = true; later(flush, 250); }
  }

  // Count distinct probed values (font names, media queries) per script.
  const sets = new Map();
  function recordDistinct(api, value) {
    const script = whoCalled(api);
    const key = script + '\n' + api;
    let set = sets.get(key);
    if (!set) sets.set(key, (set = new Set()));
    if (set.size < 1000) set.add(value);
    record(api, { script, distinct: set.size });
  }

  // --- wrapping ----------------------------------------------------------
  // Proxies keep name, length and brand checks; an observer error never
  // reaches the page.
  const wrap = (fn, watch) => new Proxy(fn, {
    apply(target, self, args) {
      try { watch(self, args); } catch {}
      return apply(target, self, args);
    },
  });
  function method(cls, name, watch) {
    const proto = globalThis[cls]?.prototype;
    const d = proto && gopd(proto, name);
    if (typeof d?.value !== 'function' || !d.configurable) return;
    defineProperty(proto, name, { ...d, value: wrap(d.value, watch || (() => record(`${cls}.${name}`))) });
  }
  function getter(cls, name, watch) {
    const proto = globalThis[cls]?.prototype;
    const d = proto && gopd(proto, name);
    if (!d?.get || !d.configurable) return;
    defineProperty(proto, name, { ...d, get: wrap(d.get, watch || (() => record(`${cls}.${name}`))) });
  }

  // Canvas: reading pixels back is only strong evidence when the script first
  // drew varied text on a reasonably sized canvas.
  const drawn = new WeakMap();  // canvas -> Set of characters
  const noteText = (ctx, [text]) => {
    let set = drawn.get(ctx.canvas);
    if (!set) drawn.set(ctx.canvas, (set = new Set()));
    for (const ch of String(text).slice(0, 200)) set.add(ch);
  };
  const looksLikeProbe = c =>
    c.width >= 16 && c.height >= 16 && (drawn.get(c)?.size || 0) >= 10;
  for (const c of ['CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D']) {
    method(c, 'fillText', noteText);
    method(c, 'strokeText', noteText);
    method(c, 'getImageData', self => record('canvas.getImageData', { strong: looksLikeProbe(self.canvas) }));
    method(c, 'measureText', self => recordDistinct('font.measureText', self.font));
  }
  for (const m of ['toDataURL', 'toBlob'])
    method('HTMLCanvasElement', m, self => record(`canvas.${m}`, { strong: looksLikeProbe(self) }));
  method('OffscreenCanvas', 'convertToBlob', self => record('canvas.convertToBlob', { strong: looksLikeProbe(self) }));

  // WebGL: 0x9245 / 0x9246 are the unmasked GPU vendor and renderer.
  for (const c of ['WebGLRenderingContext', 'WebGL2RenderingContext']) {
    method(c, 'getParameter', (_, [p]) => (p === 0x9245 || p === 0x9246)
      ? record('webgl.gpuName', { strong: true }) : record('webgl.getParameter'));
    for (const m of ['getSupportedExtensions', 'getShaderPrecisionFormat', 'readPixels'])
      method(c, m, () => record(`webgl.${m}`));
  }
  method('GPU', 'requestAdapter', () => record('webgl.gpuRequestAdapter'));

  // Audio: offline render of an oscillator/compressor graph is the classic probe.
  const synth = new WeakSet();
  for (const m of ['createOscillator', 'createDynamicsCompressor'])
    method('BaseAudioContext', m, self => synth.add(self));
  method('OfflineAudioContext', 'startRendering', self =>
    record('audio.offlineRender', { strong: synth.has(self) }));
  method('AnalyserNode', 'getFloatFrequencyData', () => record('audio.getFloatFrequencyData'));

  // Fonts: measuring elements while cycling inline font-family values.
  for (const p of ['offsetWidth', 'offsetHeight'])
    getter('HTMLElement', p, self => {
      const f = self.style?.fontFamily;
      if (f) recordDistinct('font.elementWidth', f);
    });
  method('FontFaceSet', 'check', (_, [f]) => recordDistinct('font.check', String(f)));

  // Environment attributes: harmless alone, identifying in bulk.
  for (const p of ['userAgent', 'platform', 'vendor', 'language', 'languages', 'plugins',
    'mimeTypes', 'hardwareConcurrency', 'deviceMemory', 'maxTouchPoints', 'webdriver',
    'doNotTrack', 'cookieEnabled', 'pdfViewerEnabled', 'oscpu', 'buildID', 'connection'])
    getter('Navigator', p, () => record(`env.navigator.${p}`));
  for (const p of ['width', 'height', 'availWidth', 'availHeight', 'colorDepth', 'pixelDepth'])
    getter('Screen', p, () => record(`env.screen.${p}`));
  method('NavigatorUAData', 'getHighEntropyValues', () => record('env.uaHighEntropy'));
  if (globalThis.Intl) {
    const p = Intl.DateTimeFormat.prototype, d = gopd(p, 'resolvedOptions');
    defineProperty(p, 'resolvedOptions', { ...d, value: wrap(d.value, () => record('env.timezone')) });
  }
  method('Date', 'getTimezoneOffset', () => record('env.timezoneOffset'));

  // Hardware and media capabilities.
  method('MediaDevices', 'enumerateDevices', () => record('device.enumerateDevices'));
  method('SpeechSynthesis', 'getVoices', () => record('device.voices'));
  method('Navigator', 'getBattery', () => record('device.battery'));
  method('Navigator', 'getGamepads', () => record('device.gamepads'));
  method('Keyboard', 'getLayoutMap', () => record('device.keyboardLayout'));
  method('Permissions', 'query', () => record('device.permissions'));
  method('HTMLMediaElement', 'canPlayType', (_, [t]) => recordDistinct('codec.canPlayType', String(t)));
  for (const m of ['createDataChannel', 'createOffer'])
    method('RTCPeerConnection', m, () => record(`webrtc.${m}`));
  {
    const d = gopd(globalThis, 'matchMedia');
    if (d?.configurable) defineProperty(globalThis, 'matchMedia',
      { ...d, value: wrap(d.value, (_, [q]) => recordDistinct('css.matchMedia', String(q))) });
  }

  addEventListener('pagehide', flush);
})();
