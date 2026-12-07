// Rhythm notation for reading mode: two rows of music on a one-line staff. The row being played and the next
// row take turns (top, bottom, top…), so the music never jumps under your eyes while a cursor moves through it.
// Noteheads turn blue, green or orange as you play them; notes you missed turn grey.
import { cls } from './analysis.js';
import { barAt } from './grid.js';

// As many bars per line (up to 4) as fit with at least 14 px per sixteenth, so noteheads never collide.
export const perLine = (W, beats) => Math.max(1, Math.min(4, Math.floor((W - 56) / (beats * 4 * 14 + 26))));

export function drawSheet(cv, pal, g, vt, o) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, Hc = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hc * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hc * dpr); }
  const cx = cv.getContext('2d');
  cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, Hc);
  cv._lay = null;
  if (!g || !g.read || !W) return;

  const PL = perLine(W, g.beats), rowH = Hc / 2, mL = 44, mR = 12, barW = (W - mL - mR) / PL;
  const cb = barAt(g, vt), L = Math.floor(Math.max(0, cb) / PL), nb = g.score.length;
  const font = (w, z) => `${w} ${z}px Archivo, system-ui, sans-serif`;
  const slots = g.beats * 4, slotPx = (barW - 26) / slots;
  const lay = cv._lay = { g, mL, barW, slots, slotPx, rows: [] }; // remembered for sheetHit

  for (let r = 0; r < 2; r++) {
    const li = L % 2 === r ? L : L + 1, b0 = li * PL;
    if (b0 >= nb) continue;
    const top = r * rowH, y = Math.round(top + rowH * 0.64), nBars = Math.min(PL, nb - b0);
    lay.rows.push({ top, h: rowH, b0, nBars });
    const current = li === L && cb >= 0;

    // bar backgrounds: the bar being played, and bars without a click
    for (let j = 0; j < nBars; j++) {
      const b = b0 + j, x0 = mL + j * barW;
      if (!g.barAud[b]) { cx.fillStyle = pal.silent; cx.fillRect(x0, top + 4, barW, rowH - 8); }
      if (o.cursor && b === cb) { cx.fillStyle = pal.band; cx.fillRect(x0, top + 4, barW, rowH - 8); }
    }

    // staff line, time signature, bar numbers and bar lines
    cx.strokeStyle = pal.ink; cx.fillStyle = pal.ink; cx.lineWidth = 1.3; cx.globalAlpha = current || !o.cursor ? 1 : 0.75;
    cx.beginPath(); cx.moveTo(8, y); cx.lineTo(mL + nBars * barW, y); cx.stroke();
    cx.font = font(800, 17); cx.textAlign = 'center';
    cx.fillText(String(g.beats), 24, y - 4); cx.fillText('4', 24, y + 16);
    for (let j = 0; j < nBars; j++) {
      const b = b0 + j, x0 = mL + j * barW, x1 = x0 + barW, last = g.end !== Infinity && b === g.barStart.length - 1;
      cx.font = font(600, 12); cx.textAlign = 'left'; cx.fillStyle = pal.muted;
      let lab = String(b + 1);
      if (b > 0 && g.barBpm[b] !== g.barBpm[b - 1]) lab += ` · ${g.barBpm[b]} bpm`;
      if (!g.barAud[b] && barW > 120) lab += ' · no click';
      cx.fillText(lab, x0 + 4, top + 16);
      cx.strokeStyle = pal.ink; cx.lineWidth = last ? 3.5 : 1.3;
      cx.beginPath(); cx.moveTo(x1 - (last ? 2 : 0), y - 14); cx.lineTo(x1 - (last ? 2 : 0), y + 14); cx.stroke();
      if (last) { cx.lineWidth = 1.3; cx.beginPath(); cx.moveTo(x1 - 7, y - 14); cx.lineTo(x1 - 7, y + 14); cx.stroke(); }
      drawBar(cx, pal, g, b, x0 + 14, y, slotPx, o, font);
    }
    cx.globalAlpha = 1;

    // cursor
    if (o.cursor && current) {
      const bd = g.beats * 60 / g.barBpm[cb], f = Math.max(0, Math.min(1, (vt - g.barStart[cb]) / bd));
      const x = mL + (cb - b0) * barW + 14 + f * slots * slotPx;
      cx.strokeStyle = pal.late; cx.lineWidth = 2.5;
      cx.beginPath(); cx.moveTo(x, top + 22); cx.lineTo(x, top + rowH - 6); cx.stroke();
    }
  }
}

// Which bar and sixteenth of the music sits under a point (CSS px inside the canvas), as last drawn; null if none.
export function sheetHit(cv, x, y) {
  const L = cv._lay; if (!L) return null;
  const row = L.rows.find(r => y >= r.top && y < r.top + r.h); if (!row) return null;
  const j = Math.max(0, Math.min(row.nBars - 1, Math.floor((x - L.mL) / L.barW)));
  const slot = Math.max(0, Math.min(L.slots - 1, Math.floor((x - (L.mL + j * L.barW + 17) + L.slotPx / 2) / L.slotPx))); // nearest notehead
  return { g: L.g, bar: row.b0 + j, slot };
}

