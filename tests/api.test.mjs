import { gunzipSync } from 'node:zlib';
import { make, files, flags, images, sent, jobs, sha256, ok, done } from './env.mjs';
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
let tok = (await call('login', { login: 'admin', password: 'admin12345' })).data?.token;
ok(!!tok, 'login with legacy hash');
ok((await one('select hash from nl_users')).hash.startsWith('pbkdf2$600000$'), 'hash upgraded to pbkdf2');
tok = (await call('login', { login: 'admin', password: 'admin12345' })).data?.token; ok(!!tok, 'login with new hash');
ok((await call('dashboard', {}, 'nope')).error === 'session_expired', 'bad token refused');
for (const a of ['returnItems', 'offerImage', 'staffPush', 'backupNow', 'backupList', 'saveOffers', 'getOrder', 'transition', 'tonight', 'log', 'dashboard'])
  ok((await call(a, {})).error === 'auth_required', a + ' needs login');
for (const a of ['catalogSearch', 'catalogImportStart', 'catalogSheet']) ok((await call(a, {}, tok)).error === 'unknown_action', a + ' is gone');

for (const a of ['staffHide', 'staffReaders', 'staffReaderCode']) ok((await call(a, {})).error === 'auth_required', a + ' needs login');

/* --- Тапсырыс жолы --- */
const items = [{ title: 'Абай жолы', author: 'Ауэзов', language: 'kk', subject: 'Роман' }];
const ids = [];
for (const t of ['111', '222', '333', '444']) ids.push((await call('createOrder', { ticket: t, items })).data.orderId);
const [A, B, C, D] = ids; ok(A === 'ТК-2026-00001' && D === 'ТК-2026-00004', 'order numbers');
for (const id of [A, B, C]) ok((await call('saveOffers', { orderId: id, send: true, offers: [{ n: 1, kind: 'found', catalogId: id === B ? ' b 1' : 'B1', shelf: '84(5К)', title: 'Абай жолы' }] }, tok)).data?.status === 'awaiting_choice', 'offers sent ' + id);
const off = async (id, t) => (await call('readerOrders', { pairs: [{ orderId: id, ticket: t }] })).data.orders[0].offers[0].id;
const conf = async (id, t, x) => call('readerConfirm', { orderId: id, ticket: t, name: 'Оқырман Бір', visitDate: '2026-12-18', visitTime: '20:00', selected: [await off(id, t)], ...x });
ok((await conf(A, '111')).data?.status === 'confirmed', 'A confirmed');
ok((await conf(B, '222')).error === 'item_reserved', 'double booking blocked');
ok((await call('readerNotifications', { pairs: [{ orderId: A, ticket: '111' }] })).data.unread === 3, 'reader notifications');
await call('readerMarkRead', { pairs: [{ orderId: A, ticket: '111' }] });
ok((await call('readerNotifications', { pairs: [{ orderId: A, ticket: '111' }] })).data.unread === 0, 'marked read');
const held = async (id, f) => (await call('saveOffers', { orderId: id, offers: [{ n: 1, kind: 'found', title: 'Абай жолы', ...f }] }, tok)).data.offers[0].heldBy;
ok((await call('getOrder', { orderId: B }, tok)).data.offers[0].heldBy?.id === A && (await call('getOrder', { orderId: A }, tok)).data.offers[0].heldBy === null, 'librarian sees reservation');
ok(JSON.stringify(await held(D, { shelf: '84(5к)' })) === JSON.stringify({ id: A, exact: false }), 'same shelf mark is only a warning');
ok(await held(D, { catalogId: 'B2', shelf: '84(5к)' }) === null && await held(D, {}) === null, 'another copy is free');
ok((await call('dashboard', {}, tok)).data.orders.length === 4 && (await call('dashboard', {}, tok)).data.counts.tonight === 1, 'dashboard');
ok((await call('tonight', {}, tok)).data.orders[0]?.items.length === 1, 'tonight');
ok((await call('staffNotifications', {}, tok)).data.unread === 5, 'staff notifications');
await call('staffMarkRead', {}, tok); ok((await call('staffNotifications', {}, tok)).data.unread === 0, 'staff marked read');

