// Turns raw API hits from one script into techniques and a 0-100 score.
// Weights are hand-tuned heuristics, not probabilities. Adjust them here.
(root => {
  'use strict';
  const NAMES = {
    canvas: 'Canvas', webgl: 'WebGL / GPU', audio: 'Audio', font: 'Font list',
    env: 'Browser attributes', device: 'Devices', codec: 'Codecs', webrtc: 'WebRTC', css: 'Media queries',
  };
  const RULES = {
    canvas: a => a.strong ? [40, 'drew text, then read the pixels back'] : [8, 'read canvas pixels'],
    webgl: a => a.strong ? [25, 'asked for the GPU name'] : [6, 'read WebGL parameters'],
    audio: a => a.strong ? [40, 'rendered a synthetic tone offline'] : [10, 'read audio output'],
    font: a => a.distinct >= 20 ? [35, `measured ${a.distinct} different fonts`] : [0, `measured ${a.distinct} fonts`],
    env: a => [a.apis >= 12 ? 25 : a.apis >= 6 ? 10 : 2, `read ${a.apis} attribute${a.apis === 1 ? '' : 's'}`],
    device: a => [Math.min(20, a.apis * 8), `queried ${a.apis} device API${a.apis === 1 ? '' : 's'}`],
    codec: a => a.distinct >= 6 ? [8, `tested ${a.distinct} formats`] : [1, `tested ${a.distinct} formats`],
    webrtc: () => [12, 'opened a peer connection, which can reveal IPs'],
    css: a => a.distinct >= 10 ? [12, `tested ${a.distinct} media queries`] : [0, `tested ${a.distinct} media queries`],
  };
  function score(apis) {
    const groups = {};
    for (const [api, h] of Object.entries(apis)) {
      const g = groups[api.split('.')[0]] ??= { apis: 0, strong: false, distinct: 0 };
      g.apis++;
      g.strong ||= h.strong;
      g.distinct = Math.max(g.distinct, h.distinct);
    }
    const techniques = Object.entries(groups).filter(([k]) => RULES[k]).map(([k, g]) => {
      const [points, why] = RULES[k](g);
      return { key: k, name: NAMES[k], points, why };
    }).sort((a, b) => b.points - a.points);
    const total = Math.min(100, techniques.reduce((s, t) => s + t.points, 0));
    return { score: total, level: total >= 60 ? 'likely' : total >= 30 ? 'suspicious' : 'low', techniques };
  }
  root.fpScore = score;
})(globalThis);
