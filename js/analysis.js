// Scores a take: offsets, spread, score, streaks, breakdowns and the plain-language verdict.

export const fmt = o => (o >= 0 ? '+' : '−') + Math.abs(o).toFixed(0) + ' ms';
export const cls = (o, tol) => Math.abs(o) <= tol ? 'ok' : o < 0 ? 'early' : 'late';

const POS = {
  1: ['On the beat'],
  2: ['On the beat', 'The "and"'],
  3: ['On the beat', 'Triplet 2', 'Triplet 3'],
  4: ['On the beat', 'The "e"', 'The "and"', 'The "a"'],
};
export const posName = (sub, i) => (POS[sub] || [])[i] || `Position ${i + 1}`;

function st(a) {
  const n = a.length;
  if (!n) return { n: 0, mean: 0, sd: 0 };
  const m = a.reduce((x, y) => x + y, 0) / n;
  return { n, mean: m, sd: n > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (n - 1)) : 0 };
}

export function analyze(tk, lim, tol) {
  const g = tk.grid, G = g.G, hits = Object.values(tk.byK).sort((a, b) => a.k - b.k);
  let exp = 0;
  while (exp < G.length && G[exp].t <= lim) exp++;
  if (hits.length) exp = Math.max(exp, hits[hits.length - 1].k + 1);
  const offs = hits.map(h => h.off), all = st(offs);
  const within = x => all.n ? Math.round(100 * offs.filter(o => Math.abs(o) <= x).length / all.n) : 0;

  // Score: every expected note is worth 1 point, scaled down linearly to 0 at 40 ms off; missed notes score 0.
  let credit = 0;
  for (const o of offs) credit += Math.max(0, 1 - Math.abs(o) / 40);
  const score = exp ? Math.round(100 * credit / exp) : 0;

  let cur = 0, best = 0;
  for (let k = 0; k < exp; k++) {
    const h = tk.byK[k];
    if (h && Math.abs(h.off) <= tol) { cur++; if (cur > best) best = cur; } else cur = 0;
  }

  const group = f => {
    const m = new Map();
    hits.forEach(h => { const key = f(G[h.k]); if (!m.has(key)) m.set(key, []); m.get(key).push(h.off); });
    return m;
  };
  const gb = group(p => p.beat), gp = group(p => p.pos), ga = group(p => p.aud);
  const perBeat = Array.from({ length: g.beats }, (_, i) => st(gb.get(i) || []));
  const perPos = Array.from({ length: g.sub }, (_, i) => st(gp.get(i) || []));

  // Drift: least-squares slope of offset against time, times the span of the take.
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  hits.forEach(h => { const x = G[h.k].t - g.m0; sx += x; sy += h.off; sxx += x * x; sxy += x * h.off; });
  const n = hits.length, den = n * sxx - sx * sx, slope = n > 2 && den ? (n * sxy - sx * sy) / den : 0;
  const dur = n ? G[hits[n - 1].k].t - G[hits[0].k].t : 0;

  return {
    hits, n, exp, mean: all.mean, sd: all.sd, w1: within(tol), w2: within(2 * tol), score, streak: cur, best,
    perBeat, perPos, withClick: st(ga.get(true) || []), noClick: st(ga.get(false) || []),
    drift: slope * dur, strays: tk.strays, missed: Math.max(0, exp - n),
  };
}

export function verdict(r, tk, tol) {
  if (r.n < 3) return {
    title: 'Not enough notes were heard',
    sub: 'Check that the input level meter moves when you play, raise the sensitivity, or try the demo player.',
  };
  const m = Math.round(r.mean);
  let t = Math.abs(m) <= Math.min(4, tol / 2) ? `In the pocket: ${Math.abs(m)} ms from the beat on average`
    : m > 0 ? `Dragging: ${m} ms behind the beat on average`
      : `Rushing: ${-m} ms ahead of the beat on average`;
  let worst = null;
  const consider = (s, txt) => {
    const d = s.mean - r.mean;
    if (s.n >= 3 && Math.abs(d) > 5 && (!worst || Math.abs(d) > Math.abs(worst.d))) worst = { d, txt };
  };
  r.perBeat.forEach((s, i) => consider(s, `beat ${i + 1}`));
  if (tk.grid.sub > 1) r.perPos.forEach((s, i) => { if (i > 0) consider(s, posName(tk.grid.sub, i).replace(/^The/, 'the').replace(/^Triplet/, 'triplet')); });
  if (worst) t += `, ${worst.d > 0 ? 'latest' : 'earliest'} on ${worst.txt}`;

  const sd = Math.round(r.sd), d = Math.round(r.drift);
  let s = `Spread ±${sd} ms (${sd < tol ? 'tight' : sd < 2 * tol ? 'fairly steady' : 'loose'}).`;
  s += d <= -8 ? ` You sped up: notes moved ${-d} ms earlier from start to finish.`
    : d >= 8 ? ` You slowed down: notes moved ${d} ms later from start to finish.`
      : ' Your tempo held steady.';
  if (r.noClick.n >= 3 && r.withClick.n >= 3) {
    s += ` With the click you averaged ${fmt(r.withClick.mean)}, without it ${fmt(r.noClick.mean)} (spread ±${Math.round(r.noClick.sd)} ms).`;
  }
  s += ` ${r.n} of ${r.exp} notes heard, ${r.missed} missed.`;
  return { title: t + '.', sub: s };
}