at('2026-12-18T16:00:30');
ok((await call('createOrder', { ticket: '555', items })).error === 'accept_closed', 'closed at 16:00');
ok((await handle({ action: '__tick' }, {})).error === 'forbidden', 'tick needs secret');
const tk = (await sys('__tick')).data; ok(tk.cancelled === 2 && tk.deferred === 1, 'tick ' + JSON.stringify(tk));
await call('transition', { orderId: A, to: 'ready' }, tok);
at('2026-12-18T21:00:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
at('2026-12-18T23:31:00'); ok((await call('runTick', {}, tok)).data?.returned === 1, 'auto return');
const g = (await call('returnList', {}, tok)).data.groups; ok(g.length === 1 && (await call('dashboard', {}, tok)).data.counts.toReturn === 1, 'return list');
ok((await call('markReturned', { offerId: g[0].items[0].offerId }, tok)).data?.groups.length === 0, 'item returned');

/* --- Скрин --- */
at('2026-12-21T09:30:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]).toString('base64');
ok((await call('offerImage', { orderId: D, jpeg: Buffer.from('<svg onload=alert(1)>'.repeat(20)).toString('base64') }, tok)).error === 'image_bad', 'only JPEG is accepted');
ok((await call('offerImage', { orderId: D, jpeg: '%%%' }, tok)).error === 'image_bad', 'broken base64 refused');
ok((await call('offerImage', { orderId: D, jpeg: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1300000)]).toString('base64') }, tok)).error === 'image_big', 'size limit');
ok((await call('offerImage', { orderId: A, jpeg }, tok)).error === 'bad_status', 'closed order takes no images');
const im = (await call('offerImage', { orderId: D, jpeg }, tok)).data, extra = (await call('offerImage', { orderId: D, jpeg }, tok)).data;
ok(/^202600004\/[0-9a-f]{32}\.jpg$/.test(im?.image) && images.has(im.image), 'image stored');
const so = (await call('saveOffers', { orderId: D, send: true, offers: [{ n: 1, kind: 'found', image: im.image }, { n: 1, kind: 'found', title: 'x', image: '202600001/' + 'a'.repeat(32) + '.jpg' }] }, tok)).data;
ok(so.offers[0].title === 'Абай жолы' && so.offers[0].imageUrl, 'screenshot alone is enough');
ok(so.offers[1].image === '', 'image of another order refused');
ok((await call('readerOrders', { pairs: [{ orderId: D, ticket: '444' }] })).data.orders[0].offers[0].imageUrl?.startsWith('data:'), 'reader sees the screenshot');

