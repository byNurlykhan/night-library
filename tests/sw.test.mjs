// Service worker: push келгенде дұрыс тілде дұрыс мәтін шыға ма, басқанда дұрыс бет ашыла ма
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL('../frontend/' + f, import.meta.url), 'utf8');
const on = {}, shown = [], opened = [];
const self = { addEventListener: (k, f) => { on[k] = f; }, registration: { scope: 'https://x.kz/app/', showNotification: async (t, o) => { shown.push([t, o]); } },
  clients: { matchAll: async () => [], openWindow: async u => opened.push(u) } };
const ctx = vm.createContext({ self, URL, Date, JSON, Object, String, encodeURIComponent, caches: {}, location: {} });
ctx.importScripts = (...f) => f.forEach(x => vm.runInContext(read(x).replaceAll('window.NL_', 'self.NL_'), ctx));
vm.runInContext(read('sw.js'), ctx);
let bad = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) bad++; };
const push = async d => { let p; on.push({ data: { json: () => d }, waitUntil: x => { p = x; } }); await p; return shown.at(-1); };
const base = { scope: 'reader', orderId: 'ТК-2026-00001', lang: 'kk' };
const kk = await push({ ...base, key: 'n_status', params: { to: 'awaiting_choice', end: '16:00' } });
ok(kk[0] === 'Түнгі кітапхана' && kk[1].body.startsWith('ТК-2026-00001: әдебиет тізімі дайын') && kk[1].body.includes('16.00'), kk[1].body);
const ru = await push({ ...base, lang: 'ru', scope: 'staff', key: 'n_reader_confirmed', params: { date: '2026-12-22', time: '20:00' } });
ok(/22 декабря, 20:00/.test(ru[1].body), ru[1].body);
for (const key of ['n_deferred', 'n_auto_cancel', 'n_auto_return', 'n_new_request', 'n_not_returned', 'n_reader_overdue']) { const r = await push({ ...base, lang: 'en', key, params: { date: '2026-12-23', count: 2, end: '16:00' } }); ok(!/[{}]|notif\./.test(r[1].body), r[1].body); }
ok((await push({})) [1].body === 'Тапсырысыңыз бойынша жаңалық бар.', 'empty push still shows a text');
let w; on.notificationclick({ notification: { close() {}, data: ru[1].data }, waitUntil: x => { w = x; } }); await w;
ok(opened[0] === 'https://x.kz/app/#/staff/order/' + encodeURIComponent('ТК-2026-00001'), 'click opens the order');
console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
