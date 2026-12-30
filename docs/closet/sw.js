/* Closet's own service worker, scoped to /closet/ (Life OS has its own one level up).
   Pages: newest from the network, the saved copy when offline. Fonts, the background remover and
   his photos never change under the same address, so those come from the saved copy first. */
const APP = 'closet-app-v1', KEEP = 'closet-files-v1';
const SHELL = ['./', 'app.css', 'app.js', 'rules.js', 'cutout.js', 'cutout-worker.js', 'zip.js', 'vendor/caslon-condensed.woff2', 'vendor/hanken-grotesk.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('closet-') && k !== APP && k !== KEEP).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  const photo = u.hostname.endsWith('.convex.cloud') && u.pathname.startsWith('/api/storage/'), vendor = u.origin === location.origin && u.pathname.includes('/closet/vendor/');
  if (photo || vendor) {
    e.respondWith(caches.open(KEEP).then(async c => { const hit = await c.match(r.url); if (hit && (r.mode === 'no-cors' || hit.type !== 'opaque')) return hit; const res = await fetch(r); if (res.ok || res.type === 'opaque') c.put(r.url, res.clone()).catch(() => {}); return res; }));
    return;
  }
  if (u.origin !== location.origin) return;
  e.respondWith(fetch(r).then(res => { if (res.ok) { const copy = res.clone(); caches.open(APP).then(c => c.put(r, copy)).catch(() => {}); } return res; }).catch(() => caches.match(r, { ignoreSearch: true })));
});
