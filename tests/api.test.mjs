import { gunzipSync } from 'node:zlib';
import { make, env, files, flags, sha256, ok, done } from './env.mjs';
const { pg, handle } = await make();
let NOW = Date.parse('2026-12-18T10:00:00+05:00'); Date.now = () => NOW;
const at = s => { NOW = Date.parse(s + '+05:00'); };
const SEC = { 'x-cron-secret': 'sec' };
const call = (action, data, token, ip) => handle({ action, data, token }, { ip: ip || '1.1.1.1' });
const sys = (action, data) => handle({ action, data }, SEC);
const one = async (s, p) => (await pg.query(s, p)).rows[0];

/* --- Ескі базадан жаңарту --- */
const old = { Settings: 'key,value', Users: 'id,login,name,role,salt,hash,active,createdAt', Catalog: 'id,title,author,year,isbn,language,subject,shelf,reservedBy' };
for (const n in old) await pg.query(`create table nl_${n.toLowerCase()} (${old[n].split(',').map((c, i) => `"${c}" text ${i ? "not null default ''" : 'primary key'}`).join(',')})`);
await pg.query(`insert into nl_users values ('u1','admin','Әкімші','admin','salt1',$1,'1','1')`, [sha256('salt1|admin12345')]);
await pg.query(`insert into nl_settings values ('catalogApiKey','x'),('orderPrefix','ТК')`);
await pg.query(`insert into nl_catalog(id,title,author) values ('OLD1','Көшпенділер','Ілияс Есенберлин')`);
ok((await handle({ action: '__setup' }, {})).error === 'forbidden', 'setup needs secret');
ok((await sys('__setup')).data?.adminCreated === false, 'upgrade keeps existing admin');
ok((await sys('__setup')).ok, 'setup can be repeated');
ok((await one(`select count(*)::int n from nl_settings where key like 'catalog%'`)).n === 0, 'API settings removed');
let tok = (await call('login', { login: 'admin', password: 'admin12345' })).data?.token;
ok(!!tok, 'login with legacy hash');
ok((await one('select hash from nl_users')).hash.startsWith('pbkdf2$600000$'), 'hash upgraded to pbkdf2');
tok = (await call('login', { login: 'admin', password: 'admin12345' })).data?.token; ok(!!tok, 'login with new hash');
ok((await call('catalogSearch', { q: 'кошпендилер' }, tok)).data.items[0]?.id === 'OLD1', 'old catalog row searchable');
ok((await call('dashboard', {}, 'nope')).error === 'session_expired', 'bad token refused');
for (const a of ['catalogSearch', 'catalogStats', 'catalogImportStart', 'catalogImportChunk', 'catalogImportFinish', 'catalogSheet', 'backupNow', 'backupList'])
  if ((await call(a, { importId: 'a'.repeat(32), table: [['title'], ['x']] })).ok) ok(false, a + ' open to public!');
ok(true, 'catalog and backup actions need login');

/* --- Импорт --- */
const imp = async (rows, mode) => {
  const s = (await call('catalogImportStart', { mode }, tok)).data;
  let off = s.base;
  for (let i = 0; i < rows.length; i += 2) {
    const c = await call('catalogImportChunk', { importId: s.importId, offset: off + i, table: [['атауы', 'авторы', 'шифры', 'id', 'isbn'], ...rows.slice(i, i + 2)], aliases: { title: ['атауы'], author: ['авторы'], shelf: ['шифры'] } }, tok);
    if (!c.ok) return c;
  }
  return call('catalogImportFinish', { importId: s.importId, mode }, tok);
};
const base = [['Абай жолы', 'Мұхтар Әуезов', 'A1', 'B1', '978-601-1234-56-7'], ['Мастер и Маргарита', 'Булгаков', 'B2', 'B2', ''], ['Қан мен тер', 'Әбдіжәміл Нұрпейісов', 'C3', 'B3', '']];
ok((await imp(base, 'replace')).data.imported === 3, 'import');
ok((await call('catalogStats', {}, tok)).data.count === 3, 'replace removed the old row');
const find = async q => (await call('catalogSearch', { q }, tok)).data.items.map(i => i.id);
for (const [q, id] of [['ауэзов', 'B1'], ['Әуезов абай', 'B1'], ['абай жолы', 'B1'], ['9786011234567', 'B1'], ['978-601-1234', 'B1'], ['Маргорита', 'B2'], ['нурпеисов', 'B3'], ['кан мен тер', 'B3'], ['аб', 'B1']])
  { const r = await find(q); ok(r[0] === id, `search "${q}" → ${r}`); }
