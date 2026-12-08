// The timeline: beat grid, waveform, each note's position and its timing error, scrolling past a playhead.
import { cls } from './analysis.js';
import { H } from './dsp.js';
import { firstAfter } from './grid.js';

// The recorded samples themselves: a min/max band per pixel, or, zoomed in further, a line through every
// sample with a dot on each once they're far enough apart to see.
function drawSamples(cx, pal, sm, tk, L) {
  const { data, f0, peak } = sm, n = data.length, sr = tk.sr, hh = (L.wBot - L.wTop) / 2;
  const sc = 0.95 * hh / Math.max(peak, 1e-4);
  const sAt = x => (L.vt + (x - L.px) / L.pps + tk.lat) * sr - f0; // sample position under screen x
  const spp = sr / L.pps;
  cx.fillStyle = pal.wave; cx.strokeStyle = pal.wave;
  if (spp >= 1) {
    for (let x = 0; x < L.W; x++) {
      const a = Math.max(0, Math.floor(sAt(x))), b = Math.min(n, Math.ceil(sAt(x + 1)));
      if (b <= a) continue;
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i < b; i++) { const v = data[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      cx.fillRect(x, L.wMid - hi * sc, 1, Math.max(1, (hi - lo) * sc));
    }
    return;
  }
  const a = Math.max(0, Math.floor(sAt(0)) - 1), b = Math.min(n - 1, Math.ceil(sAt(L.W)) + 1);
  if (b <= a) return;
  const xOf = i => L.X((i + f0) / sr - tk.lat);
  cx.lineWidth = 1.5; cx.beginPath();
  for (let i = a; i <= b; i++) { const x = xOf(i), y = L.wMid - data[i] * sc; if (i === a) cx.moveTo(x, y); else cx.lineTo(x, y); }
  cx.stroke();
  if (L.pps / sr >= 6) for (let i = a; i <= b; i++) { cx.beginPath(); cx.arc(xOf(i), L.wMid - data[i] * sc, 2, 0, 7); cx.fill(); }
}

export function drawLane(cv, pal, tk, vt, o) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, Hc = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hc * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hc * dpr); }
  const cx = cv.getContext('2d');
  cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, Hc);
  if (!tk || !W) return;

  const g = tk.grid, sp = o.span, pps = W / sp, px = W * 0.7, X = t => px + (t - vt) * pps, tL = vt - 0.7 * sp, tR = vt + 0.3 * sp;
  const top = 26, wTop = top + 6, wBot = Math.round(Hc * 0.55), wMid = (wTop + wBot) / 2;
  const sTop = wBot + 16, sBot = Hc - 10, sMid = (sTop + sBot) / 2, sH = (sBot - sTop) / 2;
  const font = (w, z) => `${w} ${z}px Archivo, system-ui, sans-serif`;
  const beatPx = 60 / g.bpm * pps, barEvery = Math.max(1, Math.ceil(80 / (beatPx * g.beats)));

  // bars without a click
  for (let b = 0; b < g.barStart.length; b++) {
    if (g.barAud[b]) continue;
    const bs = g.barStart[b], be = b + 1 < g.barStart.length ? g.barStart[b + 1] : bs + g.beats * 60 / g.barBpm[b];
    if (be < tL || bs > tR) continue;
    cx.fillStyle = pal.silent; cx.fillRect(X(bs), top, X(be) - X(bs), Hc - top);
    if ((X(be) - X(bs)) > 70) { cx.fillStyle = pal.muted; cx.font = font(600, 12); cx.textAlign = 'left'; cx.fillText('no click', X(bs) + 6, wBot - 6); }
  }

  // target window band in the error strip (strip scale is ±50 ms)
  const bandH = sH * Math.min(1, o.tol / 50);
  cx.fillStyle = pal.band; cx.fillRect(0, sMid - bandH, W, 2 * bandH);

  // subdivision lines
  if (g.sub > 1 && beatPx / g.sub > 7) {
    cx.setLineDash([3, 5]); cx.lineWidth = 1; cx.strokeStyle = pal.grid; cx.globalAlpha = 0.45;
    for (let i = firstAfter(g.G, tL); i < g.G.length && g.G[i].t <= tR; i++) {
      const p = g.G[i]; if (p.pos === 0) continue;
      const x = X(p.t); cx.beginPath(); cx.moveTo(x, top); cx.lineTo(x, Hc - 4); cx.stroke();
    }
    cx.setLineDash([]); cx.globalAlpha = 1;
  }

  // rhythm reading: a small marker above the waveform for each written note
  if (g.read) {
    cx.fillStyle = pal.ink; cx.globalAlpha = 0.55;
    for (let i = firstAfter(g.G, tL - 0.1); i < g.G.length && g.G[i].t <= tR + 0.1; i++) {
      const x = X(g.G[i].t);
      cx.beginPath(); cx.moveTo(x, wTop + 5); cx.lineTo(x - 5, wTop - 3); cx.lineTo(x + 5, wTop - 3); cx.closePath(); cx.fill();
    }
    cx.globalAlpha = 1;
  }

  // beat and bar lines with labels
  const B = g.beatsList;
  for (let i = firstAfter(B, tL - 1); i < B.length && B[i].t <= tR; i++) {
    const b = B[i], x = X(b.t), isBar = b.beat === 0;
    cx.strokeStyle = pal.ink; cx.globalAlpha = b.ci ? 0.3 : isBar ? 0.95 : 0.55; cx.lineWidth = isBar && !b.ci ? 3 : 1.5;
    cx.beginPath(); cx.moveTo(x, top); cx.lineTo(x, Hc - 4); cx.stroke();
    let lab = null;
    if (b.ci) lab = i === 0 ? 'count-in' : beatPx > 24 ? String(b.beat + 1) : null;
    else if (isBar) {
      if (b.bar % barEvery === 0) {
        lab = `bar ${b.bar + 1}`;
        if (b.bar > 0 && g.barBpm[b.bar] !== g.barBpm[b.bar - 1]) lab += ` · ${g.barBpm[b.bar]} bpm`;
      }
    } else if (beatPx > 24) lab = String(b.beat + 1);
    if (lab) {
      cx.globalAlpha = b.ci ? 0.6 : 1; cx.fillStyle = isBar ? pal.ink : pal.muted;
      cx.font = font(isBar ? 700 : 500, 13); cx.textAlign = 'left'; cx.fillText(lab, x + 4, 17);
    }
  }
  cx.globalAlpha = 1;
  if (g.end !== Infinity && g.end >= tL && g.end <= tR) {
    const x = X(g.end);
    cx.strokeStyle = pal.ink; cx.lineWidth = 3; cx.beginPath(); cx.moveTo(x, top); cx.lineTo(x, Hc - 4); cx.stroke();
    cx.fillStyle = pal.ink; cx.font = font(700, 13); cx.textAlign = 'left'; cx.fillText('end', x + 4, 17);
  }

  // waveform: the real samples when zoomed in further than the loudness outline's resolution, else the outline
  const src = tk.live ? tk.det : tk;
  const env = src && src.env, eF0 = src ? src.envF0 : -1, mx = (src && src.envMax) || 0.02;
  const sm = o.samples, sppx = sm ? tk.sr / pps : Infinity; // recording samples per screen pixel
  if (sm && sppx < H * 1.5) drawSamples(cx, pal, sm, tk, { W, X, pps, px, vt, wTop, wBot, wMid });
  else if (env && env.length && eF0 >= 0) {
    const sr = tk.sr, i0 = Math.max(0, Math.floor(((tL + tk.lat) * sr - eF0) / H)), i1 = Math.min(env.length - 1, Math.ceil(((tR + tk.lat) * sr - eF0) / H)), hh = (wBot - wTop) / 2;
    cx.fillStyle = pal.wave;
    let lx = null, acc = 0;
    const flush = () => { if (lx !== null) cx.fillRect(lx, wMid - acc * hh, 1, Math.max(1, 2 * acc * hh)); };
    for (let i = i0; i <= i1; i++) {
      const x = Math.floor(X((eF0 + i * H) / sr - tk.lat)), a = Math.sqrt(Math.min(1, env[i] / mx));
      if (x !== lx) { flush(); lx = x; acc = a; } else if (a > acc) acc = a;
    }
    flush();
  }

  // time scale bar when zoomed in closer than a couple of beats
  if (sp < 2 * 60 / g.bpm) {
    const want = W / 6 / pps * 1000, nice = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find(v => v >= want) || 1000;
    const len = nice / 1000 * pps, x1 = W - 14, y = wBot - 4;
    cx.strokeStyle = pal.ink; cx.fillStyle = pal.ink; cx.lineWidth = 2; cx.globalAlpha = 0.8;
    cx.beginPath(); cx.moveTo(x1 - len, y - 4); cx.lineTo(x1 - len, y); cx.lineTo(x1, y); cx.lineTo(x1, y - 4); cx.stroke();
    cx.font = font(700, 12); cx.textAlign = 'center'; cx.fillText(`${nice} ms`, x1 - len / 2, y - 7);
    cx.globalAlpha = 1;
  }

  // error strip
  cx.strokeStyle = pal.grid; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(0, sMid); cx.lineTo(W, sMid); cx.stroke();
  cx.font = font(600, 13); cx.textAlign = 'left';
  cx.fillStyle = pal.late; cx.fillText('late', 8, sTop + 12);
  cx.fillStyle = pal.early; cx.fillText('early', 8, sBot - 2);

  // notes
  for (const h of Object.values(tk.byK)) {
    if (h.t < tL - 0.1 || h.t > tR + 0.1) continue;
    const p = g.G[h.k]; if (!p) continue;
    const gx = X(p.t), hx = X(h.t), c = pal[cls(h.off, o.tol)], bh = Math.max(-0.85, Math.min(0.85, h.off / 50)) * sH;
    const bw = Math.max(4, Math.min(14, p.step * pps * 0.3));
    cx.strokeStyle = c; cx.fillStyle = c; cx.lineWidth = 2;
    cx.beginPath(); cx.moveTo(gx, wMid); cx.lineTo(hx, wMid); cx.stroke();
    cx.beginPath(); cx.arc(hx, wMid, 5, 0, 7); cx.fill();
    cx.fillRect(gx - bw / 2, bh > 0 ? sMid - bh : sMid, bw, Math.max(2, Math.abs(bh)));
    if (p.step * pps > 38) { cx.font = font(700, 12); cx.textAlign = 'center'; cx.fillText(Math.round(h.off), gx, bh > 0 ? sMid - bh - 5 : sMid - bh + 14); }
  }

  // playhead and beat light
  if (o.moving) {
    cx.globalAlpha = 0.85; cx.strokeStyle = pal.ink; cx.lineWidth = 2;
    cx.beginPath(); cx.moveTo(px, top - 4); cx.lineTo(px, Hc); cx.stroke(); cx.globalAlpha = 1;
    const bi = firstAfter(B, vt + 1e-6) - 1, b = B[bi];
    const on = b && (vt - b.t) < 0.15 * b.dur && (b.ci || b.audible || o.light);
    if (on) { const down = b.beat === 0; cx.fillStyle = down ? pal.late : pal.ink; cx.beginPath(); cx.arc(W - 22, 18, down ? 11 : 8, 0, 7); cx.fill(); }
    else { cx.strokeStyle = pal.grid; cx.lineWidth = 1.5; cx.beginPath(); cx.arc(W - 22, 18, 8, 0, 7); cx.stroke(); }
  }
}
