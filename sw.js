// Offline support: network first (so updates show immediately), falling back to the cached copy.
const CACHE = 'timing-trainer-v6';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/main.js', 'js/dsp.js', 'js/grid.js', 'js/analysis.js', 'js/engine.js',
  'js/lane.js', 'js/charts.js', 'js/history.js', 'js/sample.js', 'js/export.js', 'js/calib.js', 'js/rhythm.js', 'js/sheet.js', 'js/compose.js', 'js/tap-worklet.js',
  'fonts/archivo-latin.woff2', 'privacy.html', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];

self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => { })); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok && r.url.startsWith(self.location.origin)) {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy));
    }
    return res;
  }).catch(() => caches.match(r).then(m => m || Response.error())));
});