ok((await find('квантовая физика')).length === 0 && (await find('%')).length === 0 && (await find('')).length === 0, 'no false hits');
ok((await imp([['X', 'Y', 'Z', '', '']], 'append')).data.imported === 1 && (await call('catalogStats', {}, tok)).data.count === 4, 'append without id');
ok((await imp([['X2', 'Y', 'Z', 'B1', '']], 'append')).ok, 'append with an existing id does not fail');
await imp(base, 'replace');
ok((await call('catalogImportChunk', { importId: 'a'.repeat(32), offset: 0, table: [['foo'], ['x']] }, tok)).error === 'import_no_columns', 'no title column');
ok((await call('catalogSheet', { url: 'http://169.254.169.254/spreadsheets/d/abc' }, tok)).error === 'sheet_access', 'only Google Sheets links are fetched');

/* --- Тапсырыс жолы --- */
const items = [{ title: 'Абай жолы', author: 'Ауэзов', language: 'kk', subject: 'Роман' }];
const ids = [];
for (const t of ['111', '222', '333', '444']) ids.push((await call('createOrder', { ticket: t, items })).data.orderId);
const [A, B, C, D] = ids; ok(A === 'ТК-2026-00001' && D === 'ТК-2026-00004', 'order numbers');
for (const id of [A, B, C]) ok((await call('saveOffers', { orderId: id, send: true, offers: [{ n: 1, kind: 'found', catalogId: 'B1', title: 'Абай жолы' }] }, tok)).data?.status === 'awaiting_choice', 'offers sent ' + id);
const off = async (id, t) => (await call('readerOrders', { pairs: [{ orderId: id, ticket: t }] })).data.orders[0].offers[0].id;
const conf = async (id, t, x) => call('readerConfirm', { orderId: id, ticket: t, name: 'Оқырман Бір', visitDate: '2026-12-18', visitTime: '20:00', selected: [await off(id, t)], ...x });
ok((await conf(A, '111')).data?.status === 'confirmed', 'A confirmed');
ok((await conf(B, '222')).error === 'item_reserved', 'double booking blocked');
ok((await call('readerNotifications', { pairs: [{ orderId: A, ticket: '111' }] })).data.unread === 3, 'reader notifications');
await call('readerMarkRead', { pairs: [{ orderId: A, ticket: '111' }] });
ok((await call('readerNotifications', { pairs: [{ orderId: A, ticket: '111' }] })).data.unread === 0, 'marked read');
ok((await call('getOrder', { orderId: B }, tok)).data.offers[0].reservedBy === A, 'librarian sees reservation');
ok((await call('dashboard', {}, tok)).data.orders.length === 4 && (await call('dashboard', {}, tok)).data.counts.tonight === 1, 'dashboard');
ok((await call('tonight', {}, tok)).data.orders[0]?.items.length === 1, 'tonight');
ok((await call('staffNotifications', {}, tok)).data.unread === 5, 'staff notifications');
await call('staffMarkRead', {}, tok); ok((await call('staffNotifications', {}, tok)).data.unread === 0, 'staff marked read');
await imp([['Мүлде басқа', 'Автор', 'Q', 'N1', '']], 'replace');
ok((await one(`select "reservedBy" r from nl_catalog where id='B1'`))?.r === A, 'reserved book survives a new import');
await imp(base, 'replace'); ok((await one(`select "reservedBy" r from nl_catalog where id='B1'`)).r === A, 're-import keeps reservation');

