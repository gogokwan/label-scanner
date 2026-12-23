// 離線快取：更新 App 時把版本號 +1
const CACHE = 'wms-test-v5.2';
const FILES = [
  './', './index.html', './app.js', './rules.js', './core.js', './vendor/db.js', './c128fix.js', './manifest.webmanifest',
  '../vendor/zxing-reader.js', '../vendor/zxing_reader.wasm', '../vendor/exceljs.min.js',
  '../icons/icon-192.png', '../icons/icon-512.png'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('wms-test-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
function cacheFirst(req) {
  return caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true })).then(hit => hit || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }));
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  const isBig = url.pathname.includes('/vendor/') || url.pathname.includes('/icons/');
  if (isBig) {
    // 大檔案（掃描、Excel 元件）：先用快取
    e.respondWith(cacheFirst(e.request));
  } else {
    // App 程式（HTML / JS）：有網絡時先拿最新版本，離線才用快取
    e.respondWith(fetch(e.request, { cache: 'no-store' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true }).then(hit => hit || c.match('./index.html')))));
  }
});
