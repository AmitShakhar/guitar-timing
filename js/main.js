// App controller: settings, takes, calibration, playback, results, history and the UI wiring.
import { Detector } from './dsp.js';
import { makeGrid, extendGrid, truncate, nearest, firstAfter, lookAhead, barAt, shiftGrid } from './grid.js';
import { drawSheet, perLine, sheetHit } from './sheet.js';
import { fitPattern, patternEvents, hasNotes, cellKinds, cycle, blankBar } from './compose.js';
import { LEVELS } from './rhythm.js';
import { analyze, verdict, cls, fmt } from './analysis.js';
import { Engine } from './engine.js';
import { drawLane } from './lane.js';
import { drawHist, drawDrift, breakdownHTML, drawProgress, SUBS } from './charts.js';
import * as hist from './history.js';
import { human, makeSample } from './sample.js';
import { wavBlob, csvText, download } from './export.js';
import { CAL, makeProbe, slice, locate, summarize } from './calib.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const selftest = location.hash.startsWith('#selftest');
const testArgs = Object.fromEntries(location.hash.split('&').slice(1).map(p => p.split('=')));
window.addEventListener('error', e => console.log('PAGEERROR ' + e.message + ' @' + e.filename + ':' + e.lineno));
window.addEventListener('unhandledrejection', e => console.log('PAGEERROR ' + ((e.reason && e.reason.message) || e.reason)));