at('2026-12-18T16:00:30');
ok((await call('createOrder', { ticket: '555', items })).error === 'accept_closed', 'closed at 16:00');
ok((await handle({ action: '__tick' }, {})).error === 'forbidden', 'tick needs secret');
const tk = (await sys('__tick')).data; ok(tk.cancelled === 2 && tk.deferred === 1, 'tick ' + JSON.stringify(tk));
await call('transition', { orderId: A, to: 'ready' }, tok);
at('2026-12-18T21:00:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
at('2026-12-18T23:31:00'); ok((await call('runTick', {}, tok)).data?.returned === 1, 'auto return');
const g = (await call('returnList', {}, tok)).data.groups; ok(g.length === 1 && (await call('dashboard', {}, tok)).data.counts.toReturn === 1, 'return list');
ok((await call('markReturned', { offerId: g[0].items[0].offerId }, tok)).data?.groups.length === 0, 'item returned');
ok((await one(`select "reservedBy" r from nl_catalog where id='B1'`)).r === '', 'book released');

/* --- Журнал, баптау, пайдаланушылар --- */
const lg = async f => (await call('log', f, tok)).data;
const all = await lg({}); ok(all.total === all.items.length && all.total > 15, 'log ' + all.total);
const c1 = await lg({ status: 'cancelled' }); ok(c1.total === 2 && c1.items.length === 2, 'log filter by status');
ok((await lg({ orderId: 'tk-2026-00001' })).items.every(l => l.orderId === A), 'log filter by order');
ok((await lg({ from: '2026-12-19' })).total === 0 && (await lg({ actor: 'Әкімші' })).total > 3, 'log filter by date and staff');
for (const s of ['delete from nl_log', `update nl_log set actor='x'`, 'truncate nl_log']) { let e = 0; try { await pg.query(s); } catch { e = 1; } ok(e, 'log immutable: ' + s.slice(0, 8)); }
ok((await call('saveSettings', { values: { maxItems: '7', catalogMode: 'api' } }, tok)).data?.values.maxItems === '7', 'settings saved');
ok((await call('addUser', { login: 'lib1', name: 'Кітапханашы', password: 'kitap12345' }, tok)).data?.users.length === 2, 'add user');
const lib = (await call('login', { login: 'lib1', password: 'kitap12345' })).data.token;
ok((await call('backupNow', {}, lib)).error === 'forbidden' && (await call('getSettings', {}, lib)).error === 'forbidden', 'librarian is not admin');
ok((await call('changeOwnPassword', { oldPassword: 'kitap12345', newPassword: 'kitap54321' }, lib)).ok, 'change password');
const lu = (await call('users', {}, tok)).data.users.find(u => u.login === 'lib1');
await call('setUserActive', { id: lu.id, active: false }, tok); ok((await call('me', {}, lib)).error === 'session_expired', 'disabled user is out');
await call('logout', {}, lib);

/* --- Шектеулер --- */
at('2026-12-21T10:00:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
const codes = []; for (let i = 0; i < 7; i++) codes.push((await call('login', { login: 'admin', password: 'bad' + i }, '', '9.9.9.9')).error);
ok(codes.join() === [...Array(5).fill('bad_login'), 'too_many_requests', 'too_many_requests'].join(), 'login blocked after 5');
ok((await call('login', { login: 'admin', password: 'admin12345' }, '', '9.9.9.9')).error === 'too_many_requests', 'right password also waits');
ok((await call('login', { login: 'admin', password: 'admin12345' }, '', '8.8.8.8')).ok, 'other place not blocked');
at('2026-12-21T10:16:00'); ok((await call('login', { login: 'admin', password: 'admin12345' }, '', '9.9.9.9')).ok, 'unblocked after 15 min');
for (let i = 0; i < 40; i++) await call('login', { login: 'admin', password: 'admin12345' }, '', '7.7.7.7');
ok((await call('login', { login: 'admin', password: 'admin12345' }, '', '7.7.7.7')).ok, 'successful logins are not counted');
const o1 = []; for (let i = 0; i < 6; i++) o1.push((await call('createOrder', { ticket: 'AB-9', items }, '', '5.5.5.' + i)).error || 'ok');
ok(o1.join() === 'ok,ok,ok,ok,ok,too_many_requests', 'five orders per ticket');
let n = 0; for (let i = 0; i < 45; i++) if ((await call('createOrder', { ticket: 'S' + 1000 + i, items }, '', '6.6.6.6')).ok) n++;
ok(n === 40, 'orders per IP: ' + n);
const guess = Array.from({ length: 30 }, (_, i) => ({ orderId: A, ticket: 'g' + i }));
const g3 = []; for (let i = 0; i < 3; i++) g3.push((await call('readerOrders', { pairs: guess }, '', '4.4.4.4')).error || 'ok');
ok(g3.join() === 'ok,ok,too_many_requests' && (await call('readerOrders', { pairs: [{ orderId: A, ticket: '111' }] }, '', '4.4.4.4')).error === 'too_many_requests', 'ticket guessing blocked');
let okN = 0; for (let i = 0; i < 80; i++) if ((await call('readerNotifications', { pairs: [{ orderId: A, ticket: '111' }] }, '', '3.3.3.3')).ok) okN++;
ok(okN === 80, 'normal polling never blocked');
ok((await pg.query('select key from nl_rate')).rows.every(r => /^\w+:[0-9a-f]{40}$/.test(r.key)), 'no plain IP or ticket stored');
at('2026-12-23T10:00:00'); await sys('__tick'); ok((await one('select count(*)::int n from nl_rate')).n === 0, 'old counters cleaned');

/* --- Көшірме және қалпына келтіру --- */
at('2026-12-23T11:00:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
ok((await handle({ action: '__backup' }, {})).error === 'forbidden', 'backup needs secret');
for (let i = 0; i < 33; i++) { NOW += 1000; await sys('__backup'); }
ok(files.size === 30, 'keeps 30 copies');
NOW += 1000; const b = (await call('backupNow', {}, tok)).data;
const lst = (await call('backupList', {}, tok)).data; ok(lst.files[0].name === b.name && lst.lastAt === NOW && !lst.failedAt, 'backup list');
ok((await call('backupLink', { name: b.name }, tok)).data.url.endsWith(b.name) && (await call('backupLink', { name: '../x' }, tok)).error === 'not_found', 'download link');
flags.storageDown = true; const e = console.error; console.error = () => {};
ok((await call('backupNow', {}, tok)).error === 'backup_failed' && (await call('backupList', {}, tok)).data.failedAt === NOW, 'failure is reported'); flags.storageDown = false; console.error = e;
const dump = JSON.parse(gunzipSync(files.get(b.name)).toString());
ok((await sys('__restore', dump)).error === 'restore_not_empty', 'restore refuses a live database');
const two = await make(); await two.handle({ action: '__setup', data: { adminPassword: 'zzzzzzzz' } }, SEC);
const rs = await two.handle({ action: '__restore', data: dump }, SEC); ok(rs.ok, 'restore ' + JSON.stringify(rs.data));
for (const t of ['orders', 'requests', 'offers', 'notifications', 'log', 'users']) {
  const sql = `select count(*)::int n from nl_${t}`, x = (await two.pg.query(sql)).rows[0].n, y = t === 'log' ? dump.tables.Log.length : (await one(sql)).n;
  if (x !== y) ok(false, `restored ${t}: ${x} of ${y}`);
}
const t2 = (await two.handle({ action: 'login', data: { login: 'admin', password: 'admin12345' } }, {})).data?.token;
ok((await two.handle({ action: 'getOrder', token: t2, data: { orderId: A } }, {})).data?.readerName === 'Оқырман Бір', 'restored database works');
done();
