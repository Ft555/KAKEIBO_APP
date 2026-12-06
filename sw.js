// オフライン用 Service Worker：一度開けば以降はネット無しで起動できる
// アプリを更新したら CACHE のバージョンを上げる（例: kakeibo-v5）
const CACHE = 'kakeibo-v5';
const FILES = ['./', './index.html', './manifest.json', './icon.svg', './migrate.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// キャッシュ優先。無ければネットワーク、それも失敗したら index.html を返す
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).catch(() => caches.match('./index.html')))
  );
});
