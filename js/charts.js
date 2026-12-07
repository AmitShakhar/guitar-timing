// SVG charts and HTML breakdown rows for the results and progress sections.
import { cls, fmt, posName } from './analysis.js';

const svg = (W, H, s) => `<svg viewBox="0 0 ${W} ${H}" role="img">${s}</svg>`;
export const SUBS = { 1: 'Quarter notes', 2: 'Eighth notes', 3: 'Triplets', 4: 'Sixteenths' };

export function drawHist(el, r, tol) {
  if (!r || r.n < 3) { el.innerHTML = ''; return; }
  const W = el.clientWidth, Hh = el.clientHeight, ml = 6, mr = 6, mt = 24, mb = 24, bins = new Array(24).fill(0);
  if (!W || !Hh) return;
  r.hits.forEach(h => bins[Math.floor((Math.max(-59.9, Math.min(59.9, h.off)) + 60) / 5)]++);
  const mx = Math.max(...bins), bw = (W - ml - mr) / 24, x = v => ml + (v + 60) / 120 * (W - ml - mr), y = c => Hh - mb - c / mx * (Hh - mt - mb);
  let s = `<rect x="${x(-tol)}" y="${mt - 6}" width="${x(tol) - x(-tol)}" height="${Hh - mb - mt + 6}" fill="var(--band)"/>`;
  bins.forEach((c, i) => { if (c) s += `<rect x="${ml + i * bw + 1}" y="${y(c)}" width="${Math.max(1, bw - 2)}" height="${Hh - mb - y(c)}" rx="2" class="f-${cls(i * 5 - 57.5, tol)}"><title>${i * 5 - 60} to ${i * 5 - 55} ms: ${c}</title></rect>`; });
  s += `<line x1="${x(0)}" x2="${x(0)}" y1="${mt - 6}" y2="${Hh - mb}" stroke="var(--ink)" stroke-width="1.5"/>`;
  const mxp = x(Math.max(-60, Math.min(60, r.mean))), anchor = mxp < 50 ? 'start' : mxp > W - 50 ? 'end' : 'middle';
  s += `<line x1="${mxp}" x2="${mxp}" y1="${mt - 6}" y2="${Hh - mb}" stroke="var(--ink)" stroke-dasharray="4 3"/><text x="${mxp}" y="14" text-anchor="${anchor}" class="strong">avg ${fmt(r.mean)}</text>`;
  (W < 360 ? [-50, 0, 50] : [-50, -25, 0, 25, 50]).forEach(v => s += `<text x="${x(v)}" y="${Hh - 6}" text-anchor="middle">${v > 0 ? '+' : ''}${v}${v === 50 ? ' ms' : ''}</text>`);
  el.innerHTML = svg(W, Hh, s);
}

export function drawDrift(el, tk, r, tol) {
  if (!r || r.n < 3) { el.innerHTML = ''; return; }
  const W = el.clientWidth, Hh = el.clientHeight;
  if (!W || !Hh) return;
  const g = tk.grid, bars = Math.max(1, g.barStart.length), ml = 38, mr = 8, mt = 10, mb = 24;
  const X = v => ml + v / bars * (W - ml - mr), Y = v => mt + (60 - Math.max(-60, Math.min(60, v))) / 120 * (Hh - mt - mb);
  const xOf = k => { const p = g.G[k], bs = g.barStart[p.bar], bd = g.beats * 60 / g.barBpm[p.bar]; return p.bar + (p.t - bs) / bd; };
  let s = '';
  g.barAud.forEach((a, b) => { if (!a) s += `<rect x="${X(b)}" y="${mt}" width="${X(b + 1) - X(b)}" height="${Hh - mt - mb}" fill="var(--silent)"/>`; });
  s += `<rect x="${ml}" y="${Y(tol)}" width="${W - ml - mr}" height="${Y(-tol) - Y(tol)}" fill="var(--band)"/>`;
  [-40, -20, 0, 20, 40].forEach(v => s += `<line x1="${ml}" x2="${W - mr}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v ? 'var(--line)' : 'var(--grid)'}"/><text x="${ml - 6}" y="${Y(v) + 4}" text-anchor="end">${v > 0 ? '+' : ''}${v}</text>`);
  const st = Math.max(1, Math.ceil(bars / (W < 420 ? 4 : 8)));
  for (let b = 0; b < bars; b += st) s += `<text x="${X(b + 0.5)}" y="${Hh - 6}" text-anchor="middle">${b ? b + 1 : 'bar 1'}</text>`;
  r.hits.forEach(h => { if (g.G[h.k]) s += `<circle cx="${X(xOf(h.k))}" cy="${Y(h.off)}" r="3.5" class="f-${cls(h.off, tol)}"/>`; });
  const pts = r.hits.filter(h => g.G[h.k]).map((h, i, a) => {
    const w = a.slice(Math.max(0, i - 7), i + 1);
    return X(xOf(h.k)).toFixed(1) + ',' + Y(w.reduce((p, q) => p + q.off, 0) / w.length).toFixed(1);
  });
  s += `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/>`;
  s += `<text x="${ml + 6}" y="${Y(52)}" style="fill:var(--late)">late</text><text x="${ml + 6}" y="${Y(-56)}" style="fill:var(--early)">early</text>`;
  el.innerHTML = svg(W, Hh, s);
}

