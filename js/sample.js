// The demo player's timing habits, and the sample take shown when the app first opens.
import { makeGrid, extendGrid } from './grid.js';
import { H } from './dsp.js';

// Offset in ms for grid point p (k of total), or null for a missed note.
export function human(p, k, total, style, rnd) {
  if (rnd() < (style === 'pro' ? 0.01 : 0.05)) return null;
  const prog = Math.min(1, k / Math.max(1, total));
  const g = Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
  if (style === 'pro') return 1 + g * 3;
  if (style === 'dragger') return 5 + 12 * prog + (p.pos > 0 ? 7 : 0) + (p.aud ? 0 : 10) + g * 7;
  return 9 - 20 * prog + (p.beat === 2 ? 8 : 0) + (p.pos > 0 ? 4 : 0) + (p.aud ? 0 : -12) + g * 6; // rusher
}

export function makeSample() {
  let seed = 11;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const cfg = { bpm: 96, beats: 4, sub: 2, swing: 50, bars: 8, ramp: { step: 0, every: 4, max: 160 }, clickMode: 'gap', gapOn: 2, gapOff: 2, ciBars: 1 };
  const grid = makeGrid({ ...cfg, t0: 0.5 });
  extendGrid(grid, Infinity);
  const tk = { cfg, grid, byK: {}, strays: 1, recent: [], live: false, lat: 0, sr: 48000, sample: true, src: 'sim', style: 'rusher', truth: {} };
  grid.G.forEach((p, k) => { const off = human(p, k, grid.G.length, 'rusher', rnd); if (off !== null) tk.byK[k] = { k, t: p.t + off / 1000, off }; });
  tk.stopT = grid.end;
  const L = Math.ceil((grid.end + 1) * tk.sr / H), env = new Float32Array(L);
  for (let i = 0; i < L; i++) env[i] = 0.004 * rnd();
  Object.values(tk.byK).forEach(h => {
    const i0 = Math.round(h.t * tk.sr / H), a = 0.25 + 0.3 * rnd();
    for (let i = i0; i < L && i < i0 + 1200; i++) { const v = a * Math.exp(-(i - i0) * H / tk.sr / 0.3); if (v > env[i]) env[i] = v; }
  });
  tk.env = env; tk.envF0 = 0; tk.envMax = 0.55;
  return tk;
}
