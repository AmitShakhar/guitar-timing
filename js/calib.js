// Automatic latency measurement. The app plays short sweeps ("chirps") while the headphones or speaker
// are held to the microphone, records them back, and finds each one in the recording by cross-correlation.
// The delay between when a chirp was scheduled and when it arrives is the round trip a played note goes through.

export const CAL = { count: 10, maxLag: 0.6, gapMin: 0.72, gapMax: 0.9, pre: 0.01, qMin: 8, agree: 0.0015 };

// 40 ms exponential sweep, 300 Hz up to 8 kHz, with short fades so it starts and ends without a click.
export function makeProbe(sr) {
  const L = Math.round(sr * 0.04), T = L / sr, f1 = 300, f2 = Math.min(8000, sr * 0.4), k = Math.log(f2 / f1);
  const F = Math.round(sr * 0.002), p = new Float32Array(L);
  for (let i = 0; i < L; i++) {
    const t = i / sr, ph = 2 * Math.PI * f1 * T / k * (Math.exp(t / T * k) - 1);
    const w = i < F ? 0.5 - 0.5 * Math.cos(Math.PI * i / F) : i >= L - F ? 0.5 - 0.5 * Math.cos(Math.PI * (L - 1 - i) / F) : 1;
    p[i] = 0.85 * w * Math.sin(ph);
  }
  return p;
}

// Copy frames [from, from+len) out of the recorded chunks; `got` counts how many were actually recorded.
export function slice(chunks, from, len) {
  const x = new Float32Array(len); let got = 0;
  for (const c of chunks) {
    const a = Math.max(from, c.f), b = Math.min(from + len, c.f + c.d.length);
    if (b > a) { x.set(c.d.subarray(a - c.f, b - c.f), a - from); got += b - a; }
  }
  return { x, got };
}

function fft(re, im, inv) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < h; j++) {
        const a = i + j, b = a + h, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// Find the probe in a recorded segment. Generalised cross-correlation with partial phase transform
// (each frequency's weight flattened by |X|^0.8), limited to 250 Hz – 9 kHz: this gives a sharp peak
// even through small headphone drivers, room echoes and laptop mics.
// Returns the probe's start within the segment in seconds (minus `pre`) and a quality ratio, peak / RMS.
export function locate(seg, probe, sr, pre) {
  let N = 1; while (N < seg.length + probe.length) N <<= 1;
  const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
  ar.set(seg); br.set(probe);
  fft(ar, ai); fft(br, bi);
  const lo = Math.floor(250 * N / sr), hi = Math.ceil(9000 * N / sr);
  for (let k = 0; k < N; k++) {
    const kk = k <= N / 2 ? k : N - k;
    if (kk < lo || kk > hi) { ar[k] = ai[k] = 0; continue; }
    const re = ar[k] * br[k] + ai[k] * bi[k], im = ai[k] * br[k] - ar[k] * bi[k];
    const m = Math.pow(re * re + im * im, 0.4) + 1e-30;
    ar[k] = re / m; ai[k] = im / m;
  }
  fft(ar, ai, true);
  const n = seg.length - probe.length + 1;
  let best = 0, at = 0, ss = 0;
  for (let l = 0; l < n; l++) { const v = Math.abs(ar[l]); ss += v * v; if (v > best) { best = v; at = l; } }
  const rms = Math.sqrt(ss / n);
  let d = 0;
  if (at > 0 && at < n - 1) { // parabolic interpolation for sub-sample precision; the sign handles a polarity flip
    const s = Math.sign(ar[at]), a = s * ar[at - 1], b = s * ar[at], c = s * ar[at + 1], den = a - 2 * b + c;
    if (den < 0) d = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
  }
  return { lag: (at + d) / sr - pre, q: best / (rms + 1e-30) };
}

// Combine the per-chirp results: keep clear detections that agree with the median, average them.
export function summarize(list) {
  const good = list.filter(m => m && m.q >= CAL.qMin).map(m => m.lag).sort((a, b) => a - b);
  if (!good.length) return { ok: false, heard: 0 };
  const med = good[good.length >> 1];
  const ins = good.filter(x => Math.abs(x - med) <= CAL.agree);
  const lat = ins.reduce((s, x) => s + x, 0) / ins.length;
  const spread = ins[ins.length - 1] - ins[0];
  return { ok: ins.length >= Math.ceil(list.length * 0.6), lat, n: ins.length, heard: good.length, spread, range: good[good.length - 1] - good[0] };
}
