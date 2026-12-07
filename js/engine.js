// Audio engine: context, mic input, click sounds, demo player, recording, playback and a background-safe timer.
export const CLICK_HZ = 3000; // speaker-mode click pitch; two notch filters remove it from the mic signal

export class Engine {
  constructor() {
    this.ctx = null; this.nodes = []; this.level = 0;
    this.rec = []; this.recOn = false; this.recLen = 0;
    this.onChunk = null; this.onTick = null;
    this.micSrc = null; this.stream = null; this.micDevice = null; this.worker = null;
  }

  async init() {
    if (!this.ctx) {
      const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      await c.audioWorklet.addModule('js/tap-worklet.js');
      this.tap = new AudioWorkletNode(c, 'tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
      this.tap.port.onmessage = e => this.chunk(e.data.f, e.data.d);
      this.bus = c.createGain(); this.bus.connect(this.tap);
      // A silent, always-running source keeps the analysis input active between notes; otherwise
      // Chrome stops delivering samples and the detector loses its history.
      this.keep = c.createConstantSource(); this.keep.offset.value = 0; this.keep.connect(this.bus); this.keep.start();
      const z = c.createGain(); z.gain.value = 0; this.tap.connect(z); z.connect(c.destination);
      this.out = c.createGain(); this.out.connect(c.destination);
      this.n1 = this.notch(); this.n2 = this.notch();
      const L = Math.floor(c.sampleRate * 0.2);
      this.noise = c.createBuffer(1, L, c.sampleRate);
      const nd = this.noise.getChannelData(0);
      for (let i = 0; i < L; i++) nd[i] = Math.random() * 2 - 1;
      this.plucks = [82.41, 110, 146.83, 196, 246.94, 329.63].map(f => this.ks(f));
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  get sr() { return this.ctx ? this.ctx.sampleRate : 48000; }
  outLat() { return this.ctx ? (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0) : 0; }

  notch() {
    const f = this.ctx.createBiquadFilter();
    f.type = 'notch'; f.frequency.value = CLICK_HZ; f.Q.value = 4;
    return f;
  }

  chunk(f, d) {
    let pk = 0;
    for (let i = 0; i < d.length; i += 4) { const a = Math.abs(d[i]); if (a > pk) pk = a; }
    this.level = Math.max(this.level, pk);
    if (this.recOn && this.recLen < this.sr * 900) { this.rec.push({ f, d }); this.recLen += d.length; }
    if (this.onChunk) this.onChunk(f, d);
  }

  async openMic(id) {
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    if (this.micSrc) { try { this.micSrc.disconnect(); } catch (e) { } }
    this.micSrc = null;
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } };
    if (id) audio.deviceId = { exact: id };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    this.micSrc = this.ctx.createMediaStreamSource(this.stream);
    this.micDevice = id;
  }

  async devices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId);
  }

  route({ mic, speaker }) {
    if (!this.ctx) return;
    for (const n of [this.micSrc, this.n1, this.n2]) { if (n) { try { n.disconnect(); } catch (e) { } } }
    if (!mic || !this.micSrc) return;
    if (speaker) { this.micSrc.connect(this.n1); this.n1.connect(this.n2); this.n2.connect(this.bus); }
    else this.micSrc.connect(this.bus);
  }

  setChannel(ch) { if (this.tap) this.tap.port.postMessage({ ch }); }

  // kind: accent | beat | sub
  click(t, kind, o) {
    const c = this.ctx, g = c.createGain();
    const vol = (o.vol ?? 0.8) * (kind === 'accent' ? 1 : kind === 'sub' ? 0.4 : 0.7);
    g.connect(this.out);
    let src;
    if (o.speaker || o.sound === 'beep') {
      src = c.createOscillator();
      src.frequency.value = o.speaker ? CLICK_HZ : kind === 'accent' ? 1760 : kind === 'sub' ? 990 : 1320;
      const att = o.speaker ? 0.004 : 0.001, dec = o.speaker ? 0.045 : 0.04;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
      src.connect(g); src.start(t); src.stop(t + 0.06);
    } else if (o.sound === 'wood') {
      src = c.createOscillator(); src.type = 'triangle';
      const f = kind === 'accent' ? 1250 : kind === 'sub' ? 700 : 900;
      src.frequency.setValueAtTime(f * 1.6, t); src.frequency.exponentialRampToValueAtTime(f, t + 0.012);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.0006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      src.connect(g); src.start(t); src.stop(t + 0.08);
    } else {
      src = c.createBufferSource(); src.buffer = this.noise;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = kind === 'accent' ? 5000 : 7000;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.0005); g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'accent' ? 0.09 : 0.045));
      src.connect(hp); hp.connect(g); src.start(t); src.stop(t + 0.12);
    }
    this.track(src);
  }

  ks(f) { // Karplus-Strong plucked string for the demo player
    const c = this.ctx, sr = c.sampleRate, L = Math.floor(sr * 1.4), b = c.createBuffer(1, L, sr), d = b.getChannelData(0), P = Math.round(sr / f);
    for (let i = 0; i < P; i++) d[i] = Math.random() * 2 - 1;
    for (let i = P; i < L; i++) d[i] = 0.995 * 0.5 * (d[i - P] + (i > P ? d[i - P - 1] : 0));
    // Fade the tail out: a buffer that stops while still ringing makes a click the detector would rightly hear as a note.
    const F = Math.floor(sr * 0.5);
    for (let i = 0; i < L; i++) d[i] *= 0.5 * (i < L - F ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (i - (L - F)) / F));
    return b;
  }

  // o.outOnly: to the speakers only, not into the analysis input (used to demonstrate the written rhythm).
  // o.dur: damp the string after this many seconds, so short and long notes sound different.
  pluck(t, idx, o = {}) {
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain(), gain = o.gain ?? 0.6;
    g.gain.value = gain; src.buffer = this.plucks[idx % this.plucks.length];
    src.connect(g); if (!o.outOnly) g.connect(this.bus); g.connect(this.out);
    src.start(t);
    if (o.dur) { const e = t + Math.max(0.06, o.dur); g.gain.setValueAtTime(gain, e); g.gain.linearRampToValueAtTime(0, e + 0.04); src.stop(e + 0.05); }
    this.track(src);
  }

  track(n) { this.nodes.push(n); if (this.nodes.length > 600) this.nodes = this.nodes.slice(-300); }
  stopAll() { this.nodes.forEach(n => { try { n.stop(); } catch (e) { } }); this.nodes = []; }

  startRec() { this.rec = []; this.recLen = 0; this.recOn = true; }
  stopRec() { this.recOn = false; const r = this.rec; this.rec = []; return r; }

  bufferFrom(chunks) {
    if (!chunks || !chunks.length) return null;
    const f0 = chunks[0].f, last = chunks[chunks.length - 1], len = last.f + last.d.length - f0;
    if (len <= 0) return null;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate), data = buf.getChannelData(0);
    for (const c of chunks) { const o = c.f - f0; if (o >= 0 && o + c.d.length <= len) data.set(c.d, o); }
    return { buf, f0 };
  }

  playBuffer(buf, when, offset) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.connect(this.out); s.start(when, Math.max(0, offset));
    return s;
  }

  // A worker timer keeps the scheduler running when the tab is in the background.
  startTimer() {
    if (!this.worker) {
      const src = 'let id=0;onmessage=e=>{clearInterval(id);if(e.data)id=setInterval(()=>postMessage(0),25)}';
      this.worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      this.worker.onmessage = () => { if (this.onTick) this.onTick(); };
    }
    this.worker.postMessage(1);
  }
  stopTimer() { if (this.worker) this.worker.postMessage(0); }
}
