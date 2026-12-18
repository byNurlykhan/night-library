/* Түнгі кітапхана — service worker.
 * Қосымша қаңқасын кэште сақтайды, сондықтан интернет әлсіз болса да тез ашылады.
 * Сервер (Apps Script) сұраныстары кэштелмейді: уақыт пен деректер әрқашан серверден алынады.
 * Жаңа нұсқа жариялағанда VERSION мәнін өзгертіңіз.
 */
const VERSION = 'nl-v2';
const SHELL = [
  './', './index.html', './config.js', './manifest.json', './css/styles.css',
  './js/dict.js', './js/api.js', './js/ui.js',
  './js/app.js', './js/reader.js', './js/staff.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  /* Желі бірінші: жаңа нұсқа бірден көрінеді, желі жоқ болса кэштен береді */
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