/* ---------- settings ---------- */
const SKEY = 'timing-trainer.settings.v2';
const DEF = {
  read: 0, level: 2, bpm: 90, beats: 4, sub: 2, swing: 50, bars: 0, rampStep: 0, rampEvery: 4, rampMax: 160, tol: 10,
  clickMode: 'all', ciBars: 1, sound: 'beep', vol: 0.8, accent: true, subClick: false, guide: false,
  src: 'mic', style: 'rusher', device: '', channel: 'mix', speaker: false, lat: 0, sync: 0, sens: 6, zoom: 2, tab: 'practice',
  pattern: null, // "My own rhythm" (read = 2): one string per bar, see compose.js
};
const S = { ...DEF };
try { const old = JSON.parse(localStorage.getItem('timing-trainer.v1') || 'null'); if (old) for (const k of ['bpm', 'beats', 'sub', 'src', 'lat', 'sens']) if (old[k] !== undefined) S[k] = old[k]; } catch (e) { }
try { Object.assign(S, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { }
if (selftest) {
  Object.assign(S, { read: 0, level: 2, src: 'sim', style: 'pro', bars: 4, bpm: 100, sub: 2, swing: 50, clickMode: 'all', rampStep: 0, ciBars: 1, subClick: false });
  for (const [k, v] of Object.entries(testArgs)) if (k in S) S[k] = isNaN(+v) ? v : +v;
}
const save = () => { if (!selftest) try { localStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) { } };
// Timeline zoom, in bars on screen: from 64 bars down to a few milliseconds (single samples of the recording).
const ZMAX = 64, SPAN_MIN = 0.004; // seconds across the whole lane at the deepest zoom
S.zoom = Math.max(1e-4, Math.min(ZMAX, +S.zoom || 2));
S.pattern = fitPattern(S.pattern, S.beats);
if (selftest && testArgs.pat) S.pattern = fitPattern(decodeURIComponent(testArgs.pat).split('|'), S.beats); // #selftest&read=2&pat=x---x-x-|x.x.x---
const custom = () => S.read === 2;
// Length of the next take in bars (0 = until Stop). -1 means "once through my rhythm".
const effBars = () => S.bars < 0 ? (custom() ? S.pattern.length : 0) : S.bars;

/* ---------- state ---------- */
const eng = new Engine();
let mode = 'idle', take = null, shown = null, pb = null, cal = null, lis = null, activeDet = null, scrollT = 0, dirty = true;
let H = hist.load();
const sessionTakes = new Map();
// Rhythm reading: the music for the next take is chosen in advance so it can be previewed before Start.
const newSeed = () => 1 + Math.floor(Math.random() * 2147483646);
let nextSeed = selftest && testArgs.seed ? +testArgs.seed : newSeed(), preview = null, sheetPreview = true;
eng.onChunk = (f, d) => { if (activeDet) activeDet.push(f, d); };
eng.onTick = pump;

const clickOpts = () => ({ sound: S.sound, vol: S.vol, speaker: S.speaker && S.src === 'mic' });
const parseClick = v => { if (v.startsWith('gap')) { const [, a, b] = v.split('-'); return { mode: 'gap', on: +a, off: +b }; } return { mode: v, on: 2, off: 2 }; };
const span = tk => Math.max(SPAN_MIN, S.zoom * tk.grid.beats * 60 / tk.grid.bpm);
// The take's recording as one array of samples, for drawing the real waveform when zoomed in far.
function samplesOf(tk) {
  if (!tk || tk.live || !tk.rec || !tk.rec.length) return null;
  if (!tk.flat) {
    const r = tk.rec, f0 = r[0].f, last = r[r.length - 1], len = last.f + last.d.length - f0;
    if (len <= 0) return null;
    const data = new Float32Array(len); let peak = 0;
    for (const c of r) { const o = c.f - f0; if (o >= 0 && o + c.d.length <= len) data.set(c.d, o); }
    for (let i = 0; i < len; i++) { const a = Math.abs(data[i]); if (a > peak) peak = a; }
    tk.flat = { data, f0, peak };
  }
  return tk.flat;
}
const liveT = () => eng.ctx.currentTime - eng.outLat() - S.sync / 1000;
function msg(t, err) { const m = $('#msg'); m.textContent = t; m.classList.toggle('err', !!err); }
function setStatus(t) { const el = $('#status'); if (el.textContent !== t) el.textContent = t; }

/* ---------- microphone ---------- */
async function openMic() {
  if (eng.micSrc && eng.micDevice === S.device) return true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    msg('The microphone is unavailable on this page. Open it from http://localhost (run start.bat), or choose the demo player.', true);
    return false;
  }
  try { await eng.openMic(S.device); }
  catch (e) {
    if (S.device) { S.device = ''; save(); try { await eng.openMic(''); } catch (e2) { return micFail(e2); } }
    else return micFail(e);
  }
  eng.setChannel(S.channel);
  refreshDevices();
  return true;
}
function micFail(e) {
  msg(e && e.name === 'NotAllowedError' ? `Microphone permission was refused. Allow it ${window.Capacitor ? 'in your phone\'s Settings → Apps → Timing trainer → Permissions' : 'from the address bar'}, or choose the demo player.` : 'Could not open the microphone: ' + (e && e.message || e), true);
  return false;
}
async function refreshDevices() {
  try {
    const list = await eng.devices(), sel = $('#device');
    sel.innerHTML = '<option value="">System default</option>' + list.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Input ' + (i + 1))}</option>`).join('');
    sel.value = S.device;
    if (sel.value !== S.device) sel.value = '';
  } catch (e) { }
}

/* ---------- takes ---------- */
async function start() {
  if (mode === 'play') stopPlayback();
  if (mode === 'listen') stopListen();
  if (mode !== 'idle') return;
  if (custom() && !hasNotes(S.pattern)) { msg('Your rhythm has no notes yet. Click the boxes under the sheet music to write some.', true); return; }
  try { await eng.init(); } catch (e) { msg('Could not start audio: ' + e.message, true); return; }
  const sim = S.src === 'sim';
  if (!sim && !(await openMic())) return;
  eng.route({ mic: !sim, speaker: S.speaker });
  const det = new Detector(eng.sr, S.sens);
  const cm = parseClick(S.clickMode);
  const read = !!S.read, bars = effBars();
  const cfg = {
    read, level: S.level, seed: nextSeed, ...(custom() ? { custom: patternEvents(S.pattern) } : {}),
    bpm: S.bpm, beats: S.beats, sub: read ? 4 : S.sub, swing: !read && S.sub % 2 === 0 ? S.swing : 50, bars,
    ramp: { step: S.rampStep, every: S.rampEvery, max: S.rampMax }, clickMode: cm.mode, gapOn: cm.on, gapOff: cm.off, ciBars: S.ciBars,
  };
  const grid = makeGrid({ ...cfg, t0: eng.ctx.currentTime + 0.35 });
  extendGrid(grid, bars ? Infinity : grid.m0 + 4 + lookAhead(grid));
  if (read) { if (!custom()) nextSeed = newSeed(); preview = null; sheetPreview = false; }
  take = {
    cfg, grid, det, byK: {}, strays: 0, recent: [], live: true, lat: sim ? 0 : S.lat / 1000, sr: eng.sr,
    sim, style: S.style, src: S.src, truth: {}, cb: 0, cs: 0, sk: 0, gk: 0, simTotal: (bars || 16) * S.beats * S.sub,
  };
  const tk = take;
  det.onOnset = t => onOnset(tk, t);
  det.active = true; activeDet = det;
  eng.startRec();
  shown = take; mode = 'take';
  pump(); eng.startTimer();
  setRunning(); showLast(null); renderStats(analyze(take, 0, S.tol));
  msg(sim ? `The demo player is playing (${$('#style').selectedOptions[0].textContent.toLowerCase()}). Press Stop or Space when you've heard enough.`
    : read ? `Recording. Play ${custom() ? 'your rhythm' : 'the rhythm'} under the red cursor; the other line is what comes next. Press Stop or Space to finish.`
      : 'Recording. Play along after the count-in. Press Stop or Space to finish.');
}

function pump() {
  const c = eng.ctx; if (!c) return;
  const ahead = c.currentTime + 0.2;
  if (mode === 'take' && take) {
    const tk = take, g = tk.grid;
    if (g.maxBars === Infinity) extendGrid(g, ahead + 2 + lookAhead(g));
    const B = g.beatsList;
    while (tk.cb < B.length && B[tk.cb].t <= ahead) {
      const b = B[tk.cb];
      if (b.ci || b.audible) eng.click(b.t, S.accent && b.beat === 0 ? 'accent' : 'beat', clickOpts());
      tk.cb++;
    }
    while (tk.cs < g.G.length && g.G[tk.cs].t <= ahead) {
      const p = g.G[tk.cs];
      if (S.subClick && !g.read && p.pos > 0 && p.aud) eng.click(p.t, 'sub', clickOpts());
      tk.cs++;
    }
    if (tk.sim) while (tk.sk < g.G.length && g.G[tk.sk].t <= ahead) { simNote(tk, tk.sk); tk.sk++; }
    else if (g.read && S.guide) while (tk.gk < g.G.length && g.G[tk.gk].t <= ahead) { // guide notes follow the click: silent in no-click bars
      const p = g.G[tk.gk++];
      if (p.aud) eng.pluck(p.t, 3, { outOnly: true, dur: p.dur * 0.9, gain: 0.35 * S.vol });
    }
  }
  if (mode === 'listen' && lis) { // "Hear it": the written rhythm, plucked, over the click
    const g = lis.g, B = g.beatsList;
    while (lis.cb < B.length && B[lis.cb].t <= ahead) { const b = B[lis.cb++]; eng.click(b.t, S.accent && b.beat === 0 ? 'accent' : 'beat', { ...clickOpts(), vol: S.vol * 0.6 }); }
    while (lis.ck < g.G.length && g.G[lis.ck].t <= ahead) { const p = g.G[lis.ck++]; eng.pluck(p.t, 3, { outOnly: true, dur: p.dur * 0.9, gain: 0.7 }); }
  }
  if (mode === 'play' && pb) {
    const B = pb.tk.grid.beatsList;
    while (pb.cb < B.length && pb.P + (B[pb.cb].t - pb.T0) <= ahead) {
      const b = B[pb.cb];
      if (b.t >= pb.T0 - 0.01 && (b.ci || b.audible)) eng.click(pb.P + (b.t - pb.T0), S.accent && b.beat === 0 ? 'accent' : 'beat', { ...clickOpts(), vol: S.vol * 0.7 });
      pb.cb++;
    }
  }
}

function simNote(tk, k) {
  const p = tk.grid.G[k], off = human(p, k, tk.simTotal, tk.style, Math.random);
  if (off === null) return;
  tk.truth[k] = off;
  eng.pluck(p.t + off / 1000, p.pos === 0 ? (p.beat === 0 ? 0 : p.beat % 2 ? 2 : 1) : 3 + (p.pos % 3));
}

// How far (ms) a played note may land from a target and still count as that note rather than an extra one.
// Steady grid: 40% of a subdivision. Reading: the targets can be far apart, so 45% of the gap to the nearest
// neighbouring written note, capped at 35% of a beat; a sixteenth-only window would throw out notes 70 ms off at 86 bpm.
function matchWindow(g, i) {
  const p = g.G[i];
  if (!g.read) return p.step * 400;
  const gaps = [];
  if (i > 0) gaps.push(p.t - g.G[i - 1].t);
  if (i + 1 < g.G.length) gaps.push(g.G[i + 1].t - p.t);
  const beat = p.step * 4;
  return 1000 * Math.min(0.35 * beat, 0.45 * (gaps.length ? Math.min(...gaps) : beat));
}

function onOnset(tk, t) {
  if (!tk.live) return;
  const tc = t - tk.lat, G = tk.grid.G;
  if (tc < tk.grid.m0 - 0.1) return; // count-in
  const extra = () => { tk.strays++; (tk.strayAt = tk.strayAt || []).push((tc - tk.grid.m0) * 1000); };
  const i = nearest(G, tc);
  if (i < 0) { extra(); return; }
  const p = G[i], off = (tc - p.t) * 1000;
  if (selftest) (tk.dbg = tk.dbg || []).push([i, +off.toFixed(1)]);
  if (Math.abs(off) > matchWindow(tk.grid, i)) { extra(); return; }
  const prev = tk.byK[i];
  if (prev) { extra(); if (Math.abs(prev.off) <= Math.abs(off)) return; }
  tk.byK[i] = { k: i, t: tc, off };
  tk.recent.push(off); if (tk.recent.length > 8) tk.recent.shift();
  showLast(off, tk.recent);
  renderStats(analyze(tk, liveT() - 0.15, S.tol));
}

function finish() {
  if (mode !== 'take') return;
  const tk = take, g = tk.grid;
  tk.live = false; eng.stopTimer(); eng.stopAll();
  tk.det.active = false; activeDet = null;
  tk.rec = eng.stopRec();
  tk.stopT = Math.min(eng.ctx.currentTime - eng.outLat(), g.end);
  if (!tk.cfg.bars) {
    const played = g.barStart.filter(t => t < tk.stopT).length;
    truncate(g, played);
    tk.cfg = { ...tk.cfg, bars: g.builtBars };
    for (const k in tk.byK) if (+k >= g.G.length) delete tk.byK[k];
  }
  tk.env = tk.det.env; tk.envF0 = tk.det.envF0; tk.envMax = tk.det.envMax;
  mode = 'idle';
  const r = analyze(tk, tk.stopT, S.tol);
  let saved = false;
  if (!selftest && r.n >= 4) {
    const res = hist.add(H, tk, r); H = res.list; tk.histId = res.id; sessionTakes.set(res.id, tk); saved = true;
    renderProgress();
  }
  render(tk);
  msg(saved ? 'Take saved to your progress. Listen back, scroll through it, or press Start to go again.' : r.n ? 'Take finished. It was too short to save.' : 'No notes were heard. Check the input level meter and the sensitivity.');
  if (selftest) report(tk);
}

/* ---------- auto-sync: measure the round-trip latency with the headphones held to the mic ---------- */
const dlg = $('#calDlg');
let calState = 'setup', probe = null, probeBuf = null;
const msTxt = s => `${(s * 1000).toFixed(1)} ms`;
function calMsg(t, err) { const m = $('#calMsg'); m.textContent = t; m.classList.toggle('err', !!err); }

function calView(st) {
  calState = st;
  $('#calSetup').hidden = st !== 'setup'; $('#calRun').hidden = st === 'setup';
  const go = $('#calGo');
  go.disabled = st === 'run';
  go.textContent = st === 'setup' ? 'Start' : st === 'run' ? 'Measuring…' : st === 'fail' ? 'Try again' : `Use ${(Math.round(cal.sum.lat * 10000) / 10)} ms`;
  $('#calAgain').hidden = st !== 'done';
  $('#calCancel').textContent = st === 'run' ? 'Stop' : st === 'done' ? `Keep ${S.lat} ms` : st === 'fail' ? 'Close' : 'Cancel';
  if (st === 'setup' || st === 'run') calMsg('');
}

async function openCal() {
  if (mode === 'play') stopPlayback();
  if (mode !== 'idle' || dlg.open) return;
  cal = null; calView('setup'); dlg.showModal(); $('#calGo').focus();
  try { await eng.init(); } catch (e) { calMsg('Could not start audio: ' + e.message, true); return; }
  if (selftest && testArgs.loop) { testLoopback(+testArgs.loop); return; }
  if (await openMic()) eng.route({ mic: true, speaker: false }); // no click filter: the chirps cover a wide band
  else calMsg($('#msg').textContent, true);
}

function runCal() {
  if (mode !== 'idle' || !eng.ctx) return;
  if (!eng.micSrc && !eng.testLoop) { calMsg('The microphone isn\'t open yet. Allow it from the address bar and try again.', true); return; }
  const c = eng.ctx, sr = eng.sr;
  if (!probeBuf || probeBuf.sampleRate !== sr) { probe = makeProbe(sr); probeBuf = c.createBuffer(1, probe.length, sr); probeBuf.copyToChannel(probe, 0); }
  // Irregular gaps, each longer than the longest delay searched for, so one chirp can never be mistaken for the next.
  const ts = []; let t = c.currentTime + 0.6;
  for (let i = 0; i < CAL.count; i++) {
    const tt = Math.round(t * sr) / sr, s = c.createBufferSource();
    s.buffer = probeBuf; s.connect(eng.out); s.start(tt); eng.track(s); ts.push(tt);
    t = tt + CAL.gapMin + Math.random() * (CAL.gapMax - CAL.gapMin);
  }
  cal = { ts, res: [], sr };
  eng.startRec(); mode = 'cal'; setRunning(); calView('run'); calTicks();
}

function calStep() { // called every frame while measuring; analyses each chirp once its whole search window is recorded
  const now = eng.ctx.currentTime, sr = cal.sr;
  const pre = Math.round(CAL.pre * sr), len = pre + Math.round(CAL.maxLag * sr) + probe.length;
  let changed = false;
  while (cal.res.length < cal.ts.length && now > cal.ts[cal.res.length] + CAL.maxLag + 0.15) {
    const { x, got } = slice(eng.rec, Math.round(cal.ts[cal.res.length] * sr) - pre, len);
    cal.res.push(got >= len * 0.95 ? locate(x, probe, sr, pre / sr) : null);
    changed = true;
  }
  if (changed) calTicks();
  if (cal.res.length === cal.ts.length) calFinish();
}

function calTicks() {
  $('#calTicks').innerHTML = cal.ts.map((_, i) => {
    if (i >= cal.res.length) return `<i class="${i === cal.res.length ? 'now' : ''}"></i>`;
    const r = cal.res[i];
    return r && r.q >= CAL.qMin ? `<i class="good">${Math.round(r.lag * 1000)}</i>` : '<i class="bad">✕</i>';
  }).join('');
  const s = summarize(cal.res);
  $('#calVal').textContent = s.heard ? msTxt(s.lat) : '—';
  $('#calLbl').textContent = `Chirp ${Math.min(cal.res.length + 1, cal.ts.length)} of ${cal.ts.length}`;
}

function calFinish() {
  eng.stopRec(); mode = 'idle'; setRunning();
  const s = cal.sum = summarize(cal.res), N = cal.ts.length;
  if (s.ok) {
    $('#calLbl').textContent = 'round-trip delay';
    calView('done');
    const d = s.lat * 1000 - S.lat;
    calMsg(`${s.n} of ${N} chirps agreed to within ${(s.spread * 1000).toFixed(1)} ms. ` +
      (Math.abs(d) < 1 ? 'That matches your current setting.' : `Your current setting is ${S.lat} ms, so notes have been placed ${Math.abs(d).toFixed(0)} ms too ${d > 0 ? 'late' : 'early'}.`));
  } else {
    $('#calLbl').textContent = 'not measured';
    calView('fail');
    calMsg(!s.heard ? 'No chirps were heard. Hold the earcup right against the mic, turn the volume up, and check the input device on the Input tab.'
      : `Only ${s.n} of ${N} chirps agreed (they ranged over ${(s.range * 1000).toFixed(0)} ms). Keep the room quiet and hold the earcup still, then try again.`, true);
  }
  if (selftest) console.log('SELFTEST cal ' + JSON.stringify({ ok: s.ok, latMs: s.lat && +(s.lat * 1000).toFixed(2), n: s.n, heard: s.heard, spreadMs: s.spread && +(s.spread * 1000).toFixed(2), q: cal.res.map(r => r && +r.q.toFixed(0)) }));
}

function applyCal() {
  S.lat = Math.round(cal.sum.lat * 10000) / 10; save(); syncUI();
  dlg.close();
  msg(`Latency set to ${S.lat} ms by auto-sync. Each note is moved back by this much before it's scored.`);
}

dlg.addEventListener('close', () => { // Cancel, Escape or after applying: stop anything still playing and restore the normal input
  if (mode === 'cal') { eng.stopAll(); eng.stopRec(); mode = 'idle'; setRunning(); }
  cal = null;
  if (eng.ctx) eng.route({ mic: S.src === 'mic', speaker: S.speaker });
});
$('#calGo').addEventListener('click', () => calState === 'done' ? applyCal() : runCal());
$('#calAgain').addEventListener('click', runCal);
$('#calCancel').addEventListener('click', () => dlg.close());

function testLoopback(delay) { // self-test only: feed the output back into the analysis input through a known delay, filters and noise
  if (eng.testLoop) return;
  const c = eng.ctx, dl = c.createDelay(1), hp = c.createBiquadFilter(), lp = c.createBiquadFilter(), g = c.createGain();
  dl.delayTime.value = delay; hp.type = 'highpass'; hp.frequency.value = 500; lp.type = 'lowpass'; lp.frequency.value = 4000; g.gain.value = 0.05;
  eng.out.connect(dl); dl.connect(hp); hp.connect(lp); lp.connect(g); g.connect(eng.bus);
  const n = c.createBufferSource(), ng = c.createGain(); n.buffer = eng.noise; n.loop = true; ng.gain.value = 0.004;
  n.connect(ng); ng.connect(eng.bus); n.start();
  eng.testLoop = true;
}

/* ---------- playback ---------- */
async function startPlayback() {
  const tk = shown;
  if (!tk || !tk.rec || !tk.rec.length || mode !== 'idle') return;
  await eng.init();
  if (!tk.buf) tk.buf = eng.bufferFrom(tk.rec);
  if (!tk.buf) return;
  const g = tk.grid, first = g.beatsList[0].t, recStart = tk.buf.f0 / tk.sr - tk.lat;
  let T0 = scrollT - 0.7 * span(tk) + 0.2;
  if (T0 < first || T0 > tk.stopT - 1) T0 = first;
  T0 = Math.max(T0, recStart);
  const P = eng.ctx.currentTime + 0.15;
  pb = { tk, P, T0, cb: firstAfter(g.beatsList, T0 - 0.01), src: eng.playBuffer(tk.buf.buf, P, T0 + tk.lat - tk.buf.f0 / tk.sr) };
  pb.src.onended = () => { if (mode === 'play') stopPlayback(); };
  mode = 'play'; pump(); eng.startTimer(); setRunning();
}
function stopPlayback() {
  if (!pb) return;
  eng.stopTimer(); eng.stopAll();
  try { pb.src.stop(); } catch (e) { }
  pb = null; mode = 'idle'; setRunning(); dirty = true;
}

/* ---------- results ---------- */
function renderStats(r) {
  const tiles = [
    [r.exp ? String(r.score) : '—', 'Timing score', ''],
    [r.n ? fmt(r.mean) : '—', 'Average' + (r.n ? (Math.abs(r.mean) <= 4 ? ', on the beat' : r.mean > 0 ? ', late' : ', early') : ''), r.n ? cls(r.mean, S.tol) : ''],
    [r.n > 1 ? '±' + r.sd.toFixed(0) + ' ms' : '—', 'Spread', ''],
    [r.n ? r.w1 + '%' : '—', `Within ±${S.tol} ms`, ''],
    [String(r.streak), `Streak (best ${r.best})`, ''],
    [`${r.n} of ${r.exp}`, 'Notes heard', ''],
    [String(r.strays), 'Extra notes', ''],
  ];
  $('#stats').innerHTML = tiles.map(t => `<div class="stat"><b class="${t[2] ? 'c-' + t[2] : ''}">${t[0]}</b><span>${t[1]}</span></div>`).join('');
}

function showLast(off, recent) {
  const v = $('#lastVal'), l = $('#lastLbl');
  if (off === null || off === undefined) { v.textContent = '—'; v.className = ''; l.textContent = 'last note'; $('#dots').innerHTML = ''; return; }
  const c = cls(off, S.tol);
  v.textContent = fmt(off); v.className = 'c-' + c;
  l.textContent = c === 'ok' ? 'on the beat' : c;
  const pos = o => (Math.max(-50, Math.min(50, o)) + 50) + '%';
  $('#dots').innerHTML = recent.map((o, i) => {
    const last = i === recent.length - 1;
    return `<i class="dot${last ? ' big' : ''}" style="left:${pos(o)};background:var(--${cls(o, S.tol)});opacity:${last ? 1 : 0.25 + 0.6 * i / recent.length}"></i>`;
  }).join('');
  $('.meter .zone').style.cssText = `left:${50 - S.tol}%;width:${2 * S.tol}%`;
}

function checkLine(tk) {
  if (!tk.sim || tk.sample) return '';
  const ks = Object.keys(tk.truth); if (!ks.length) return '';
  const found = ks.filter(k => tk.byK[k]);
  const errs = found.map(k => Math.abs(tk.byK[k].off - tk.truth[k])).sort((a, b) => a - b);
  if (!errs.length) return `Detector check: none of the demo player's ${ks.length} notes were found.`;
  return `Detector check: found ${found.length} of the demo player's ${ks.length} notes; median error against its true timing ${errs[errs.length >> 1].toFixed(1)} ms, worst ${errs[errs.length - 1].toFixed(1)} ms.`;
}

function render(tk, keepScroll) {
  shown = tk;
  if (tk.grid.read) sheetPreview = false;
  const r = tk.res = analyze(tk, tk.stopT, S.tol);
  renderStats(r);
  const v = verdict(r, tk, S.tol);
  $('#verdict').textContent = v.title; $('#sub2').textContent = v.sub; $('#check').textContent = checkLine(tk);
  $('#breakdown').innerHTML = breakdownHTML(r, tk, S.tol);
  drawCharts();
  const g = tk.grid, when = tk.when ? new Date(tk.when).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  $('#laneNote').textContent = tk.sample ? 'Sample take from the demo player, with the click off every other 2 bars. Press Start to record your own.'
    : tk.fromHistory ? `Saved take from ${when}. Audio isn't kept for saved takes.`
      : `${g.barStart.length} bar${g.barStart.length === 1 ? '' : 's'} at ${tk.cfg.bpm}${g.barBpm[g.barBpm.length - 1] !== tk.cfg.bpm ? '–' + g.barBpm[g.barBpm.length - 1] : ''} bpm. Drag the timeline to scroll.`;
  const last = r.hits.slice(-8).map(h => h.off);
  if (last.length) showLast(last[last.length - 1], last); else showLast(null);
  zoomUI(); setRunning();
  if (!keepScroll) setScroll(tk.grid.m0 - 0.15 + 0.7 * span(tk)); // open with bar 1 at the left edge
  else setScroll(scrollT);
}

function drawCharts() {
  const r = shown && shown.res;
  drawHist($('#hist'), r, S.tol);
  drawDrift($('#drift'), shown, r, S.tol);
}

/* ---------- progress ---------- */
function clickDesc(c) {
  if (c.clickMode === 'countin') return 'count-in only';
  if (c.clickMode === 'gap') return `click ${c.gapOn} on / ${c.gapOff} off`;
  return '';
}
function renderProgress() {
  const L = H;
  if (!L.length) $('#progSub').textContent = 'Every finished take is saved here automatically, in this browser only.';
  else {
    const best = L.reduce((a, e) => e.s.score > a.s.score ? e : a, L[0]);
    const week = L.filter(e => Date.now() - e.when < 7 * 864e5).length;
    $('#progSub').textContent = `${L.length} take${L.length === 1 ? '' : 's'} saved. Best score ${best.s.score} at ${best.cfg.bpm} bpm. ${week} take${week === 1 ? '' : 's'} in the last 7 days.`;
  }
  drawProgress($('#prog'), L);
  $('#histTable tbody').innerHTML = L.length ? L.slice().reverse().map(e => {
    const c = e.cfg, d = new Date(e.when);
    const tempo = e.s.bpmEnd && e.s.bpmEnd !== c.bpm ? `${c.bpm}–${e.s.bpmEnd}` : String(c.bpm);
    const gridTxt = [c.custom ? 'my own rhythm' : c.read ? `reading, level ${c.level}` : SUBS[c.sub] || '', !c.read && c.swing > 50 ? `swing ${c.swing}%` : '', clickDesc(c), e.src === 'sim' ? 'demo player' : ''].filter(Boolean).join(', ');
    return `<tr data-id="${e.id}"><td class="nw">${esc(d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</td><td class="r nw">${tempo} bpm</td><td>${esc(gridTxt)}</td><td class="r nw">${e.s.n} / ${e.s.exp}</td><td class="r nw c-${cls(e.s.mean, S.tol)}">${fmt(e.s.mean)}</td><td class="r nw">±${Math.round(e.s.sd)} ms</td><td class="r"><b>${e.s.score}</b></td><td class="r nw"><button class="mini" data-act="open">Open</button><button class="mini" data-act="del" aria-label="Delete this take">Delete</button></td></tr>`;
  }).join('') : '<tr><td colspan="8" class="empty">No saved takes yet.</td></tr>';
  $('#clearHist').disabled = mode !== 'idle' || !L.length;
}

/* ---------- lane scrolling ---------- */
function scrollRange(tk) {
  const sp = span(tk), g = tk.grid, start = g.beatsList[0].t, end = g.end === Infinity ? (tk.stopT || start) : g.end;
  const lo = start - 0.2 + 0.7 * sp;
  return [lo, Math.max(lo, end + 0.2 - 0.3 * sp)];
}
function setScroll(t) {
  if (!shown) return;
  const [lo, hi] = scrollRange(shown);
  scrollT = Math.max(lo, Math.min(hi, t));
  $('#scrub').value = hi > lo ? Math.round((scrollT - lo) / (hi - lo) * 1000) : 0;
  dirty = true;
}
// Zoom the timeline by a factor (<1 zooms in). ax: a point on the lane (CSS px) to keep still, e.g. under the mouse.
const barSecs = () => shown ? shown.grid.beats * 60 / shown.grid.bpm : S.beats * 60 / S.bpm;
const zMin = () => SPAN_MIN / barSecs();
function zoom(f, ax) {
  let z = Math.max(zMin(), Math.min(ZMAX, S.zoom * f));
  if (z >= 0.999 && Math.abs(z - Math.round(z)) < 0.01) z = Math.round(z); // land on whole bars when stepping by 2
  if (Math.abs(z - S.zoom) < 1e-9 * z) return;
  const W = cv.clientWidth, still = shown && mode === 'idle' && ax !== undefined && W;
  const ta = still ? scrollT + (ax - 0.7 * W) * span(shown) / W : 0; // time under the anchor point
  S.zoom = z; save(); zoomUI();
  if (shown && mode === 'idle') setScroll(still ? ta - (ax - 0.7 * W) * span(shown) / W : scrollT);
  dirty = true;
}
function zoomUI() {
  if (S.zoom < zMin()) S.zoom = zMin(); // e.g. after a take at a faster tempo
  const z = S.zoom, beats = shown ? shown.grid.beats : S.beats, n = v => String(+v.toFixed(1)), secs = z * barSecs();
  $('#zoomIn').disabled = z <= zMin() * 1.0001; $('#zoomOut').disabled = z >= ZMAX - 1e-9;
  $('#zoomLbl').textContent = z >= 1 ? `${n(z)} bar${n(z) === '1' ? '' : 's'}`
    : z * beats >= 1 ? `${n(z * beats)} beat${n(z * beats) === '1' ? '' : 's'}`
      : secs >= 0.1 ? `${Math.round(secs * 1000)} ms` : `${n(secs * 1000)} ms`;
}

/* ---------- UI state ---------- */
function setRunning() {
  const busy = mode !== 'idle';
  const go = $('#go');
  go.textContent = mode === 'take' ? 'Stop' : 'Start'; go.classList.toggle('on', mode === 'take'); go.disabled = mode === 'cal';
  $$('.setup select,.setup input,.setup .lat button,.tempo button,.tempo input').forEach(e => { e.disabled = busy && !e.classList.contains('live-ok'); });
  $('#scrubrow').classList.toggle('hide', mode === 'take');
  const hasRec = !!(shown && shown.rec && shown.rec.length);
  $('#play').textContent = mode === 'play' ? 'Stop listening' : 'Listen back';
  $('#play').disabled = !hasRec || mode === 'take' || mode === 'cal';
  $('#wav').disabled = !hasRec || busy;
  $('#csv').disabled = !(shown && shown.res && shown.res.n) || busy;
  $('#clearHist').disabled = busy || !H.length;
  $$('#histTable button').forEach(b => b.disabled = busy);
  if (mode === 'idle' && shown) setStatus(shown.sample ? 'Sample take' : shown.fromHistory ? 'Saved take' : 'Last take');
  if (mode === 'cal') setStatus('Auto-sync');
  $('#calTop').disabled = mode === 'take';
  if (mode === 'play') setStatus('Listening back');
  updateRows();
}

function updateRows() {
  $('#row-level').hidden = S.read !== 1; $('#row-sub').hidden = !!S.read;
  $('#row-swing').hidden = !!S.read || S.sub % 2 !== 0;
  $('#newMusic').disabled = mode !== 'idle'; $('#newMusic').hidden = custom();
  $('#barsOnce').hidden = !custom();
  $('#composer').hidden = !custom() || mode === 'take';
  const wo = $('#writeOwn'); wo.classList.toggle('on', custom()); wo.setAttribute('aria-pressed', String(custom())); wo.disabled = mode !== 'idle';
  wo.textContent = custom() ? '✎ Writing my notes' : '✎ Write notes';
  $$('#composer button').forEach(b => b.disabled = mode !== 'idle' || (b.dataset.act === 'del' && S.pattern.length < 2));
  const hear = $('#hear');
  hear.textContent = mode === 'listen' ? '■ Stop' : '▶ Hear it'; hear.classList.toggle('on', mode === 'listen');
  hear.disabled = mode === 'take' || mode === 'cal';
  $('#row-rampEvery').hidden = !S.rampStep; $('#row-rampMax').hidden = !S.rampStep;
  $('#row-style').hidden = S.src !== 'sim';
  $$('.row.mic').forEach(r => r.classList.toggle('off', S.src === 'sim'));
  $('#sound').disabled = mode !== 'idle' || (S.speaker && S.src === 'mic');
  $('#soundHint').hidden = !(S.speaker && S.src === 'mic');
  $('#swingOut').textContent = S.swing <= 50 ? 'straight' : `${S.swing}%`;
}

function syncUI() {
  $('#bpm').value = S.bpm; $('#bpmOut').textContent = S.bpm;
  for (const k of Object.keys(FIELDS)) { const el = $('#' + k); if (el) el.value = String(S[k]); }
  for (const k of CHECKS) $('#' + k).checked = !!S[k];
  $('#latOut').textContent = S.lat + ' ms';
  $('#syncOut').textContent = (S.sync > 0 ? '+' : '') + S.sync + ' ms';
  zoomUI(); renderComposer();
  showTab(); updateRows();
}
function showTab() {
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  $$('.tabp').forEach(p => p.hidden = p.dataset.p !== S.tab);
}

/* ---------- events ---------- */
const FIELDS = { read: 1, level: 1, beats: 1, sub: 1, swing: 1, bars: 1, rampStep: 1, rampEvery: 1, rampMax: 1, tol: 1, clickMode: 0, ciBars: 1, sound: 0, vol: 1, src: 0, style: 0, channel: 0, sens: 1 };
const CHECKS = ['accent', 'subClick', 'guide', 'speaker'];

function onSetting(k) {
  if (k === 'read' && !custom() && S.bars < 0) { S.bars = 0; save(); $('#bars').value = '0'; }
  if (k === 'beats') { S.pattern = fitPattern(S.pattern, S.beats); save(); renderComposer(); }
  updateRows();
  if (['read', 'level', 'beats', 'bars'].includes(k)) { preview = null; sheetPreview = true; dirty = true; }
  if (k === 'read' && S.read === 1) msg('Rhythm reading: endless, randomly written rhythms. Play each note as the red cursor reaches it, on any string or a muted strum. Only the written notes count; playing in a rest counts as an extra note.');
  if (k === 'read' && custom()) msg('My own rhythm: click the boxes under the sheet music to write the notes (each box is a sixteenth), check it with Hear it, then press Start and play it. It repeats until the length you set.');
  if (k === 'tol' && shown && mode === 'idle') { render(shown, true); renderProgress(); }
  if ((k === 'src' || k === 'speaker') && eng.ctx && mode === 'idle') eng.route({ mic: S.src === 'mic', speaker: S.speaker });
  if (k === 'channel') eng.setChannel(S.channel);
  if (k === 'sens' && activeDet) activeDet.sens = S.sens;
  if (k === 'guide' && S.guide) msg('Guide notes on: during reading takes you\'ll hear the written rhythm plucked softly with the click. Use headphones, or the mic will hear the guide and score it as your playing.');
  if (k === 'speaker' && S.speaker) msg('Speaker mode: the click becomes a 3 kHz beep and is filtered out of the mic signal, so it isn\'t scored as a note. Headphones are still more accurate.');
}

for (const [k, num] of Object.entries(FIELDS)) {
  const el = $('#' + k); if (!el) continue;
  el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
    let v = num ? +el.value : el.value;
    if (k === 'rampMax') { v = Math.max(40, Math.min(300, Math.round(v) || 160)); el.value = v; }
    S[k] = v; save(); onSetting(k);
  });
}
for (const k of CHECKS) $('#' + k).addEventListener('change', e => { S[k] = e.target.checked; save(); onSetting(k); });
$('#device').addEventListener('change', async e => {
  S.device = e.target.value; save();
  if (eng.micSrc && mode === 'idle') { if (await openMic()) eng.route({ mic: S.src === 'mic', speaker: S.speaker }); }
});

