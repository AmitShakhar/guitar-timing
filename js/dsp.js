// Onset detection: spectral flux on 512-sample frames (hop 128), adaptive threshold and peak picking,
// then each onset is refined to the exact sample where the attack starts.
export const N = 512, H = 128;
const LOGN = 9;

const rev = new Uint16Array(N);
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < LOGN; b++) r |= ((i >> b) & 1) << (LOGN - 1 - b); rev[i] = r; }
const cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = -Math.sin(2 * Math.PI * i / N); }
const hann = new Float64Array(N);
for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
const re = new Float64Array(N), im = new Float64Array(N);

function fft() {
  for (let i = 0; i < N; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let s = 2; s <= N; s <<= 1) {
    const h = s >> 1, st = N / s;
    for (let i = 0; i < N; i += s) for (let j = 0; j < h; j++) {
      const k = j * st, wr = cosT[k], wi = sinT[k], a = i + j, b = a + h;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}

export class Detector {
  constructor(sr, sens) {
    this.sr = sr; this.sens = sens; this.active = false; this.onOnset = null;
    this.RS = 1 << 17; this.ring = new Float32Array(this.RS);
    this.written = -1; this.next = -1; this.pm = new Float64Array(N / 2);
    this.fl = []; this.ff = []; this.env = []; this.envF0 = -1; this.envMax = 0.02;
    this.base = 0; this.last = -1e12; this.minGap = 0.05; this.holdA = -1; this.holdB = -1; this.gaps = 0;
  }
  push(f, d) {
    const M = this.RS - 1;
    if (this.written >= 0 && f !== this.written) {
      // The audio thread skipped some samples (a dropout). Fill the hole with silence so nothing stale is
      // analysed, keep the hop grid (so the waveform stays aligned), and ignore flux until the window is clean.
      this.gaps = (this.gaps || 0) + 1; (this.gapAt = this.gapAt || []).push(f / this.sr);
      if (f > this.written) {
        for (let i = this.written; i < f && i < this.written + this.RS; i++) this.ring[i & M] = 0;
        this.holdA = this.written - N; this.holdB = f + N;
      } else this.next = -1;
    }
    for (let i = 0; i < d.length; i++) this.ring[(f + i) & M] = d[i];
    this.written = f + d.length;
    if (!this.active) return;
    if (this.next < 0) this.next = f;
    while (this.next + N <= this.written) { this.frame(this.next); this.next += H; }
  }
  frame(f0) {
    const M = this.RS - 1, R = this.ring;
    for (let i = 0; i < N; i++) { re[i] = R[(f0 + i) & M] * hann[i]; im[i] = 0; }
    fft();
    let fl = 0;
    for (let k = 1; k < N / 2; k++) {
      const m = Math.log1p(100 * Math.hypot(re[k], im[k])), d = m - this.pm[k];
      if (d > 0) fl += d;
      this.pm[k] = m;
    }
    if (f0 > this.holdA && f0 < this.holdB) fl = 0; // frame touches a dropout
    let pk = 0;
    for (let i = N - H; i < N; i++) { const v = Math.abs(R[(f0 + i) & M]); if (v > pk) pk = v; }
    if (this.envF0 < 0) this.envF0 = f0 + N - H;
    this.env.push(pk); if (pk > this.envMax) this.envMax = pk;
    this.fl.push(fl); this.ff.push(f0);
    // Slow noise-floor estimate. It may only creep upwards, so a loud first note after digital silence
    // can't inflate it and hide the next few notes.
    this.base = this.base * 0.995 + 0.005 * Math.min(fl, this.base * 3 + 1);

    const F = this.fl, c = F.length - 4;
    if (c < 30) return;
    const v = F[c];
    for (let i = c - 3; i <= c + 3; i++) if (i !== c && F[i] > v) return;
    let s = 0; for (let i = c - 30; i < c; i++) s += F[i];
    if (v < 1.5 * (s / 30) + 1.5 * this.base + 5) return;
    let e = 0; for (let i = c; i <= c + 3; i++) e = Math.max(e, this.env[i]);
    if (e < 10 ** ((-24 - this.sens * 4) / 20)) return;
    const t = this.refine(this.ff[c]);
    if (t - this.last < this.minGap * this.sr) return;
    this.last = t;
    if (this.onOnset) this.onOnset(t / this.sr);
  }
  // Works on the first difference of the signal (a simple high-pass): a pick attack is bright,
  // while strings still ringing from the previous note are mostly low frequencies, so they don't trigger it early.
  refine(f0) {
    const M = this.RS - 1, R = this.ring, a = f0 - 2 * H, b = Math.min(f0 + N + H, this.written), B = 32, bl = [];
    const hp = i => Math.abs(R[i & M] - R[(i - 1) & M]);
    for (let s = a; s < b; s += B) { let p = 0; for (let i = s; i < s + B && i < b; i++) { const v = hp(i); if (v > p) p = v; } bl.push(p); }
    let mx = 0, mi = 0;
    bl.forEach((v, i) => { if (v > mx) { mx = v; mi = i; } });
    let b0 = Infinity;
    for (let i = 0; i < Math.min(4, mi + 1); i++) b0 = Math.min(b0, bl[i]);
    const tg = b0 + 0.25 * (mx - b0);
    for (let i = 0; i <= mi; i++) if (bl[i] >= tg) {
      for (let j = a + i * B; j < a + i * B + B; j++) if (hp(j) >= tg) return j;
      return a + i * B;
    }
    return f0 + N / 2;
  }
}
