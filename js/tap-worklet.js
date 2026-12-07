// Runs on the audio thread: hands the main thread blocks of 1024 input samples,
// each stamped with its frame on the AudioContext clock (the same clock the clicks are scheduled on).
class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.b = new Float32Array(1024); this.n = 0; this.f = 0; this.ch = 'mix';
    this.port.onmessage = e => { if (e.data && e.data.ch !== undefined) this.ch = e.data.ch; };
  }
  flush() { this.port.postMessage({ f: this.f, d: this.b.slice(0, this.n) }); this.n = 0; }
  process(inputs) {
    const inp = inputs[0];
    if (!inp || !inp.length) return true;
    const L = inp[0].length;
    if (this.n > 0 && currentFrame !== this.f + this.n) this.flush();
    if (this.n === 0) this.f = currentFrame;
    const b = this.b, o = this.n;
    if (this.ch === 'l' || inp.length === 1) b.set(inp[0], o);
    else if (this.ch === 'r') b.set(inp[1], o);
    else { const a = inp[0], c = inp[1]; for (let i = 0; i < L; i++) b[o + i] = (a[i] + c[i]) * 0.5; }
    this.n += L;
    if (this.n >= 1024) this.flush();
    return true;
  }
}
registerProcessor('tap', Tap);
