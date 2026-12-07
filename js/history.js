// Saved takes, kept in this browser's localStorage. Audio is not kept; timing data is.
import { makeGrid, extendGrid } from './grid.js';

const KEY = 'timing-trainer.history.v1';
const MAX = 200;

export function load() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function persist(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch (e) { return false; }
}

export function add(list, tk, r) {
  const g = tk.grid;
  const e = {
    id: Date.now(), when: Date.now(), cfg: tk.cfg, src: tk.src, style: tk.style || null, lat: tk.lat, strays: tk.strays,
    hits: r.hits.slice(0, 4000).map(h => [h.k, Math.round(h.off * 10)]),
    x: (tk.strayAt || []).slice(0, 2000).map(Math.round), // where extra notes landed, ms from bar 1, for diagnosing a take later
    s: { n: r.n, exp: r.exp, mean: r.mean, sd: r.sd, score: r.score, best: r.best, bpmEnd: g.barBpm[g.barBpm.length - 1] || tk.cfg.bpm },
  };
  let next = [...list, e];
  while (next.length > MAX) next.shift();
  while (!persist(next) && next.length > 1) next.shift(); // storage full: drop the oldest
  return { list: next, id: e.id };
}

export function remove(list, id) { const next = list.filter(e => e.id !== id); persist(next); return next; }
export function clear() { persist([]); return []; }

export function restore(e) {
  const grid = makeGrid({ ...e.cfg, t0: 0 });
  extendGrid(grid, Infinity);
  const tk = { cfg: e.cfg, grid, byK: {}, strays: e.strays || 0, recent: [], live: false, lat: e.lat || 0, sr: 48000, src: e.src, fromHistory: e.id, when: e.when, truth: {} };
  e.hits.forEach(([k, o]) => { const p = grid.G[k]; if (p) tk.byK[k] = { k, t: p.t + o / 10000, off: o / 10 }; });
  tk.stopT = grid.end;
  return tk;
}
