'use strict';
// Runs hook.js in a bare VM context with just enough DOM to load, then calls a
// hooked API from code whose filename looks like a page script.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../hook.js'), 'utf8');

function load() {
  const document = new EventTarget();
  const hits = [];
  let flush;
  document.addEventListener('fps-hello', e =>
    document.addEventListener(e.detail, ev => hits.push(...JSON.parse(ev.detail))));
  const ctx = vm.createContext({
    document, EventTarget, CustomEvent, crypto,
    setTimeout: f => { flush = f; }, addEventListener() {},
  });
  vm.runInContext('globalThis.Navigator = class { get platform() { return "real"; } }; var navigator = new Navigator();', ctx);
  vm.runInContext(source, ctx, { filename: 'chrome-extension://id/hook.js' });
  return {
    run: (code, filename = 'https://x.test/a.js') => vm.runInContext(code, ctx, { filename }),
    scripts: () => { flush(); return hits.map(h => h.script); },
  };
}

test('returns the real value and credits the calling script', () => {
  const p = load();
  assert.equal(p.run('navigator.platform', 'https://x.test/a.js?v=1#z'), 'real');
  assert.deepEqual(p.scripts(), ['https://x.test/a.js']);
});

test('credits eval to the script that called it, at any depth', () => {
  for (const code of [
    'eval("navigator.platform")',
    '(function f() { return eval("navigator.platform"); })()',
    `eval("eval('navigator.platform')")`,
    'new Function("return navigator.platform")()',
  ]) {
    const p = load();
    assert.equal(p.run(code), 'real');
    assert.deepEqual(p.scripts(), ['https://x.test/a.js'], code);
  }
});

const DESC = 'JSON.stringify(Object.getOwnPropertyDescriptor(Error, "stackTraceLimit"))';
for (const [name, setup] of [
  ['default', ''],
  ['absent, as in Firefox', 'delete Error.stackTraceLimit;'],
  ['non-enumerable', 'Object.defineProperty(Error, "stackTraceLimit", { value: 7, enumerable: false });'],
  ['frozen Error', 'Object.freeze(Error);'],
]) {
  test(`leaves Error.stackTraceLimit untouched: ${name}`, () => {
    const p = load();
    p.run(setup);
    const before = p.run(DESC);
    p.run('navigator.platform');
    assert.equal(p.run(DESC), before);
    assert.deepEqual(p.scripts(), ['https://x.test/a.js']);
  });
}

test('does not trigger a page-defined stackTraceLimit accessor', () => {
  const p = load();
  p.run(`var touched = 0;
    Object.defineProperty(Error, 'stackTraceLimit',
      { configurable: true, get() { touched++; return 10; }, set() { touched++; } });
    navigator.platform;`);
  assert.equal(p.run('touched'), 0);
  assert.equal(p.run('typeof Object.getOwnPropertyDescriptor(Error, "stackTraceLimit").get'), 'function');
});