/* --- Push --- */
const dhk = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', dhk.publicKey)).toString('base64url');
const sub = (x, host) => ({ endpoint: `https://${host || 'fcm.googleapis.com'}/fcm/send/${x}`, keys: { p256dh, auth: Buffer.alloc(16, 1).toString('base64url') } });
const pr = (id, t, sb) => call('readerPush', { pairs: [{ orderId: id, ticket: t }], sub: sb, lang: 'ru' });
const flushPush = async () => { while (jobs.length) await jobs.pop(); return sent.splice(0); };
await flushPush();
ok(/^[\w-]{87}$/.test((await call('status')).data.pushKey) && !JSON.stringify(await call('getSettings', {}, tok)).includes('vapid'), 'public key only');
ok((await pr(D, '444', sub('r1'))).data?.count === 1, 'reader subscribed');
ok((await pr(D, 'wrong', sub('r9'))).data?.count === 0, 'wrong ticket gets nothing');
for (const h of ['169.254.169.254', 'evil.com', 'fcm.googleapis.com.evil.com', 'localhost']) ok((await pr(D, '444', sub('x', h))).error === 'push_bad', 'refused: ' + h);
ok((await call('staffPush', { sub: sub('s1') }, tok)).ok, 'staff subscribed');
await call('createOrder', { ticket: '777', items }, '', '2.2.2.2'); let ps = await flushPush();
ok(ps.length === 1 && ps[0].url.endsWith('/s1') && ps[0].headers.Authorization.startsWith('vapid t='), 'new order → staff push only');
ok(!Buffer.from(ps[0].body).includes('n_new_request'), 'push body is encrypted');
await call('saveOffers', { orderId: D, send: true, offers: [{ n: 1, kind: 'found', title: 'Абай жолы' }] }, tok); ps = await flushPush();
ok(ps.length === 1 && ps[0].url.endsWith('/r1'), 'list ready → reader push');
await call('saveOffers', { orderId: D, offers: [{ n: 1, kind: 'found', title: 'Абай жолы' }] }, tok); ok((await flushPush()).length === 0, 'draft sends nothing');
flags.pushStatus = 500; const ce = console.error; console.error = () => {};
await call('saveOffers', { orderId: D, send: true, offers: [{ n: 1, kind: 'found', title: 'Абай жолы' }] }, tok); await flushPush(); console.error = ce;
ok((await one('select count(*)::int n from nl_push')).n === 2, 'temporary failure keeps the device');
flags.pushStatus = 410; await call('saveOffers', { orderId: D, send: true, offers: [{ n: 1, kind: 'found', title: 'Абай жолы' }] }, tok); await flushPush(); flags.pushStatus = 201;
ok((await one('select count(*)::int n from nl_push')).n === 1, 'dead device removed');
for (let i = 0; i < 13; i++) { NOW += 1000; await pr(D, '444', sub('m' + i)); }
ok((await one(`select count(*)::int n from nl_push where target like 'order:%'`)).n === 10, 'ten devices per order');
await call('pushOff', { endpoint: sub('s1').endpoint, scope: 'staff' }); await call('createOrder', { ticket: '778', items }, '', '2.2.2.2');
ok((await flushPush()).length === 0, 'switched off');
at('2026-12-21T16:01:00'); await sys('__tick'); ps = await flushPush(); ok(ps.length === 10, 'auto cancel → push ' + ps.length);
at('2026-12-22T17:00:00'); await sys('__backup'); ok(images.size === 0 && (await one('select count(*)::int n from nl_images')).n === 0, 'unused screenshots cleaned');

tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;

