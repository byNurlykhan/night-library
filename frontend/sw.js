/* Түнгі кітапхана — service worker.
 * Қосымша қаңқасын кэште сақтайды, сондықтан интернет әлсіз болса да тез ашылады.
 * Сервер (Supabase) сұраныстары кэштелмейді: уақыт пен деректер әрқашан серверден алынады.
 * Жаңа нұсқа жариялағанда VERSION мәнін өзгертіңіз.
 */
const VERSION = 'nl-v6';
const SHELL = [
  './', './index.html', './config.js', './manifest.json', './css/styles.css',
  './js/dict.js', './js/notif-text.js', './js/device.js', './js/vendor/qrcode.js', './js/api.js', './js/ui.js',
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

/* ---------- Push-хабарлама ----------
 * Серверден мәтін емес, кілт келеді; мәтін сол құрылғының тілінде сөздіктен алынады. */
self.window = self;
importScripts('js/dict.js', 'js/notif-text.js');

function texts(lang) {
  const d = self.NL_DICT[lang] || self.NL_DICT.kk;
  const t = (key, p) => String(d[key] == null ? (self.NL_DICT.kk[key] || key) : d[key]).replace(/\{(\w+)\}/g, (m, k) => (p && p[k] != null ? p[k] : ''));
  const day = s => {
    const x = new Date(Date.parse(s + 'T12:00:00Z'));
    return t('fmt.dayLong', { d: x.getUTCDate(), wd: t('wd.' + x.getUTCDay()), mon: t('mon.long.' + (x.getUTCMonth() + 1)) });
  };
  return { t, day };
}

self.addEventListener('push', e => {
  let n = {};
  try { n = e.data.json(); } catch (err) { /* бос хабар */ }
  const { t, day } = texts(n.lang);
  e.waitUntil(self.registration.showNotification(t('app.name'), {
    body: n.key ? self.NL_NOTIF_TEXT(t, day, n) : t('push.generic'),
    icon: 'icons/icon-192.png', badge: 'icons/badge.png', lang: n.lang || 'kk',
    tag: (n.scope || '') + (n.orderId || ''), renotify: true,
    data: { path: n.orderId ? (n.scope === 'staff' ? '#/staff/order/' : '#/order/') + encodeURIComponent(n.orderId) : '#/' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data.path, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    const c = list.find(w => w.url.startsWith(self.registration.scope));
    if (!c) return self.clients.openWindow(url);
    await c.focus();
    c.postMessage({ open: e.notification.data.path });
  }));
});
