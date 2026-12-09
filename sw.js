// 離線快取：更新 App 時把版本號 +1
const CACHE = 'label-scanner-v5';
const FILES = [
  './', './index.html', './app.js', './rules.js', './manifest.webmanifest',
  './vendor/zxing-reader.js', './vendor/zxing_reader.wasm', './vendor/exceljs.min.js',
  './icons/icon-192.png', './icons/icon-512.png',
  './vendor/tesseract.min.js', './vendor/worker.min.js',
  './vendor/tesseract-core-lstm.wasm.js', './vendor/tesseract-core-simd-lstm.wasm.js',
  './vendor/tesseract-core-relaxedsimd-lstm.wasm.js', './vendor/eng.traineddata.gz'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok && new URL(e.request.url).origin === location.origin) {
        const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