const setBpm = v => { if (mode !== 'idle' && mode !== 'play') return; S.bpm = Math.max(30, Math.min(260, Math.round(v))); save(); $('#bpm').value = S.bpm; $('#bpmOut').textContent = S.bpm; };
$('#go').addEventListener('click', () => mode === 'take' ? finish() : start());
$('#bpm').addEventListener('input', e => setBpm(+e.target.value));
$('#bpmDn').addEventListener('click', () => setBpm(S.bpm - 1));
$('#bpmUp').addEventListener('click', () => setBpm(S.bpm + 1));
let taps = [];
function tap() {
  const t = performance.now();
  if (taps.length && t - taps[taps.length - 1] > 2000) taps = [];
  taps.push(t); taps = taps.slice(-6);
  if (taps.length > 1) setBpm(60000 * (taps.length - 1) / (taps[taps.length - 1] - taps[0]));
}
$('#tap').addEventListener('click', tap);
const nudgeLat = d => { S.lat = Math.max(0, Math.min(700, Math.round((S.lat + d) * 10) / 10)); save(); syncUI(); };
$('#latDn').addEventListener('click', () => nudgeLat(-1));
$('#latUp').addEventListener('click', () => nudgeLat(1));
$('#syncDn').addEventListener('click', () => { S.sync = Math.max(-400, S.sync - 10); save(); syncUI(); });
$('#syncUp').addEventListener('click', () => { S.sync = Math.min(400, S.sync + 10); save(); syncUI(); });
$('#cal').addEventListener('click', openCal);
$('#calTop').addEventListener('click', openCal);
$$('.tabs button').forEach(b => b.addEventListener('click', () => { S.tab = b.dataset.tab; save(); showTab(); }));
$('#scrub').addEventListener('input', e => { if (!shown) return; const [lo, hi] = scrollRange(shown); scrollT = lo + (hi - lo) * e.target.value / 1000; dirty = true; });
$('#zoomIn').addEventListener('click', () => zoom(1 / 1.5));
$('#zoomOut').addEventListener('click', () => zoom(1.5));
$('#play').addEventListener('click', () => mode === 'play' ? stopPlayback() : startPlayback());
$('#wav').addEventListener('click', () => {
  const tk = shown; if (!tk || !tk.rec) return;
  if (!tk.buf) tk.buf = eng.bufferFrom(tk.rec);
  if (tk.buf) download(wavBlob(tk.buf.buf), `take-${tk.cfg.bpm}bpm-${stamp()}.wav`);
});
$('#csv').addEventListener('click', () => { if (shown) download(new Blob([csvText(shown)], { type: 'text/csv' }), `take-${shown.cfg.bpm}bpm-${stamp()}.csv`); });
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };

