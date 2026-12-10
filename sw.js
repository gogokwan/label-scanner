// 離線快取：更新 App 時把版本號 +1
const CACHE = 'label-scanner-v8';
const FILES = [
  './', './index.html', './app.js', './rules.js', './manifest.webmanifest',
  './vendor/zxing-reader.js', './vendor/zxing_reader.wasm', './vendor/exceljs.min.js',
  './icons/icon-192.png', './icons/icon-512.png'
];
// 文字辨識（OCR）元件：來自 jsDelivr CDN，盡量預先保存；失敗也不影響 App 安裝
const CDN = 'https://cdn.jsdelivr.net/npm/';
const CDN_FILES = [
  CDN + 'tesseract.js@7.0.0/dist/tesseract.min.js',
  CDN + 'tesseract.js@7.0.0/dist/worker.min.js',
  CDN + 'tesseract.js-core@7.0.0/tesseract-core-lstm.wasm.js',
  CDN + 'tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm.js',
  CDN + 'tesseract.js-core@7.0.0/tesseract-core-relaxedsimd-lstm.wasm.js',
  CDN + '@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(async c => {
    await c.addAll(FILES);
    await Promise.allSettled(CDN_FILES.map(u => c.add(new Request(u, { mode: 'cors' }))));
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
function cacheFirst(req) {
  return caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }));
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.href.startsWith(CDN)) { e.respondWith(cacheFirst(e.request)); return; }   // OCR 元件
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
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || caches.match('./index.html'))));
  }
});
