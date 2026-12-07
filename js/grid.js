// The beat grid of a take, built bar by bar so tempo ramps, swing and open-ended takes all work.
// beatsList: every beat (count-in included) for clicks and drawing. G: every point notes are matched to:
// each subdivision normally, or in rhythm reading only the notes written in the music (g.score holds each bar's music).
import { makeBar } from './rhythm.js';

export function makeGrid(c) {
  const read = !!c.read;
  const g = {
    read, level: c.level || 2, seed: c.seed || 1, score: [],
    custom: read && Array.isArray(c.custom) && c.custom.length ? c.custom : null, // music the player wrote; repeats
    beats: c.beats, sub: read ? 4 : c.sub, swing: !read && c.sub % 2 === 0 ? (c.swing || 50) : 50, bpm: c.bpm,
    ramp: c.ramp || { step: 0, every: 4, max: c.bpm }, clickMode: c.clickMode || 'all',
    gapOn: c.gapOn || 2, gapOff: c.gapOff || 2, maxBars: c.bars || Infinity,
    beatsList: [], G: [], barStart: [], barBpm: [], barAud: [], builtBars: 0, end: Infinity,
  };
  const dur = 60 / c.bpm, ci = (c.ciBars || 1) * c.beats;
  let t = c.t0;
  for (let i = 0; i < ci; i++) { g.beatsList.push({ t, bar: -1, beat: i % c.beats, dur, ci: true, audible: true }); t += dur; }
  g.m0 = t; g.tNext = t;
  return g;
}

export function barBpm(g, b) {
  const r = g.ramp;
  if (!r || !r.step) return g.bpm;
  return Math.min(Math.max(g.bpm, r.max || g.bpm), g.bpm + r.step * Math.floor(b / (r.every || 4)));
}

export function barAudible(g, b) {
  if (g.clickMode === 'countin') return false;
  if (g.clickMode === 'gap') return b % (g.gapOn + g.gapOff) < g.gapOn;
  return true;
}

// Never call with until=Infinity on an open-ended grid.
export function extendGrid(g, until) {
  while (g.builtBars < g.maxBars && g.tNext <= until) {
    const b = g.builtBars, bpm = barBpm(g, b), dur = 60 / bpm, step = dur / g.sub, aud = barAudible(g, b);
    g.barStart.push(g.tNext); g.barBpm.push(bpm); g.barAud.push(aud);
    if (g.read) {
      const ev = g.custom ? g.custom[b % g.custom.length].map(e => ({ s: e.s, d: e.d, rest: !!e.rest })) : makeBar(g.beats, g.level, g.seed, b);
      for (const e of ev) {
        if (e.rest) continue;
        e.k = g.G.length;
        g.G.push({ t: g.tNext + e.s * step, k: e.k, bar: b, beat: e.s >> 2, pos: e.s & 3, step, aud, dur: e.d * step });
      }
      g.score.push(ev);
    }
    for (let i = 0; i < g.beats; i++) {
      const bt = g.tNext + i * dur;
      g.beatsList.push({ t: bt, bar: b, beat: i, dur, ci: false, audible: aud });
      if (g.read) continue;
      for (let s = 0; s < g.sub; s++) {
        const t = g.swing > 50
          ? bt + Math.floor(s / 2) * 2 * step + (s % 2 ? 2 * step * g.swing / 100 : 0)
          : bt + s * step;
        g.G.push({ t, k: g.G.length, bar: b, beat: i, pos: s, step, aud });
      }
    }
    g.tNext += g.beats * dur; g.builtBars++;
  }
  if (g.builtBars >= g.maxBars) g.end = g.tNext;
}

// How far past "now" to build bars: reading needs the next lines of music on screen before they're played.
export const lookAhead = g => g.read ? 10 * g.beats * 60 / g.bpm : 0;

// Index of the bar playing at time t (-1 during the count-in).
export function barAt(g, t) {
  let lo = 0, hi = g.barStart.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (g.barStart[m] <= t) lo = m + 1; else hi = m; }
  return lo - 1;
}

export function truncate(g, bars) {
  bars = Math.max(1, Math.min(bars, g.builtBars));
  g.G = g.G.filter(p => p.bar < bars);
  g.beatsList = g.beatsList.filter(b => b.ci || b.bar < bars);
  g.barStart.length = bars; g.barBpm.length = bars; g.barAud.length = bars;
  if (g.score.length > bars) g.score.length = bars;
  g.maxBars = bars; g.builtBars = bars;
  g.tNext = g.barStart[bars - 1] + g.beats * 60 / g.barBpm[bars - 1];
  g.end = g.tNext;
}

// Move a whole (finished) grid in time, e.g. so a chosen point of the music lands at a chosen moment.
export function shiftGrid(g, dt) {
  for (const b of g.beatsList) b.t += dt;
  for (const p of g.G) p.t += dt;
  g.barStart = g.barStart.map(t => t + dt);
  g.m0 += dt; g.tNext += dt;
  if (g.end !== Infinity) g.end += dt;
}

export function nearest(G, t) {
  if (!G.length) return -1;
  let lo = 0, hi = G.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (G[m].t < t) lo = m; else hi = m; }
  return Math.abs(G[lo].t - t) <= Math.abs(G[hi].t - t) ? lo : hi;
}

// First index whose .t >= t (arr.length if none).
export function firstAfter(arr, t) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].t < t) lo = m + 1; else hi = m; }
  return lo;
}