$('#histTable').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || mode !== 'idle') return;
  const id = +b.closest('tr').dataset.id;
  if (b.dataset.act === 'del') {
    H = hist.remove(H, id); sessionTakes.delete(id); renderProgress();
    msg('Take deleted.');
  } else {
    const e2 = H.find(x => x.id === id); if (!e2) return;
    const tk = sessionTakes.get(id) || hist.restore(e2);
    render(tk); $('#laneBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});
let clearArmed = 0;
$('#clearHist').addEventListener('click', () => {
  if (Date.now() - clearArmed > 4000) { clearArmed = Date.now(); $('#clearHist').textContent = 'Click again to delete all'; setTimeout(() => $('#clearHist').textContent = 'Clear history', 4000); return; }
  H = hist.clear(); sessionTakes.clear(); clearArmed = 0; $('#clearHist').textContent = 'Clear history'; renderProgress();
});
$('#helpBtn').addEventListener('click', () => { const h = $('#help'); h.hidden = !h.hidden; $('#helpBtn').setAttribute('aria-expanded', String(!h.hidden)); });

// drag to scroll the timeline after a take
const cv = $('#lane');
// The timeline handles every touch itself (CSS touch-action: none), so the phone's browser can't take a gesture over:
// two fingers pinch to zoom and pan; one finger sideways scrolls the take; one finger up or down still scrolls the page.
// Zoom sensitivity: one mouse-wheel notch (deltaY 100) zooms 1.25x; a pinch zooms by the finger spread to the power 0.6.
const WHEEL_ZOOM = Math.log(1.25) / 100, PINCH_ZOOM = 0.6;
let drag = null, pinch = null;
const touches = new Map();
const laneX = e => e.clientX - cv.getBoundingClientRect().left;
const pinchState = () => { const [a, b] = [...touches.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2 - cv.getBoundingClientRect().left }; };
cv.addEventListener('pointerdown', e => {
  if (!shown) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { cv.setPointerCapture(e.pointerId); } catch (err) { }
  if (touches.size >= 2) { drag = null; cv.classList.remove('drag'); if (touches.size === 2) pinch = pinchState(); return; }
  const touch = e.pointerType !== 'mouse';
  if (!touch && mode !== 'idle') return;
  drag = { x: e.clientX, y: e.clientY, t: scrollT, sy: window.scrollY, touch, axis: touch ? null : 'x' };
  if (!touch) cv.classList.add('drag');
});
cv.addEventListener('pointermove', e => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2 && pinch) {
    const p = pinchState();
    if (p.d > 10 && pinch.d > 10) zoom(Math.pow(pinch.d / p.d, PINCH_ZOOM), p.x);
    if (mode === 'idle') setScroll(scrollT - (p.x - pinch.x) * span(shown) / cv.clientWidth); // move with the fingers
    pinch = p; return;
  }
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.axis) { if (Math.hypot(dx, dy) < 8) return; drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'; }
  if (drag.axis === 'y') { window.scrollTo(window.scrollX, drag.sy - dy); return; }
  if (mode === 'idle') setScroll(drag.t - dx * span(shown) / cv.clientWidth);
});
const endDrag = e => {
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = null;
  drag = null; cv.classList.remove('drag'); // lifting one finger of a pinch doesn't turn into a drag
};
cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
cv.addEventListener('gesturestart', e => e.preventDefault()); // iOS Safari: no page zoom over the timeline
// Shift + wheel or Ctrl + wheel (a trackpad pinch arrives as Ctrl + wheel) zooms around the pointer; a sideways wheel scrolls.
function onLaneWheel(e) {
  if (!shown) return;
  if (e.shiftKey || e.ctrlKey || e.metaKey) {
    e.preventDefault(); // instead of scrolling sideways or zooming the whole page
    // With Shift held, Windows and macOS turn the wheel sideways: the turn then arrives as deltaX.
    const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    const dy = Math.max(-100, Math.min(100, e.deltaMode === 1 ? raw * 33 : e.deltaMode === 2 ? raw * 400 : raw));
    const x = laneX(e);
    zoom(Math.exp(dy * WHEEL_ZOOM), x >= 0 && x <= cv.clientWidth ? x : undefined);
  } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && mode === 'idle') {
    e.preventDefault();
    setScroll(scrollT + e.deltaX / (cv.clientWidth / span(shown)));
  }
}
cv.addEventListener('wheel', onLaneWheel, { passive: false });
$('#scrubrow').addEventListener('wheel', onLaneWheel, { passive: false });
cv.addEventListener('dblclick', e => { if (shown) zoom(e.shiftKey ? 2 : 0.5, laneX(e)); });

