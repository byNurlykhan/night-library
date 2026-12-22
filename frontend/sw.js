/* Түнгі кітапхана — service worker.
 * Қосымша қаңқасы кэштен бірден ашылады, интернетті күтпейді. Жаңа нұсқа артта жүктеліп, келесі бетке өткенде қосылады.
 * Сервер (Supabase) сұраныстары кэштелмейді: уақыт пен деректер әрқашан серверден алынады.
 * Жаңа нұсқа жариялағанда VERSION мәнін өзгертіңіз.
 */
const VERSION = 'nl-v12';
const FONTS = 'nl-fonts';   /* қаріптер нұсқа ауысқанда да сақталады */
const SHELL = [
  './', './index.html', './config.js', './manifest.json', './css/styles.css',
  './js/dict.js', './js/notif-text.js', './js/device.js', './js/vendor/qrcode.js', './js/api.js', './js/ui.js',
  './js/app.js', './js/reader.js', './js/staff.js',
  './icons/logo-mark.png', './icons/logo-32.png', './icons/logo-48.png', './icons/logo-180.png', './icons/logo-192.png', './icons/logo-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== FONTS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const fromNet = (req, box) => fetch(req).then(res => {
  if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(box).then(c => c.put(req, copy)); }
  return res;
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(e.request).then(r => r || fromNet(e.request, FONTS)));
    return;
  }
  if (url.origin !== location.origin) return;
  /* Әзірлеу кезінде (localhost) түзету бірден көрінуі үшін желі бірінші */
  if (location.hostname === 'localhost') {
    e.respondWith(fromNet(e.request, VERSION).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  /* Кэш бірінші: экран бірден ашылады */
  if (e.request.mode === 'navigate' && /\/(index\.html)?$/.test(url.pathname)) {
    e.respondWith(caches.open(VERSION).then(c => c.match('./index.html')).then(r => r || fetch(e.request)));
    return;
  }
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request)).then(r => r || fromNet(e.request, VERSION)));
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
    icon: 'icons/logo-192.png', badge: 'icons/badge.png', lang: n.lang || 'kk',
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
