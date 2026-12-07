// Downloads: the take's audio as a 16-bit WAV, and its notes as CSV.
import { posName } from './analysis.js';

export function wavBlob(buf) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, n = d.length, ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, d[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([ab], { type: 'audio/wav' });
}

export function csvText(tk) {
  const g = tk.grid, rows = ['note,bar,beat,position,bpm,click,grid_time_s,played_time_s,offset_ms'];
  Object.values(tk.byK).sort((a, b) => a.k - b.k).forEach(h => {
    const p = g.G[h.k]; if (!p) return;
    rows.push([h.k + 1, p.bar + 1, p.beat + 1, `"${posName(g.sub, p.pos).replace(/"/g, '""')}"`, g.barBpm[p.bar], p.aud ? 'on' : 'off',
      (p.t - g.m0).toFixed(4), (h.t - g.m0).toFixed(4), h.off.toFixed(1)].join(','));
  });
  return rows.join('\n');
}

// In the phone app (Capacitor) a download link does nothing: write the file to the app's cache and open the
// system share sheet instead, so it can be saved to Files or Drive, or sent on. Elsewhere, a normal download.
const native = () => { const C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.Filesystem && C.Plugins.Share); };
async function shareNative(blob, name) {
  const { Filesystem, Share } = window.Capacitor.Plugins;
  const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = bad; r.readAsDataURL(blob); });
  const res = await Filesystem.writeFile({ path: name, data, directory: 'CACHE' });
  await Share.share({ title: name, files: [res.uri] });
}

export function download(blob, name) {
  if (native()) return shareNative(blob, name).catch(e => console.log('share failed: ' + (e && e.message || e)));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