document.addEventListener('keydown', e => {
  const tag = document.activeElement ? document.activeElement.tagName : '';
  if (dlg.open || /INPUT|SELECT|TEXTAREA/.test(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (tag === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
  const step = e.shiftKey ? 5 : 1;
  switch (e.key) {
    case ' ': e.preventDefault(); mode === 'take' ? finish() : start(); break;
    case 'ArrowUp': e.preventDefault(); setBpm(S.bpm + step); break;
    case 'ArrowDown': e.preventDefault(); setBpm(S.bpm - step); break;
    case 'ArrowLeft': if (shown && mode === 'idle') setScroll(scrollT - span(shown) * 0.25); break;
    case 'ArrowRight': if (shown && mode === 'idle') setScroll(scrollT + span(shown) * 0.25); break;
    case 't': case 'T': tap(); break;
    case 'n': case 'N': newMusic(); break;
    case 'h': case 'H': if (S.read || (shown && shown.grid.read)) startListen(); break;
    case 'p': case 'P': mode === 'play' ? stopPlayback() : startPlayback(); break;
    case '+': case '=': zoom(1 / 1.5); break;
    case '-': case '_': zoom(1.5); break;
  }
});

/* ---------- rhythm-reading sheet ---------- */
const sheetCv = $('#sheet');
let sheetOn = null;
function newMusic() {
  if (mode !== 'idle') return;
  nextSeed = newSeed(); preview = null; sheetPreview = true; dirty = true;
  if (!S.read) { S.read = 1; save(); syncUI(); onSetting('read'); }
}
$('#newMusic').addEventListener('click', newMusic);

// "Hear it": play the music on the sheet (the preview, or a finished take's music) so you know how it should sound.
// from = {bar, slot}: start at that bar and sixteenth (snapped to the note or rest there), after a bar of count-in.
async function startListen(from) {
  const rev0 = mode === 'listen' && lis ? lis.rev : null;
  if (mode === 'listen') { stopListen(); if (!from) return; }
  if (mode === 'play') stopPlayback();
  if (mode !== 'idle') return;
  try { await eng.init(); } catch (e) { msg('Could not start audio: ' + e.message, true); return; }
  const rev = rev0 !== null ? rev0 : !!(shown && shown.grid.read && !sheetPreview);
  if (!rev && custom() && !hasNotes(S.pattern)) { msg('Your rhythm has no notes yet. Click the boxes under the sheet music to write some.', true); return; }
  const c = rev ? shown.cfg : { read: true, level: S.level, seed: nextSeed, ...(custom() ? { custom: patternEvents(S.pattern) } : {}), bpm: S.bpm, beats: S.beats, sub: 4, swing: 50, ramp: { step: S.rampStep, every: S.rampEvery, max: S.rampMax } };
  const bars = rev ? shown.grid.barStart.length : effBars() || 2 * perLine(sheetCv.clientWidth, S.beats);
  const g = makeGrid({ ...c, bars, clickMode: 'all', ciBars: 1, t0: 0 });
  extendGrid(g, Infinity);
  // Where to start, and a bar of clicks before it; then move the whole grid so the count-in begins right away.
  let tS = g.m0, bar = 0;
  if (from) {
    bar = Math.max(0, Math.min(g.barStart.length - 1, from.bar));
    const step = 60 / g.barBpm[bar] / 4, ev = g.score[bar].find(e => from.slot >= e.s && from.slot < e.s + e.d);
    tS = g.barStart[bar] + (ev ? ev.s : from.slot) * step;
  }
  const ci = tS - g.beats * 60 / g.barBpm[bar], now = eng.ctx.currentTime + 0.25;
  shiftGrid(g, now - ci); tS += now - ci;
  lis = { g, rev, tS, bar, cb: firstAfter(g.beatsList, now - 1e-6), ck: firstAfter(g.G, tS - 1e-6) };
  mode = 'listen';
  if (selftest) console.log('SELFTEST hearfrom ' + JSON.stringify({ bar, slot: from ? from.slot : 0, countInBeats: g.beatsList.filter(b => b.t >= now - 1e-6 && b.t < tS - 1e-6).length, firstNoteAfterTs: g.G[lis.ck] ? +(g.G[lis.ck].t - tS).toFixed(4) : null, firstNoteBar: g.G[lis.ck] ? g.G[lis.ck].bar : null, notesLeft: g.G.length - lis.ck }));
  pump(); eng.startTimer(); setRunning();
  msg(`Playing the written rhythm${rev ? ' of this take' : ''} at ${c.bpm} bpm${from ? ` from bar ${bar + 1}` : ''} after a bar of count-in. Click anywhere in the music to jump there; press Hear it to stop.`);
}
function stopListen() {
  if (!lis) return;
  if (selftest) console.log('SELFTEST hear ' + JSON.stringify({ bars: lis.g.barStart.length, notesPlayed: lis.ck, notesWritten: lis.g.G.length, clicks: lis.cb, beats: lis.g.beatsList.length, status: $('#status').textContent }));
  eng.stopTimer(); eng.stopAll();
  lis = null; mode = 'idle'; setRunning(); dirty = true;
}
$('#hear').addEventListener('click', () => startListen());
// Click the music to hear it from there (or, while it plays, to jump there).
sheetCv.addEventListener('click', e => {
  if (mode !== 'idle' && mode !== 'listen') return;
  const r = sheetCv.getBoundingClientRect(), hit = sheetHit(sheetCv, e.clientX - r.left, e.clientY - r.top);
  if (hit) startListen({ bar: hit.bar, slot: hit.slot });
});
sheetCv.addEventListener('pointermove', () => sheetCv.classList.toggle('seek', mode === 'idle' || mode === 'listen'));
function previewGrid() { // the first bars of the next take's music, shown before Start
  if (!preview) {
    const bars = effBars();
    preview = makeGrid({ bpm: S.bpm, beats: S.beats, sub: 4, read: true, level: S.level, seed: nextSeed, ...(custom() ? { custom: patternEvents(S.pattern) } : {}), bars, ciBars: 1, t0: 0 });
    extendGrid(preview, bars ? Infinity : preview.m0 + 8.5 * S.beats * 60 / S.bpm);
  }
  return preview;
}

/* ---------- "My own rhythm": the step editor under the sheet ---------- */
const ORD = ['1st', '2nd', '3rd', '4th'];
function renderComposer() {
  const box = $('#compBars'); if (!box) return;
  const beats = S.beats, busy = mode !== 'idle';
  box.innerHTML = S.pattern.map((str, b) => {
    const kinds = cellKinds(str);
    let cells = '';
    for (let bt = 0; bt < beats; bt++) {
      cells += '<span class="cbeat">';
      for (let s = 0; s < 4; s++) {
        const i = bt * 4 + s, k = kinds[i];
        const what = k === 'note' ? 'note starts' : k === 'hold' ? 'note held' : k === 'rest' ? 'silence starts' : 'silent';
        cells += `<button class="cell ${k}" data-b="${b}" data-i="${i}" aria-label="Bar ${b + 1}, beat ${bt + 1}, ${ORD[s]} sixteenth: ${what}"${busy ? ' disabled' : ''}>${s === 0 ? bt + 1 : ''}</button>`;
      }
      cells += '</span>';
    }
    return `<div class="cbar"><span class="cnum">${b + 1}</span><div class="ccells">${cells}</div>` +
      `<span class="cacts"><button class="mini" data-act="dup" data-b="${b}" aria-label="Copy bar ${b + 1}"${busy ? ' disabled' : ''}>Copy</button>` +
      `<button class="mini" data-act="del" data-b="${b}" aria-label="Remove bar ${b + 1}"${busy || S.pattern.length < 2 ? ' disabled' : ''}>✕</button></span></div>`;
  }).join('');
}
function setPattern(p) {
  S.pattern = fitPattern(p, S.beats); save();
  preview = null; sheetPreview = true; dirty = true;
  renderComposer();
}
$('#compBars').addEventListener('click', e => {
  const btn = e.target.closest('button'); if (!btn || mode !== 'idle') return;
  const b = +btn.dataset.b, p = S.pattern.slice();
  if (btn.classList.contains('cell')) {
    const i = +btn.dataset.i;
    p[b] = cycle(p[b], i);
    setPattern(p);
    const again = $(`#compBars .cell[data-b="${b}"][data-i="${i}"]`); if (again) again.focus();
  } else if (btn.dataset.act === 'dup') { p.splice(b + 1, 0, p[b]); setPattern(p); }
  else if (btn.dataset.act === 'del' && p.length > 1) { p.splice(b, 1); setPattern(p); }
});
// "✎ Write notes": switch to My own rhythm and bring the editor into view (click again to go back to the grid).
$('#writeOwn').addEventListener('click', () => {
  if (mode !== 'idle') return;
  const on = !custom();
  S.read = on ? 2 : 0; save(); syncUI(); onSetting('read');
  if (on) requestAnimationFrame(() => { $('#composer').scrollIntoView({ behavior: 'smooth', block: 'center' }); const c = $('#compBars .cell'); if (c) c.focus({ preventScroll: true }); });
});
$('#addBar').addEventListener('click', () => { if (mode === 'idle' && S.pattern.length < 32) setPattern([...S.pattern, blankBar(S.beats)]); });
let clearPatArmed = 0;
$('#clearPat').addEventListener('click', () => {
  if (mode !== 'idle') return;
  if (Date.now() - clearPatArmed > 4000) { clearPatArmed = Date.now(); $('#clearPat').textContent = 'Click again to clear'; setTimeout(() => $('#clearPat').textContent = 'Clear', 4000); return; }
  clearPatArmed = 0; $('#clearPat').textContent = 'Clear'; setPattern([blankBar(S.beats)]);
});
function sheetFrame(vt) { // draws the sheet for whatever is happening; hides it when there's no music to read
  let g = null, tk = null, cursor = true, info = '';
  if (mode === 'take' && take) { tk = take; g = take.grid; info = `Level ${g.level} · play the line with the red cursor; the other line is coming next`; }
  else if (mode === 'play' && pb) { tk = pb.tk; g = tk.grid; info = 'Listening back'; }
  else if (mode === 'listen' && lis) { g = lis.g; info = 'This is how the written rhythm sounds · click anywhere to jump there'; }
  else if (shown && shown.grid.read && !sheetPreview) { tk = shown; g = tk.grid; info = 'Your take: blue early, green on time, orange late, grey missed · click the music to hear it from there'; }
  else if (custom()) {
    g = previewGrid(); cursor = false; vt = -1;
    const n = S.pattern.length, b = effBars();
    info = `My own rhythm · ${n} bar${n === 1 ? '' : 's'}, ${b === n ? 'played once' : b ? `repeated over ${b} bars` : 'repeating until you press Stop'} · click the music to hear it from there`;
  }
  else if (S.read) { g = previewGrid(); cursor = false; vt = -1; info = `Level ${S.level} · ${LEVELS[S.level]} · the music after the count-in. It never ends: new bars keep coming. Click it to hear it from there.`; }
  const on = !!(g && g.read);
  if (on !== sheetOn) { sheetOn = on; $('#sheetWrap').hidden = !on; dirty = true; }
  if (!on) return;
  const el = $('#sheetInfo'); if (el.textContent !== info) el.textContent = info;
  drawSheet(sheetCv, pal, g, vt, { hits: tk && tk.byK, until: !tk ? -Infinity : tk.live ? vt - 0.15 : tk.stopT, tol: S.tol, cursor });
}

/* ---------- drawing ---------- */
const pal = {};
function readPal() { $$('#pal span').forEach(s => pal[s.dataset.k] = getComputedStyle(s).color); dirty = true; }
let frame = 0;
function loop() {
  requestAnimationFrame(loop);
  frame++;
  const lv = 20 * Math.log10(eng.level + 1e-6);
  const lw = Math.max(0, Math.min(100, (lv + 60) / 60 * 100)) + '%';
  $('#lvl').style.width = lw;
  if (dlg.open) $('#calLvl').style.width = lw;
  eng.level *= 0.9;
  if (mode === 'cal' && cal) calStep();
  if (mode === 'take' && take) {
    const tk = take, g = tk.grid, vt = liveT();
    if (g.end !== Infinity && vt > g.end + 0.4) { finish(); return; }
    const bi = firstAfter(g.beatsList, vt + 1e-6) - 1, b = g.beatsList[bi];
    if (vt < g.m0) { $('#count').textContent = b ? String(b.beat + 1) : ''; setStatus('Count-in'); }
    else {
      $('#count').textContent = '';
      if (b) setStatus(`Bar ${b.bar + 1}${tk.cfg.bars ? ' of ' + tk.cfg.bars : ''}${g.ramp.step ? ` · ${g.barBpm[b.bar]} bpm` : ''}${b.audible ? '' : ' · no click'}`);
    }
    if (frame % 15 === 0) renderStats(analyze(tk, vt - 0.15, S.tol));
    drawLane(cv, pal, tk, vt, { span: span(tk), tol: S.tol, moving: true });
    sheetFrame(vt);
  } else if (mode === 'play' && pb) {
    const vt = pb.T0 + (eng.ctx.currentTime - eng.outLat() - pb.P);
    setScroll(vt);
    drawLane(cv, pal, pb.tk, scrollT, { span: span(pb.tk), tol: S.tol, moving: true, samples: samplesOf(pb.tk) });
    sheetFrame(scrollT);
    dirty = false;
  } else if (mode === 'listen' && lis) {
    const g = lis.g, vt = liveT();
    if (vt > g.end + 0.3) { stopListen(); return; }
    const b = barAt(g, vt);
    setStatus(b < 0 || vt < lis.tS - 0.01 ? 'Count-in' : `Hearing bar ${b + 1} of ${g.barStart.length}`);
    sheetFrame(vt);
  } else if (dirty) {
    dirty = false; $('#count').textContent = '';
    drawLane(cv, pal, shown, scrollT, { span: shown ? span(shown) : 4, tol: S.tol, moving: false, samples: samplesOf(shown) });
    sheetFrame(scrollT);
  }
}

/* ---------- self-test (open with #selftest; headless Chrome needs --autoplay-policy=no-user-gesture-required) ---------- */
function report(tk) {
  const ks = Object.keys(tk.truth), found = ks.filter(k => tk.byK[k]);
  const errs = found.map(k => Math.abs(tk.byK[k].off - tk.truth[k])).sort((a, b) => a - b);
  console.log('SELFTEST ' + JSON.stringify({
    truth: ks.length, found: found.length, strays: tk.strays,
    medianErrMs: errs.length ? +errs[errs.length >> 1].toFixed(2) : null, maxErrMs: errs.length ? +errs[errs.length - 1].toFixed(2) : null,
    score: tk.res.score, verdict: $('#verdict').textContent,
  }));
  console.log('SELFTEST missing ' + JSON.stringify(ks.filter(k => !tk.byK[k] && tk.grid.G[k]).map(k => [+k, +tk.truth[k].toFixed(1)])));
  console.log('SELFTEST sub ' + $('#sub2').textContent);
  console.log('SELFTEST grid bars=' + tk.grid.barStart.length + ' bpms=' + JSON.stringify([...new Set(tk.grid.barBpm)]) + ' aud=' + tk.grid.barAud.map(a => a ? 1 : 0).join('') + ' status=' + $('#status').textContent + ' note=' + $('#laneNote').textContent);
  console.log('SELFTEST breakdown ' + $('#breakdown').textContent.replace(/\s+/g, ' ').slice(0, 300));
  if (testArgs.zoomtest) setTimeout(zoomTest, 100);
  console.log('SELFTEST outLat ' + eng.outLat().toFixed(4) + ' sr ' + eng.sr + ' gaps ' + JSON.stringify((tk.det.gapAt || []).map(t => +((t - tk.grid.m0) / tk.grid.G[0].step).toFixed(2))) + ' (in grid steps from bar 1)');
}

/* ---------- boot ---------- */
const laneRO = new ResizeObserver(() => dirty = true); laneRO.observe(cv); laneRO.observe(sheetCv);
const chartRO = new ResizeObserver(() => { drawCharts(); drawProgress($('#prog'), H); });
chartRO.observe($('#hist')); chartRO.observe($('#drift')); chartRO.observe($('#prog'));
const themeMO = new MutationObserver(readPal); themeMO.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readPal);
if (document.fonts) document.fonts.ready.then(() => dirty = true);

syncUI(); readPal();
render(makeSample());
renderProgress();
msg(window.isSecureContext ? (S.lat ? 'Wear wired headphones so the mic hears your guitar, not the click. Run Auto-sync again whenever you change headphones or input.'
  : 'First, run Auto-sync (top right): hold your headphones to the mic for 10 seconds so the app can measure your system\'s delay.')
  : 'Open this page from http://localhost (run start.bat) so the browser allows the microphone. The demo player works anywhere.', !window.isSecureContext);
if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) refreshDevices();
requestAnimationFrame(loop);
// Offline support for the website; the phone app already has every file inside it.
const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !selftest && !isNative) navigator.serviceWorker.register('sw.js').catch(() => { });