export function breakdownHTML(r, tk, tol) {
  if (!r || r.n < 3) return '<p class="empty">No notes to break down yet.</p>';
  const row = (label, s) => {
    if (!s.n) return `<div class="pb"><span>${label}</span><div class="tr"></div><span class="v">—</span></div>`;
    const w = Math.min(50, Math.abs(s.mean) / 30 * 50), c = cls(s.mean, tol);
    return `<div class="pb"><span>${label}</span><div class="tr"><i class="br" style="left:${s.mean < 0 ? 50 - w : 50}%;width:${w}%;background:var(--${c})"></i></div><span class="v c-${c}">${fmt(s.mean)}</span></div>`;
  };
  let h = '<div class="pbh"><span>early</span><span>late</span></div>';
  h += '<h3>Beat of the bar</h3>' + r.perBeat.map((s, i) => row(`Beat ${i + 1}`, s)).join('');
  if (tk.grid.sub > 1) h += '<h3>Position in the beat</h3>' + r.perPos.map((s, i) => row(posName(tk.grid.sub, i), s)).join('');
  if (r.noClick.n) h += '<h3>Click on vs off</h3>' + row('Click on', r.withClick) + row('Click off', r.noClick);
  return h;
}

export function drawProgress(el, list) {
  const L = list.slice(-40);
  el.classList.toggle('emptyfig', L.length < 2);
  if (L.length < 2) { el.innerHTML = '<p class="empty">Finish two takes to see a trend here.</p>'; return; }
  const W = el.clientWidth, Hh = el.clientHeight;
  if (!W || !Hh) return;
  const ml = 34, mr = 14, mt = 22, mb = 26, n = L.length;
  const X = i => ml + (n === 1 ? 0.5 : i / (n - 1)) * (W - ml - mr), Y = v => mt + (100 - v) / 100 * (Hh - mt - mb);
  let s = '';
  [0, 25, 50, 75, 100].forEach(v => s += `<line x1="${ml}" x2="${W - mr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${ml - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`);
  s += `<polyline points="${L.map((e, i) => X(i).toFixed(1) + ',' + Y(e.s.score).toFixed(1)).join(' ')}" fill="none" stroke="var(--grid)" stroke-width="1.5"/>`;
  const roomy = (W - ml - mr) / n > 34;
  L.forEach((e, i) => {
    const d = new Date(e.when);
    s += `<circle cx="${X(i)}" cy="${Y(e.s.score)}" r="5" fill="var(--ink)"><title>${d.toLocaleDateString()} · ${e.cfg.bpm} bpm · score ${e.s.score}</title></circle>`;
    if (roomy) s += `<text x="${X(i)}" y="${Y(e.s.score) - 10}" text-anchor="middle">${e.cfg.bpm}</text>`;
  });
  const lab = e => new Date(e.when).toLocaleDateString([], { month: 'short', day: 'numeric' });
  s += `<text x="${X(0)}" y="${Hh - 6}" text-anchor="start">${lab(L[0])}</text><text x="${X(n - 1)}" y="${Hh - 6}" text-anchor="end">${lab(L[n - 1])}</text>`;
  if (roomy) s += `<text x="${(X(0) + X(n - 1)) / 2}" y="${Hh - 6}" text-anchor="middle">numbers above the dots are bpm</text>`;
  el.innerHTML = svg(W, Hh, s);
}