function drawBar(cx, pal, g, b, x0, y, slotPx, o, font) {
  const ev = g.score[b], xs = s => x0 + s * slotPx + 3;
  const color = e => {
    const h = o.hits && o.hits[e.k];
    if (h) return pal[cls(h.off, o.tol)];
    const p = g.G[e.k];
    return p && p.t < o.until ? pal.grid : pal.ink;
  };
  const stemX = x => x + 4.9, stemTop = y - 31;

  // rests
  for (const e of ev) if (e.rest) rest(cx, pal.ink, xs(e.s) + 1, y, e.d);

  // notes: heads, stems, dots and timing labels
  for (const e of ev) {
    if (e.rest) continue;
    const x = xs(e.s), c = color(e);
    cx.fillStyle = c; cx.strokeStyle = c;
    cx.save(); cx.translate(x, y); cx.rotate(-0.35); cx.beginPath(); cx.ellipse(0, 0, 5.7, 4.1, 0, 0, 7);
    if (e.d >= 8) { cx.lineWidth = 1.9; cx.stroke(); } else cx.fill();
    cx.restore();
    cx.lineWidth = 1.6; cx.beginPath(); cx.moveTo(stemX(x), y - 1.5); cx.lineTo(stemX(x), stemTop); cx.stroke();
    if (e.d === 3 || e.d === 6) { cx.beginPath(); cx.arc(x + 10.5, y - 2, 1.9, 0, 7); cx.fill(); }
    const h = o.hits && o.hits[e.k];
    if (h && e.d * slotPx >= 22) {
      cx.font = font(700, 11); cx.textAlign = 'center';
      cx.fillText((h.off >= 0 ? '+' : '−') + Math.abs(Math.round(h.off)), x + 1, y + 23);
    }
  }

  // flags and beams, beat by beat
  const beams = e => e.d === 1 ? 2 : e.d < 4 ? 1 : 0;
  for (let bt = 0; bt < g.beats; bt++) {
    const grp = ev.filter(e => !e.rest && e.d < 4 && (e.s >> 2) === bt && (e.s & 3) + e.d <= 4);
    if (!grp.length) continue;
    if (grp.length === 1) {
      const e = grp[0], sx = stemX(xs(e.s));
      cx.strokeStyle = color(e); cx.lineWidth = 2;
      for (let i = 0; i < beams(e); i++) {
        const ty = stemTop + i * 7;
        cx.beginPath(); cx.moveTo(sx, ty); cx.bezierCurveTo(sx + 2, ty + 6, sx + 11, ty + 8, sx + 8, ty + 17); cx.stroke();
      }
      continue;
    }
    cx.fillStyle = pal.ink;
    const a = stemX(xs(grp[0].s)), z = stemX(xs(grp[grp.length - 1].s));
    cx.fillRect(a - 0.8, stemTop, z - a + 1.6, 4.5);
    grp.forEach((e, i) => {
      if (beams(e) < 2) return;
      const x = stemX(xs(e.s)), nx = grp[i + 1], px = grp[i - 1];
      if (nx && beams(nx) === 2) cx.fillRect(x - 0.8, stemTop + 7.5, stemX(xs(nx.s)) - x + 1.6, 4.5);
      else if (!(px && beams(px) === 2)) {
        const dir = i === grp.length - 1 ? -1 : 1;
        cx.fillRect(dir > 0 ? x - 0.8 : x - 8.8, stemTop + 7.5, 9.6, 4.5);
      }
    });
  }
}

function rest(cx, ink, x, y, d) {
  cx.strokeStyle = ink; cx.fillStyle = ink; cx.lineCap = 'round'; cx.lineJoin = 'round';
  if (d >= 8) { cx.fillRect(x - 5, y - 5, 12, 5); }
  else if (d >= 4) {
    cx.lineWidth = 2.6; cx.beginPath();
    cx.moveTo(x - 1, y - 14); cx.lineTo(x + 4, y - 7); cx.lineTo(x - 1, y - 1); cx.lineTo(x + 4, y + 5);
    cx.quadraticCurveTo(x - 4, y + 3, x + 1, y + 11); cx.stroke();
  } else {
    const hooks = d === 1 ? 2 : 1;
    cx.lineWidth = 1.7;
    cx.beginPath(); cx.moveTo(x + 5, y - 9); cx.lineTo(x + (hooks === 2 ? -0.5 : 1), y + (hooks === 2 ? 10 : 7)); cx.stroke();
    for (let i = 0; i < hooks; i++) {
      const hy = y - 8 + i * 6, hx = x + 5 - i * 1.6;
      cx.beginPath(); cx.arc(hx - 5, hy, 2.3, 0, 7); cx.fill();
      cx.beginPath(); cx.moveTo(hx - 5, hy + 1.5); cx.quadraticCurveTo(hx - 2, hy + 2.5, hx, hy - 1); cx.stroke();
    }
  }
  cx.lineCap = 'butt'; cx.lineJoin = 'miter';
}