// Keep the screen on while recording, listening back or hearing the music (phones dim mid-take otherwise).
let wake = null;
setInterval(() => {
  const want = mode === 'take' || mode === 'play' || mode === 'listen';
  if (!navigator.wakeLock || document.hidden) return;
  if (want && !wake) { wake = 'pending'; navigator.wakeLock.request('screen').then(l => { wake = l; l.addEventListener('release', () => { if (wake === l) wake = null; }); }).catch(() => { wake = null; }); }
  else if (!want && wake && wake !== 'pending') { wake.release().catch(() => { }); wake = null; }
}, 1000);
if (selftest && testArgs.loop) setTimeout(async () => { // #selftest&loop=0.137 : auto-sync through a simulated 137 ms round trip
  console.log('SELFTEST auto-sync, true delay ' + testArgs.loop);
  await openCal(); runCal();
}, 300);
else if (selftest && testArgs.fake) { // #selftest&fake=1&read=1 : show a finished reading take made up by the demo player, no audio
  const cfg = { read: true, level: S.level, seed: nextSeed, ...(custom() ? { custom: patternEvents(S.pattern) } : {}), bpm: S.bpm, beats: S.beats, sub: 4, swing: 50, bars: effBars() || 8, ramp: { step: 0, every: 4, max: S.bpm }, clickMode: 'all', ciBars: 1 };
  const grid = makeGrid({ ...cfg, t0: 0.5 }); extendGrid(grid, Infinity);
  const tk = { cfg, grid, byK: {}, strays: 0, recent: [], live: false, lat: 0, sr: 48000, src: 'sim', style: 'rusher', truth: {} };
  grid.G.forEach((p, k) => { const off = human(p, k, grid.G.length, 'rusher', Math.random); if (off !== null) tk.byK[k] = { k, t: p.t + off / 1000, off }; });
  tk.stopT = grid.end; render(tk);
  console.log('SELFTEST fake ' + JSON.stringify({ bars: grid.barStart.length, notes: grid.G.length, score: grid.score.slice(0, 2).map(ev => ev.map(e => (e.rest ? 'r' : 'n') + e.d).join(' ')) }));
  if (testArgs.zoomtest) zoomTest();
}
else if (selftest && testArgs.hear) setTimeout(() => { // #selftest&read=1&hear=1 (&from=3.6 : from bar 4, 7th sixteenth)
  console.log('SELFTEST hear starting');
  const [fb, fs] = String(testArgs.from || '').split('.');
  startListen(testArgs.from ? { bar: +fb, slot: +(fs || 0) } : undefined);
}, 300);
else if (selftest && testArgs.write) setTimeout(() => { $('#writeOwn').click(); console.log('SELFTEST write ' + JSON.stringify({ read: S.read, composer: !$('#composer').hidden, bars: S.pattern.length, button: $('#writeOwn').textContent })); }, 300); // #selftest&nostart=1&write=1
else if (selftest && !testArgs.nostart) setTimeout(() => {
  console.log('SELFTEST starting ' + JSON.stringify(testArgs)); start();
  if (testArgs.stop) setTimeout(() => { console.log('SELFTEST pressing stop'); finish(); }, +testArgs.stop * 1000);
}, 300);

