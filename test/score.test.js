'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../score.js');

const hit = (o = {}) => ({ n: 1, strong: false, distinct: 0, ...o });
const apis = (prefix, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}.a${i}`, hit()]));
const points = a => fpScore(a).score;

test('no hits scores zero', () => {
  assert.deepEqual(fpScore({}), { score: 0, level: 'low', techniques: [] });
});

test('unknown API groups are ignored', () => {
  assert.equal(points({ 'other.thing': hit({ strong: true }) }), 0);
});

test('strong evidence outweighs plain use', () => {
  for (const [api, weak, strong] of [
    ['canvas.toDataURL', 8, 40], ['webgl.gpuName', 6, 25], ['audio.offlineRender', 10, 40],
  ]) {
    assert.equal(points({ [api]: hit() }), weak, api);
    assert.equal(points({ [api]: hit({ strong: true }) }), strong, api);
  }
});

test('distinct-value thresholds', () => {
  for (const [api, limit, below, at] of [
    ['font.check', 20, 0, 35], ['codec.canPlayType', 6, 1, 8], ['css.matchMedia', 10, 0, 12],
  ]) {
    assert.equal(points({ [api]: hit({ distinct: limit - 1 }) }), below, api);
    assert.equal(points({ [api]: hit({ distinct: limit }) }), at, api);
  }
});

test('API-count thresholds', () => {
  for (const [n, want] of [[1, 2], [5, 2], [6, 10], [11, 10], [12, 25]])
    assert.equal(points(apis('env', n)), want, `env x${n}`);
  for (const [n, want] of [[1, 8], [2, 16], [3, 20], [5, 20]])
    assert.equal(points(apis('device', n)), want, `device x${n}`);
});

test('a group combines evidence across its APIs', () => {
  const r = fpScore({ 'canvas.toDataURL': hit({ strong: true }), 'canvas.getImageData': hit() });
  assert.equal(r.score, 40);
  assert.equal(r.techniques.length, 1);
});

test('levels, ordering and the cap at 100', () => {
  const canvas = { 'canvas.toDataURL': hit({ strong: true }) };
  const gpu = { 'webgl.gpuName': hit({ strong: true }) };
  const audio = { 'audio.offlineRender': hit({ strong: true }) };
  assert.equal(fpScore(gpu).level, 'low');
  assert.equal(fpScore(canvas).level, 'suspicious');
  const r = fpScore({ ...gpu, ...canvas });
  assert.equal(r.level, 'likely');
  assert.deepEqual(r.techniques.map(t => t.key), ['canvas', 'webgl']);
  assert.equal(points({ ...canvas, ...gpu, ...audio }), 100);
});