/* --- Беру және қайтару --- */
at('2026-12-22T11:00:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
const mk = async t => {
  const id = (await call('createOrder', { ticket: t, items }, '', '3.3.3.3')).data.orderId;
  await call('saveOffers', { orderId: id, send: true, offers: [1, 2].map(i => ({ n: 1, kind: 'found', catalogId: 'R' + t + i, title: 'Кітап ' + i })) }, tok);
  const see = async () => (await call('readerOrders', { pairs: [{ orderId: id, ticket: t }] })).data.orders[0];
  await call('readerConfirm', { orderId: id, ticket: t, name: 'Оқырман', visitDate: '2026-12-22', visitTime: '20:00', selected: (await see()).offers.map(f => f.id) });
  return { id, see };
};
const E = await mk('901'), F = await mk('902');
await pr(E.id, '901', sub('e1')); await flushPush();
ok((await call('returnItems', { orderId: E.id }, tok)).error === 'bad_status', 'cannot return before issue');
at('2026-12-22T20:05:00');
for (const x of [E, F]) ok((await call('transition', { orderId: x.id, to: 'issued' }, tok)).data?.issuedAt === NOW, 'issued, time saved');
let rl = (await call('returnList', {}, tok)).data; ok(rl.out.length === 2 && !rl.out[0].overdue && rl.out[0].items.length === 2, 'books on hand are listed');
await flushPush();
const e2 = (await E.see()).offers.map(f => f.id);
ok((await call('returnItems', { orderId: E.id, offerIds: ['nope'] }, tok)).error === 'not_found', 'foreign item refused');
let er = (await call('returnItems', { orderId: E.id, offerIds: [e2[0]] }, tok)).data; ok(er.status === 'issued' && er.offers.filter(f => f.returned).length === 1, 'one of two returned, order stays open');
ok((await E.see()).offers.filter(f => f.returned).length === 1 && (await flushPush()).length === 0, 'reader sees what is back');
at('2026-12-22T22:00:00'); er = (await call('returnItems', { orderId: E.id }, tok)).data;
ok(er.status === 'completed' && er.returnedAt === NOW && er.offers.every(f => f.returned), 'last book closes the order');
ok((await flushPush()).filter(p => p.url.endsWith('/e1')).length === 1, 'reader gets a return receipt');
ok((await call('returnItems', { orderId: E.id }, tok)).error === 'bad_status', 'second scan changes nothing');
at('2026-12-22T23:19:00'); ok((await sys('__tick')).data.reminded === 0, 'no reminder before 23:20');
await pr(F.id, '902', sub('f1')); await flushPush();
at('2026-12-22T23:20:00'); ok((await sys('__tick')).data.reminded === 1, 'reminder at 23:20 only for the reader who still has books');
ps = await flushPush(); ok(ps.length === 1 && ps[0].url.endsWith('/f1') && ps[0].headers.TTL === '3600', 'reminder goes to the phone');
at('2026-12-22T23:25:00'); ok((await sys('__tick')).data.reminded === 0, 'reminded once');
at('2026-12-22T23:29:00'); ok((await sys('__tick')).data.overdue === 0, 'not overdue yet');
at('2026-12-22T23:31:00'); ok((await sys('__tick')).data.overdue === 1 && (await sys('__tick')).data.overdue === 0, 'overdue warned once');
tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
ok((await F.see()).overdue && (await call('dashboard', {}, tok)).data.counts.overdue === 1 && (await call('returnList', {}, tok)).data.out[0].overdue, 'overdue is visible');
ok((await call('transition', { orderId: F.id, to: 'completed' }, tok)).data.offers.every(f => f.returned), 'old button returns everything');
ok((await one(`select count(*)::int n from nl_log where action = 'item_given_back'`)).n === 4, 'every return is logged');

/* --- Хабарламаны тазалау: тізімнен кетеді, базада қалады --- */
{
  const total = async () => (await one('select count(*)::int n from nl_notifications')).n, before = await total(), pf = [{ orderId: F.id, ticket: '902' }];
  let rn = (await call('readerNotifications', { pairs: pf })).data; const len = rn.items.length;
  ok(rn.items.some(n => n.key === 'n_return_soon') && len > 3, 'reader sees the reminder');
  ok((await call('readerHide', { pairs: [{ orderId: F.id, ticket: 'x' }] })).data.hidden === 0, 'cannot clear for another reader');
  ok((await call('readerHide', { pairs: pf, ids: [rn.items[0].id] })).data.hidden === 1 && (await call('readerNotifications', { pairs: pf })).data.items.length === len - 1, 'one notification removed');
  await call('readerHide', { pairs: pf }); rn = (await call('readerNotifications', { pairs: pf })).data;
  ok(rn.items.length === 0 && rn.unread === 0, 'reader list cleared');
  await call('addUser', { login: 'two', name: 'Екінші', password: 'ekinshi123' }, tok);
  const t2 = (await call('login', { login: 'two', password: 'ekinshi123' }, '', '2.2.2.9')).data.token, sn = (await call('staffNotifications', {}, tok)).data.items;
  await call('staffHide', { ids: [sn[0].id] }, tok); ok((await call('staffNotifications', {}, tok)).data.items.every(n => n.id !== sn[0].id), 'staff removes one');
  await call('staffHide', {}, tok); ok((await call('staffNotifications', {}, tok)).data.items.length === 0 && (await call('staffNotifications', {}, t2)).data.items.length === sn.length, 'cleared only for that staff member');
  ok(await total() === before, 'nothing is deleted from the database');
}

/* --- Тіркелген оқырман --- */
{
  const ip = '20.0.0.1', acall = (a, d, i) => call(a, d, '', i || ip);
  ok((await acall('accRegister', { phone: '123', name: 'Айгүл Серік' })).error === 'bad_phone' && (await acall('accRegister', { phone: '87011234567', name: 'А' })).error === 'bad_name', 'phone and name are checked');
  ok((await acall('accRegister', { phone: '87011234567', name: '900101300123' })).error === 'bad_name', 'IIN is not accepted as a name');
  const rg = (await acall('accRegister', { phone: '8 701 123-45-67', name: ' Айгүл  Серік ', iin: '900101300123', pairs: [{ orderId: F.id, ticket: '902' }, { orderId: E.id, ticket: 'wrong' }] })).data;
  ok(rg?.account.phone === '+77011234567' && rg.account.name === 'Айгүл Серік', 'registered');
  ok(rg.account.pairs.length === 1 && rg.account.pairs[0].orderId === F.id, 'own order joins the account, a wrong ticket does not');
  const row = await one('select * from nl_readers'); ok(Object.keys(row).join() === 'id,phone,name,createdAt,code,codeUntil,codeBy' && !JSON.stringify(row).includes('900101'), 'only phone and name are stored');
  ok((await pg.query('select token from nl_readersessions')).rows.every(x => x.token !== rg.acc), 'token is stored hashed');
  for (const v of ['+7 701 123 45 67', '7011234567', '77011234567']) ok((await acall('accRegister', { phone: v, name: 'Басқа Адам' })).error === 'phone_taken', 'phone is taken: ' + v);
  ok((await acall('accSync', { acc: 'nope' })).error === 'acc_expired' && (await acall('accSync', {})).error === 'acc_expired', 'bad account token');
  at('2026-12-22T14:00:00');
  const no = (await acall('createOrder', { acc: rg.acc, ticket: '902', items })).data.orderId;
  ok((await acall('accSync', { acc: rg.acc })).data.pairs[0].orderId === no, 'new order belongs to the account');
  tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
  ok((await call('getOrder', { orderId: no }, tok)).data.phone === '+77011234567', 'staff sees the phone');
  ok(!JSON.stringify((await acall('readerOrders', { pairs: [{ orderId: no, ticket: '902' }] })).data).includes('7011234567'), 'phone is not in reader answers');
  await acall('readerPush', { acc: rg.acc, pairs: [{ orderId: F.id, ticket: '902' }], sub: sub('acc1') }); await flushPush();
  await call('saveOffers', { orderId: no, send: true, offers: [{ n: 1, kind: 'found', title: 'Кітап' }] }, tok);
  ps = await flushPush(); ok(ps.filter(p => p.url.endsWith('/acc1')).length === 1, 'account device hears about every order, once ' + ps.length);
  ok((await acall('accLogin', { phone: '87011234567', code: '' })).error === 'bad_code', 'phone alone does not open the account');
  const c1 = (await acall('accCode', { acc: rg.acc })).data.code; ok(/^\d{6}$/.test(c1), 'code from own device');
  const l2 = (await acall('accLogin', { phone: '87011234567', code: c1 })).data; ok(l2?.account.pairs.length === 2, 'second device sees all orders');
  ok((await acall('accLogin', { phone: '87011234567', code: c1 })).error === 'bad_code', 'code works once');
  ok((await acall('accSync', { acc: rg.acc })).ok, 'first device stays in');
  ok((await call('staffReaders', { q: '70' }, tok)).error === 'query_short' && (await call('staffReaders', { q: '%%%' }, tok)).data.readers.length === 0, 'no full phone list');
  for (const v of ['4567', '8701123', 'айгүл']) ok((await call('staffReaders', { q: v }, tok)).data?.readers.length === 1, 'staff finds reader: ' + v);
  const c2 = (await call('staffReaderCode', { id: rg.account.id }, tok)).data.code;
  NOW += 16 * 60000; ok((await acall('accLogin', { phone: '87011234567', code: c2 })).error === 'bad_code', 'code expires');
  const c3 = (await call('staffReaderCode', { id: rg.account.id }, tok)).data.code, l3 = (await acall('accLogin', { phone: '87011234567', code: c3 })).data;
  ok(l3?.acc && (await acall('accSync', { acc: rg.acc })).error === 'acc_expired' && (await acall('accSync', { acc: l2.acc })).error === 'acc_expired', 'staff code signs out the old devices');
  ok((await one(`select count(*)::int n from nl_push where target like 'reader:%'`)).n === 0, 'old devices get no push');
  const bad = []; for (let i = 0; i < 7; i++) bad.push((await acall('accLogin', { phone: '87011234567', code: '00000' + i }, '21.0.0.' + i)).error); ok(bad.at(-1) === 'too_many_requests', 'code guessing blocked');
  ok((await acall('accSave', { acc: l3.acc, name: 'Айгүл Серікқызы' })).data.name === 'Айгүл Серікқызы', 'rename');
  await pg.query(`update nl_orders set status = 'issued' where id = $1`, [no]); ok((await acall('accDelete', { acc: l3.acc })).error === 'acc_has_books', 'cannot delete with books on hand');
  await pg.query(`update nl_orders set status = 'completed' where id = $1`, [no]); ok((await acall('accDelete', { acc: l3.acc })).ok, 'account deleted');
  ok((await one('select (select count(*) from nl_readers) + (select count(*) from nl_readersessions) as n')).n == 0 && (await one(`select count(*)::int n from nl_orders where "readerId" <> ''`)).n === 0, 'phone and name are gone');
  ok((await one(`select count(*)::int n from nl_log where details like '%7011234567%' or actor like '%Айгүл%'`)).n === 0, 'no phone in the log');
  at('2026-12-22T23:40:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
}

/* --- Журнал, баптау, пайдаланушылар --- */
const lg = async f => (await call('log', f, tok)).data;
const all = await lg({}); ok(all.total === all.items.length && all.total > 15, 'log ' + all.total);
const c1 = await lg({ status: 'cancelled' }); ok(c1.total === 3 && c1.items.length === 3, 'log filter by status');
ok((await lg({ orderId: 'tk-2026-00001' })).items.every(l => l.orderId === A), 'log filter by order');
ok((await lg({ from: '2026-12-23' })).total === 0 && (await lg({ to: '2026-12-17' })).total === 0 && (await lg({ actor: 'Әкімші' })).total > 3, 'log filter by date and staff');
for (const s of ['delete from nl_log', `update nl_log set actor='x'`, 'truncate nl_log']) { let e = 0; try { await pg.query(s); } catch { e = 1; } ok(e, 'log immutable: ' + s.slice(0, 8)); }
ok((await call('saveSettings', { values: { maxItems: '7', catalogMode: 'api' } }, tok)).data?.values.maxItems === '7', 'settings saved');
ok((await call('addUser', { login: 'lib1', name: 'Кітапханашы', password: 'kitap12345' }, tok)).data?.users.length === 3, 'add user');
const lib = (await call('login', { login: 'lib1', password: 'kitap12345' })).data.token;
ok((await call('backupNow', {}, lib)).error === 'forbidden' && (await call('getSettings', {}, lib)).error === 'forbidden', 'librarian is not admin');
ok((await call('changeOwnPassword', { oldPassword: 'kitap12345', newPassword: 'kitap54321' }, lib)).ok, 'change password');
const lu = (await call('users', {}, tok)).data.users.find(u => u.login === 'lib1');
await call('setUserActive', { id: lu.id, active: false }, tok); ok((await call('me', {}, lib)).error === 'session_expired', 'disabled user is out');
await call('logout', {}, lib);

/* --- Шектеулер --- */
at('2026-12-23T10:00:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
const codes = []; for (let i = 0; i < 7; i++) codes.push((await call('login', { login: 'admin', password: 'bad' + i }, '', '9.9.9.9')).error);
ok(codes.join() === [...Array(5).fill('bad_login'), 'too_many_requests', 'too_many_requests'].join(), 'login blocked after 5');
ok((await call('login', { login: 'admin', password: 'admin12345' }, '', '9.9.9.9')).error === 'too_many_requests', 'right password also waits');
ok((await call('login', { login: 'admin', password: 'admin12345' }, '', '8.8.8.8')).ok, 'other place not blocked');
at('2026-12-23T10:16:00'); ok((await call('login', { login: 'admin', password: 'admin12345' }, '', '9.9.9.9')).ok, 'unblocked after 15 min');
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
at('2026-12-25T10:00:00'); await sys('__tick'); ok((await one('select count(*)::int n from nl_rate')).n === 0, 'old counters cleaned');

/* --- Көшірме және қалпына келтіру --- */
files.clear(); at('2026-12-25T11:00:00'); tok = (await call('login', { login: 'admin', password: 'admin12345' })).data.token;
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