// #selftest&zoomtest=1 : Ctrl + wheel over the timeline, all the way in and back out. The moment under the
// pointer must not move, and the page must not zoom. After a real take it also logs pictures of the deep zoom.
function zoomTest() {
  const W = cv.clientWidth, r = cv.getBoundingClientRect(), cx0 = Math.round(r.left + W * 0.3), ax = cx0 - r.left; // events carry whole pixels
  const at = () => scrollT + (ax - 0.7 * W) * span(shown) / W;
  setScroll(scrollT + 1); const before = at(), res = [];
  const wheel = dy => { const ev = new WheelEvent('wheel', { deltaY: dy, ctrlKey: true, clientX: cx0, clientY: r.top + 60, cancelable: true, bubbles: true }); cv.dispatchEvent(ev); return ev.defaultPrevented; };
  for (let i = 0; i < 16; i++) { const p = wheel(-100); res.push([+S.zoom.toPrecision(3), +((at() - before) * 1e6).toFixed(2) + 'us', $('#zoomLbl').textContent, p]); }
  const deepest = { spanMs: +(span(shown) * 1000).toFixed(2), inDisabled: $('#zoomIn').disabled };
  for (let i = 0; i < 4; i++) wheel(100);
  console.log('SELFTEST zoom ' + JSON.stringify({ res, deepest, after4out: $('#zoomLbl').textContent, drift: +((at() - before) * 1e6).toFixed(2) + 'us' }));
  // Shift + wheel, as Windows delivers it (turned sideways: deltaX) and as some mice do (deltaY)
  const sw = (o) => { const z0 = S.zoom, ev = new WheelEvent('wheel', { ...o, shiftKey: true, clientX: cx0, clientY: r.top + 60, cancelable: true, bubbles: true }); cv.dispatchEvent(ev); return [+(S.zoom / z0).toFixed(3), ev.defaultPrevented]; };
  const shiftRes = { inX: sw({ deltaX: -100 }), outX: sw({ deltaX: 100 }), inY: sw({ deltaY: -100 }), outY: sw({ deltaY: 100 }) };
  const t0 = at(); for (let i = 0; i < 3; i++) sw({ deltaX: -100 }); const shiftDrift = +((at() - t0) * 1e6).toFixed(2);
  // two-finger pinch on a touch screen: fingers 200 px apart spread to 400 px = 2x zoom in; the midpoint moves 100 px
  const pe = (type, id, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true }));
  const zp = S.zoom;
  pe('pointerdown', 11, 400, 120); pe('pointerdown', 12, 600, 120);
  for (let s = 1; s <= 10; s++) pe('pointermove', 12, 600 + 20 * s, 120); // spread: 200 -> 400 px
  const pinchZoom = +(S.zoom / zp).toFixed(3);
  pe('pointerup', 12, 800, 120); pe('pointerup', 11, 400, 120);
  // one finger up/down scrolls the page instead of the take
  const sy0 = window.scrollY, st0 = scrollT;
  pe('pointerdown', 13, 500, 200); for (let s = 1; s <= 6; s++) pe('pointermove', 13, 502, 200 - 20 * s); pe('pointerup', 13, 502, 80);
  const vert = { pageScrolled: window.scrollY - sy0, takeMoved: scrollT !== st0 };
  const sx0 = scrollT;
  pe('pointerdown', 14, 500, 200); for (let s = 1; s <= 6; s++) pe('pointermove', 14, 500 - 30 * s, 203); pe('pointerup', 14, 320, 203);
  console.log('SELFTEST gestures ' + JSON.stringify({ shiftRes, shiftDrift: shiftDrift + 'us', pinchZoom, vert, sideways: { takeMoved: +((scrollT - sx0) * 1000).toFixed(2) + 'ms' }, touchAction: getComputedStyle(cv).touchAction }));
  const h = Object.values(shown.byK)[2];
  if (!shown.rec || !h) return;
  const shot = (secs, tag) => new Promise(done => {
    S.zoom = secs / barSecs(); zoomUI(); setScroll(h.t + 0.2 * span(shown)); dirty = true;
    requestAnimationFrame(() => requestAnimationFrame(() => { console.log(`SELFTEST lanepng ${tag} ${$('#zoomLbl').textContent} ` + cv.toDataURL('image/png')); done(); }));
  });
  shot(0.3, 'minmax').then(() => shot(0.012, 'samples'));
}
