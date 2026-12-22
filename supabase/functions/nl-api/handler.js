/*
 * Түнгі кітапхана — Supabase Edge Function өңдегіші.
 * Ортаға тәуелсіз: Deno-да (postgres.js) да, Node тестінде (PGlite) де жұмыс істейді.
 *
 * Әр сұраныс бір Postgres транзакциясы ішінде орындалады:
 *   1) жазу әрекеті болса, advisory lock алынады (екі оқырман бір кітапты бір сәтте брондай алмайды);
 *   2) осы әрекетке керек жолдар ғана жадқа жүктеледі (plan);
 *   3) ортақ бизнес-логика (core.js) синхронды жұмыс істейді, өзгерістер тізімге жиналады;
 *   4) әрекет сәтті болса, өзгерістер сол транзакцияда SQL арқылы жазылады.
 * Кітапхана қоры мұнда жоқ: кітапханашы әдебиетті өз каталогынан іздеп, мәліметін не скринін ғана жібереді.
 * Уақыт тек сервер сағатымен (Date.now()) есептеледі.
 */
import { createCore, NL_SCHEMA, NL_WRITE_ACTIONS, NLPhone } from './core.js';
import { encrypt, endpointOk, unb64u, vapidHeader, vapidKeys } from './push.js';

const T = name => 'nl_' + name.toLowerCase();
const Q = c => '"' + c + '"';
export const KEYS = { Settings: 'key', Users: 'id', Sessions: 'token', Orders: 'id', Requests: null, Offers: 'id',
  Notifications: 'id', Readers: 'id', ReaderSessions: 'token', Log: null };
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/* Шабуылдан қорғаныс шектері. Кітапхана Wi-Fi желісінде бәрінің IP мекенжайы ортақ болуы мүмкін,
   сондықтан IP бойынша шектер кең, ал нақты логин мен билет бойынша тар. */
export const LIMITS = {
  loginUser: { max: 5, ms: 15 * MIN },     // бір IP-ден бір логинге қате құпиясөз
  loginIp: { max: 30, ms: 15 * MIN },      // бір IP-ден барлық логинге қате құпиясөз
  loginAll: { max: 100, ms: HOUR },        // бір логинге барлық IP-ден қате құпиясөз
  orderTicket: { max: 5, ms: DAY },        // бір билеттен тапсырыс
  orderIp: { max: 40, ms: HOUR },          // бір IP-ден тапсырыс
  accPhone: { max: 5, ms: 15 * MIN },      // бір телефонға қате код
  accIp: { max: 40, ms: 15 * MIN },        // бір IP-ден қате код
  registerIp: { max: 30, ms: HOUR },       // бір IP-ден тіркелу
  lookupIp: { max: 60, ms: 15 * MIN }      // бір IP-ден қате «нөмір + билет» жұбы
};
const BACKUP_KEEP = 30;
const BACKUP_TABLES = ['Settings', 'Users', 'Orders', 'Requests', 'Offers', 'Notifications', 'Readers', 'Log'];
const IMAGE_MAX = 1_200_000;       // скриннің ең үлкен көлемі, байт
const IMAGE_KEEP = 60 * DAY;       // тапсырыс жабылған соң скрин осынша сақталады
const PUSH_PER_TARGET = 10;        // бір тапсырысқа не қызметкерге ең көп құрылғы
/* Телефонға тек әрекет керек хабарлар барады, қалғаны платформа ішінде көрінеді */
const pushWanted = n => n.audience === 'staff' ? ['n_new_request', 'n_reader_confirmed', 'n_reader_overdue'].includes(n.key)
  : n.key !== 'n_status' || ['awaiting_choice', 'ready', 'cancelled', 'returned_to_shelf', 'completed'].includes(JSON.parse(n.params).to);

/* Кестелер, триггерлер, қауіпсіздік. Бірнеше рет іске қосуға болады. */
export function schemaSQL() {
  const out = [];
  const lockDown = t => {
    /* RLS қосулы, бірақ саясат жоқ: деректерді тек сервер функциясы көреді, ашық API арқылы ешкім оқи алмайды */
    out.push(`alter table ${t} enable row level security;`);
    out.push(`do $$ begin if exists (select 1 from pg_roles where rolname = 'anon') then
      execute 'revoke all on ${t} from anon, authenticated'; end if; end $$;`);
  };
  for (const name of Object.keys(NL_SCHEMA)) {
    const cols = NL_SCHEMA[name].map(c => Q(c) + " text not null default ''");
    if (name === 'Log') cols.unshift('seq bigserial primary key');
    if (name === 'Requests') cols.push('primary key ("orderId", n)');
    else if (KEYS[name]) cols[NL_SCHEMA[name].indexOf(KEYS[name])] = Q(KEYS[name]) + ' text primary key';
    out.push(`create table if not exists ${T(name)} (${cols.join(', ')});`);
    /* Кейін қосылған бағандар бар кестеге де түседі */
    NL_SCHEMA[name].forEach(c => out.push(`alter table ${T(name)} add column if not exists ${Q(c)} text not null default '';`));
    lockDown(T(name));
  }
  /* Жүктелген скриндер тізімі: ескілерін тазалау үшін. Файлдардың өзі жабық қоймада */
  out.push(`create table if not exists nl_images (name text primary key, "orderId" text not null, "createdAt" bigint not null);`);
  lockDown('nl_images');
  out.push(`create unique index if not exists nl_readers_phone on nl_readers (phone);`);
  out.push(`create index if not exists nl_orders_reader on nl_orders ("readerId") where "readerId" <> '';`);
  /* Push жазылымдары. target: order:<тапсырыс>, reader:<тіркелген оқырман> не user:<қызметкер> */
  out.push(`create table if not exists nl_push (endpoint text not null, target text not null, p256dh text not null,
    auth text not null, lang text not null, "createdAt" bigint not null, primary key (endpoint, target));`);
  out.push(`create index if not exists nl_push_target on nl_push (target);`);
  lockDown('nl_push');
  /* Әрекет санын шектеу. Кілттер хэштелген: IP мен билет нөмірі ашық сақталмайды */
  out.push(`create table if not exists nl_rate (key text primary key, "resetAt" bigint not null, n integer not null);`);
  lockDown('nl_rate');

  out.push(`create index if not exists nl_offers_order on nl_offers ("orderId");`);
  out.push(`create index if not exists nl_notif_order on nl_notifications ("orderId");`);
  out.push(`create index if not exists nl_log_order on nl_log ("orderId");`);
  out.push(`create index if not exists nl_orders_digits on nl_orders (regexp_replace(id, '[^0-9]', '', 'g'));`);
  /* Журнал тек толығады: өзгертуге де, өшіруге де болмайды */
  out.push(`create or replace function nl_log_immutable() returns trigger language plpgsql set search_path = '' as $$
    begin raise exception 'nl_log is append-only'; end $$;`);
  out.push(`drop trigger if exists nl_log_no_change on nl_log;`);
  out.push(`create trigger nl_log_no_change before update or delete on nl_log for each row execute function nl_log_immutable();`);
  out.push(`drop trigger if exists nl_log_no_truncate on nl_log;`);
  out.push(`create trigger nl_log_no_truncate before truncate on nl_log for each statement execute function nl_log_immutable();`);
  return out;
}

const digits = s => String(s == null ? '' : s).replace(/\D/g, '');
const DIG = `regexp_replace(id, '[^0-9]', '', 'g')`;
/* Тізімді JSON мәтіні етіп береміз: бұл postgres.js пен PGlite-та бірдей жұмыс істейді */
const IN = n => `in (select jsonb_array_elements_text($${n}::text::jsonb))`;
const J = v => JSON.stringify(v);
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

/*
 * Әр әрекетке қай кестенің қай жолдары керек: { Кесте: [шарт, параметрлер, қосымша] }.
 * true — кесте толық жүктеледі (тек шағын кестелер үшін).
 */
function plan(action, d, token, now, accHash) {
  const staff = { Settings: true, Users: true, Sessions: ['token = $1', [token]] };
  const byOrder = ids => {
    const sub = `"orderId" in (select id from nl_orders where ${DIG} ${IN(1)})`;
    return { Orders: [`${DIG} ${IN(1)}`, [J(ids)]], Requests: [sub, [J(ids)]], Offers: [sub, [J(ids)]], sub };
  };
  /* Басқа тапсырыстарда ұсталып тұрған әдебиет: екі адамға бір дана берілмеуі үшін */
  const HOLD = `status in ('confirmed','ready','issued','returned_to_shelf') and id in
    (select "orderId" from nl_offers where selected = '1' and returned <> '1')`;
  const withHeld = o => ({ Orders: [`${DIG} ${IN(1)} or (${HOLD})`, o.Orders[1]], Requests: o.Requests,
    Offers: [`${o.sub} or (selected = '1' and returned <> '1' and "orderId" in (select id from nl_orders where ${HOLD}))`, o.Offers[1]] });
  /* Тапсырыс иесінің телефоны (тіркелген болса) */
  const owners = (w, p) => ({ Readers: [`id in (select "readerId" from nl_orders where ${w})`, p] });
  const acc = { ReaderSessions: ['token = $1', [accHash || '']], Readers: ['id in (select "readerId" from nl_readersessions where token = $1)', [accHash || '']] };
  const phone = NLPhone(d.phone);
  const toShelf = `status = 'returned_to_shelf' and id in (select "orderId" from nl_offers where selected = '1' and returned <> '1')`;

  switch (action) {
    case 'status': case 'logout': case 'accLogout':
      return { Settings: true };
    case 'createOrder':
      return { Settings: true, ...acc };
    case 'accSync': case 'accSave': case 'accCode': case 'accDelete':
      return { Settings: true, ...acc, Orders: [`"readerId" <> '' and "readerId" in (select "readerId" from nl_readersessions where token = $1)`, [accHash || '']] };
    case 'accRegister': case 'accLogin': {
      const ids = (Array.isArray(d.pairs) ? d.pairs.slice(0, 30) : []).map(p => digits(p && p.orderId)).filter(x => x.length >= 5);
      return { Settings: true, Readers: ['phone = $1', [phone]], ReaderSessions: ['false', []],
        Orders: [`${DIG} ${IN(1)} or ("readerId" <> '' and "readerId" in (select id from nl_readers where phone = $2))`, [J(ids), phone]] };
    }
    case 'staffReaders': {
      const q = String(d.q || '').trim().slice(0, 60), g = digits(q), like = q.toLowerCase().replace(/[\\%_]/g, '\\$&');
      return { ...staff, Readers: g.length >= 4 ? ['position($1 in phone) > 0 or position($2 in phone) > 0', [g, g.replace(/^8/, '+7')], 'order by name limit 20'] : ['lower(name) like $1', ['%' + like + '%'], 'order by name limit 20'] };
    }
    case 'staffReaderCode':
      return { ...staff, Readers: ['id = $1', [String(d.id || '')]] };
    case 'login':
      return { Settings: true, Users: true };
    case 'readerOrders': case 'readerNotifications': case 'readerMarkRead': case 'readerHide':
    case 'readerSelect': case 'readerConfirm': {
      const pairs = Array.isArray(d.pairs) ? d.pairs.slice(0, 30) : [d];
      const ids = pairs.map(p => digits(p && p.orderId)).filter(x => x.length >= 5);
      const o = byOrder(ids);
      if (['readerNotifications', 'readerMarkRead', 'readerHide'].includes(action)) {
        return { Settings: true, Orders: o.Orders, Notifications: [`audience = 'reader' and ${o.sub}`, [J(ids)]] };
      }
      return { Settings: true, Orders: o.Orders, Requests: o.Requests, Offers: o.Offers, ...(action === 'readerConfirm' ? withHeld(o) : {}) };
    }
    case 'dashboard': {
      const w = `status in ('new','processing','awaiting_choice','confirmed','ready','issued')
        or nullif("updatedAt", '')::numeric > $1 or (${toShelf})`;
      const from = [now - 121 * DAY];
      return { ...staff, Orders: [w, from], Requests: [`"orderId" in (select id from nl_orders where ${w})`, from],
        Offers: [`"orderId" in (select id from nl_orders where ${toShelf})`, []] };
    }
    case 'getOrder': case 'saveOffers': case 'transition': case 'returnItems': {
      const ids = [digits(d.orderId)].filter(x => x.length >= 5), o = byOrder(ids);
      return { ...staff, ...withHeld(o), ...owners(`${DIG} ${IN(1)}`, [J(ids)]), Log: [o.sub, [J(ids)]] };
    }
    case 'tonight': {
      const w = `"visitDate" >= $1 and status in ('confirmed','ready','issued')`, p = [isoDay(now - 2 * DAY)];
      return { ...staff, Orders: [w, p], Offers: [`"orderId" in (select id from nl_orders where ${w})`, p] };
    }
    case 'returnList': case 'markReturned': {
      const w = `status = 'issued' or (${toShelf})`;
      return { ...staff, Orders: [w, []], ...owners(`status = 'issued'`, []), Offers: [`"orderId" in (select id from nl_orders where ${w})`, []] };
    }
    case 'staffNotifications': case 'staffMarkRead': case 'staffHide':
      return { ...staff, Notifications: [`audience = 'staff'`, [], `order by nullif("createdAt", '')::numeric desc limit 300`] };
    case 'log': {
      const f = logFilter(d);
      return { ...staff, Log: [f.where, f.params, 'order by seq desc limit 20000'] };
    }
    case 'runTick':
      return { ...staff, ...plan('__tick', d, token, now), Users: true };
    case '__tick':
      return { Settings: true, Orders: [`status in ('new','processing','awaiting_choice','confirmed','ready','issued')`, []],
        Sessions: [`token = $1 or nullif("expiresAt", '')::numeric < $2`, [token || '', now]] };
    case '__setup':
      return { Settings: true, Users: true };
    default:
      return staff;
  }
}

function logFilter(d) {
  const w = ['true'], params = [], add = (sql, v) => { params.push(v); w.push(sql.replaceAll('?', '$' + params.length)); };
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  if (s(d.from, 10)) add('left(time, 10) >= ?', s(d.from, 10));
  if (s(d.to, 10)) add('left(time, 10) <= ?', s(d.to, 10));
  if (s(d.actor, 120)) add('actor = ?', s(d.actor, 120));
  if (s(d.status, 30)) add('("fromStatus" = ? or "toStatus" = ?)', s(d.status, 30));
  if (digits(d.orderId)) add(`position(? in regexp_replace("orderId", '[^0-9]', '', 'g')) > 0`, digits(d.orderId));
  return { where: w.join(' and '), params };
}

async function load(q, wanted) {
  const data = {};
  for (const n of Object.keys(wanted)) {
    const [where, params, tail] = wanted[n] === true ? ['true', [], ''] : wanted[n];
    const rows = await q(`select ${NL_SCHEMA[n].map(Q).join(',')} from ${T(n)} where ${where} ${tail || (n === 'Log' ? 'order by seq' : '')}`, params);
    data[n] = rows.map(r => {
      const o = {}; NL_SCHEMA[n].forEach(c => { o[c] = r[c] == null ? '' : String(r[c]); }); return o;
    });
  }
  return data;
}

function memoryDB(data, ops) {
  /* Жүктелмеген кестені оқу — plan() қатесі. Үнсіз бос тізім қайтарудан гөрі қате шығарған дұрыс. */
  const rows = n => { if (!data[n]) throw new Error('table not loaded: ' + n); return data[n]; };
  const norm = (n, o) => { const r = {}; NL_SCHEMA[n].forEach(k => { r[k] = o[k] == null ? '' : String(o[k]); }); return r; };
  return {
    read: n => rows(n).map(o => ({ ...o })),
    append(n, o) { this.appendMany(n, [o]); },
    appendMany(n, arr) {
      const list = arr.map(o => norm(n, o));
      if (data[n]) list.forEach(r => data[n].push(r));
      ops.push({ op: 'insert', n, list });
    },
    update(n, key, val, patch) {
      const r = rows(n).find(x => String(x[key]) === String(val));
      if (!r) return false;
      const p = {}; for (const k in patch) { r[k] = String(patch[k] == null ? '' : patch[k]); p[k] = r[k]; }
      ops.push({ op: 'update', n, key, val: String(val), p });
      return true;
    },
    updateMany(n, key, patches) {
      for (const val of Object.keys(patches)) this.update(n, key, val, patches[val]);
    },
    removeWhere(n, key, val) {
      if (n === 'Log') throw new Error('log is append-only');
      if (data[n]) data[n] = data[n].filter(r => String(r[key]) !== String(val));
      ops.push({ op: 'delete', n, key, val: String(val) });
    }
  };
}

async function insertRows(q, table, cols, list, tail) {
  const size = Math.floor(30000 / cols.length);
  for (let i = 0; i < list.length; i += size) {
    const params = [], values = [];
    list.slice(i, i + size).forEach(r => { values.push('(' + cols.map(c => { params.push(r[c]); return '$' + params.length; }).join(',') + ')'); });
    await q(`insert into ${table} (${cols.map(Q).join(',')}) values ${values.join(',')} ${tail || ''}`, params);
  }
}

/* out берілсе, жаңа хабарламалар транзакция біткен соң push арқылы жіберілу үшін соған жиналады */
async function flush(q, ops, out) {
  for (const o of ops) {
    if (out && o.op === 'insert' && o.n === 'Notifications') out.push(...o.list);
    const t = T(o.n);
    if (o.op === 'insert') {
      await insertRows(q, t, NL_SCHEMA[o.n], o.list);
    } else if (o.op === 'update') {
      const ks = Object.keys(o.p);
      if (!ks.length) continue;
      const params = ks.map(k => o.p[k]).concat([o.val]);
      await q(`update ${t} set ${ks.map((k, i) => Q(k) + '=$' + (i + 1)).join(',')} where ${Q(o.key)}=$${params.length}`, params);
    } else if (o.op === 'delete') {
      await q(`delete from ${t} where ${Q(o.key)}=$1`, [o.val]);
    }
  }
}

/* ---------- Әрекет санын шектеу ---------- */
async function rateState(q, key, now) {
  const r = (await q('select n, "resetAt" from nl_rate where key = $1', [key]))[0];
  return r && Number(r.resetAt) > now ? { n: Number(r.n), resetAt: Number(r.resetAt) } : { n: 0, resetAt: 0 };
}
/* Санауышқа by қосып, жаңа мәнін қайтарады. Жол транзакция соңына дейін құлыпталады, сондықтан
   бір мезетте жіберілген жүздеген әрекет те дәл саналады. */
async function rateHit(q, key, rule, now, by) {
  const r = (await q(`insert into nl_rate as x (key, "resetAt", n) values ($1, $2, $3)
    on conflict (key) do update set n = case when x."resetAt" <= $4 then excluded.n else x.n + excluded.n end,
      "resetAt" = case when x."resetAt" <= $4 then excluded."resetAt" else x."resetAt" end
    returning n, "resetAt"`, [key, now + rule.ms, by, now]))[0];
  return { n: Number(r.n), resetAt: Number(r.resetAt) };
}
const blocked = (st, now) => ({ ok: false, error: 'too_many_requests', params: { min: Math.max(1, Math.ceil((st.resetAt - now) / MIN)) } });

/**
 * tx(fn): транзакция ашып, fn(q) шақырады; q(text, params) → жолдар массиві.
 * env: { cronSecret, site, fetch, sha256, kdf, uuid, gzip, storage: { put, list, sign, remove },
 *        images: { put, sign, remove }, later(promise), afterSchema? }
 */
export function createHandler({ tx, env }) {
  const fail = (error, params) => ({ ok: false, error, params: params || {} });
  const rk = (kind, v) => kind + ':' + env.sha256(env.cronSecret + '|' + kind + '|' + v).slice(0, 40);
  const lock = q => q('select pg_advisory_xact_lock(424242)', []);

  function makeCore(data, ops, extra) {
    return createCore({ now: () => Date.now(), db: memoryDB(data, ops), lock: fn => fn(),
      sha256: env.sha256, kdf: env.kdf, uuid: env.uuid, ...extra });
  }

  /* Қызметкер әрекеті: рұқсатты тексеріп, fn-ді сол транзакцияда орындайды */
  function asStaff(req, adminOnly, fn) {
    return tx(async q => {
      const ops = [], token = String(req.token || '');
      const core = makeCore(await load(q, plan('me', {}, token, Date.now())), ops, {});
      let u;
      try { u = core.staff(token, adminOnly); } catch (e) { if (e && e.code) return fail(e.code, e.params); throw e; }
      const res = await fn(q, u, core);
      if (res.ok) await flush(q, ops);
      return res;
    });
  }

  async function run(q, req, extra) {
    const action = String(req.action || ''), d = req.data || {}, token = String(req.token || ''), now = Date.now();
    if (NL_WRITE_ACTIONS.includes(action)) await lock(q);
    const data = await load(q, plan(action, d, token, now, d.acc ? env.sha256(String(d.acc)) : ''));
    const ops = [];
    const result = makeCore(data, ops, extra || {}).handle({ action, data: d, token });
    if (result.detail) { console.error(action, result.detail); delete result.detail; }
    if (result.ok) await flush(q, ops, req.out);
    return { result, data };
  }

  /* ---------- Оқырман мен кіру: шектеулермен ---------- */
  async function login(req, ip) {
    const name = String((req.data || {}).login || '').trim().toLowerCase().slice(0, 40), now = Date.now();
    const keys = [[rk('loginUser', name + '|' + ip), LIMITS.loginUser], [rk('loginIp', ip), LIMITS.loginIp], [rk('loginAll', name), LIMITS.loginAll]];
    return tx(async q => {
      /* Алдын ала санаймыз: параллель әрекеттер кезекке тұрады. Сәтті кірсе, саны қайтарылады. */
      for (const [k, rule] of keys) {
        const st = await rateHit(q, k, rule, now, 1);
        if (st.n > rule.max) return blocked(st, now);
      }
      const { result } = await run(q, req);
      if (result.ok) {
        await q('delete from nl_rate where key = $1', [keys[0][0]]);
        await q('update nl_rate set n = greatest(n - 1, 0) where key in ($1, $2)', [keys[1][0], keys[2][0]]);
      }
      return result;
    });
  }

  async function createOrder(req, ip) {
    const ticket = String((req.data || {}).ticket || '').trim().toLowerCase().slice(0, 24), now = Date.now();
    const keys = [[rk('orderTicket', ticket), LIMITS.orderTicket], [rk('orderIp', ip), LIMITS.orderIp]];
    return tx(async q => {
      for (const [k, rule] of keys) {
        const st = await rateState(q, k, now);
        if (st.n >= rule.max) return blocked(st, now);
      }
      const { result } = await run(q, req);
      if (result.ok) for (const [k, rule] of keys) await rateHit(q, k, rule, now, 1);
      return result;
    });
  }

  async function reader(req, ip) {
    const k = rk('lookupIp', ip), now = Date.now(), d = req.data || {};
    return tx(async q => {
      const before = await rateState(q, k, now);
      if (before.n >= LIMITS.lookupIp.max) return blocked(before, now);
      const push = req.action === 'readerPush';
      const { result, data } = await run(q, push ? { ...req, action: 'readerOrders' } : req);
      const pairs = Array.isArray(d.pairs) ? d.pairs.slice(0, 30) : [d];
      const wrong = pairs.filter(p => !data.Orders.some(o => digits(o.id) === digits(p && p.orderId) &&
        o.ticket.toLowerCase() === String((p && p.ticket) || '').trim().toLowerCase())).length;
      if (wrong) {
        const st = await rateHit(q, k, LIMITS.lookupIp, now, wrong);
        if (st.n > LIMITS.lookupIp.max) return blocked(st, now);
      }
      if (push && result.ok) {
        /* Тіркелген оқырманның құрылғысы оның барлық тапсырысы бойынша хабар алады */
        const own = d.acc ? await q('select "readerId" as id from nl_readersessions where token = $1 and "expiresAt"::numeric > $2', [env.sha256(String(d.acc)), now]) : [];
        return await subscribe(q, d, result.data.orders.map(o => 'order:' + o.id).concat(own.map(x => 'reader:' + x.id)));
      }
      return result;
    });
  }

  /* ---------- Тіркелген оқырман: шектеулермен ---------- */
  async function accountAction(req, ip) {
    const now = Date.now(), a = req.action, d = req.data;
    return tx(async q => {
      if (a === 'accLogin') {
        const keys = [[rk('accPhone', NLPhone(d.phone)), LIMITS.accPhone], [rk('accIp', ip), LIMITS.accIp]];
        for (const [k, rule] of keys) { const st = await rateHit(q, k, rule, now, 1); if (st.n > rule.max) return blocked(st, now); }
        const { result, data } = await run(q, req);
        if (result.ok) {
          for (const [k] of keys) await q('update nl_rate set n = greatest(n - 1, 0) where key = $1', [k]);
          if (data.ReaderSessions.length === 1) await q(`delete from nl_push where target = $1 and not exists
            (select 1 from nl_readersessions where "readerId" = $2 and token <> $3)`, ['reader:' + result.data.account.id, result.data.account.id, data.ReaderSessions[0].token]);
        }
        return result;
      }
      if (a === 'accRegister') {
        const st = await rateHit(q, rk('registerIp', ip), LIMITS.registerIp, now, 1);
        if (st.n > LIMITS.registerIp.max) return blocked(st, now);
      }
      const own = a === 'accDelete' ? await q('select "readerId" as id from nl_readersessions where token = $1', [env.sha256(String(d.acc || ''))]) : [];
      const { result } = await run(q, req);
      if (result.ok && own.length) await q('delete from nl_push where target = $1', ['reader:' + own[0].id]);
      return result;
    });
  }

  /* ---------- Скриндер: кітапханашы өз каталогынан түсірген сурет ---------- */
  async function offerImage(req) {
    const who = await asStaff(req, false, async () => ({ ok: true }));
    if (!who.ok) return who;
    let bytes;
    try { bytes = unb64u(String((req.data || {}).jpeg || '')); } catch { return fail('image_bad'); }
    if (bytes.length > IMAGE_MAX) return fail('image_big');
    if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return fail('image_bad');
    const dg = digits(req.data.orderId), name = dg + '/' + env.uuid() + '.jpg';
    const r = await asStaff(req, false, async q => {
      const o = (await q(`select id, status from nl_orders where ${DIG} = $1`, [dg]))[0];
      if (!o || dg.length < 5) return fail('order_not_found');
      if (!['new', 'processing', 'awaiting_choice'].includes(o.status)) return fail('bad_status');
      await q('insert into nl_images (name, "orderId", "createdAt") values ($1, $2, $3)', [name, o.id, Date.now()]);
      return { ok: true };
    });
    if (!r.ok) return r;
    await env.images.put(name, bytes);
    return { ok: true, data: { image: name, imageUrl: (await env.images.sign([name], 3600))[name] || '' } };
  }
  /* Суретке уақытша сілтеме қосамыз: файлдың өзі сырттан ашылмайды */
  async function withImages(result) {
    const d = result.ok && result.data, views = !d ? [] : Array.isArray(d.orders) ? d.orders : [d];
    const offers = views.flatMap(v => (Array.isArray(v.offers) ? v.offers : [])).filter(f => f.image);
    if (!offers.length) return result;
    try {
      const urls = await env.images.sign([...new Set(offers.map(f => f.image))], 3600);
      offers.forEach(f => { f.imageUrl = urls[f.image] || ''; });
    } catch (e) { console.error('images', e); }
    return result;
  }
  /* Керексіз скриндер мен жабылған тапсырыстардың жазылымдарын тазалау */
  async function cleanup() {
    const now = Date.now(), closed = `o.status in ('completed','cancelled','returned_to_shelf') and nullif(o."updatedAt", '')::numeric < $1`;
    const names = await tx(async q => {
      await q(`delete from nl_push p using nl_orders o where p.target = 'order:' || o.id and ${closed}`, [now - 7 * DAY]);
      return (await q(`select name from nl_images i where ("createdAt" < $2 and not exists (select 1 from nl_offers f where f.image = i.name))
        or exists (select 1 from nl_orders o where o.id = i."orderId" and ${closed}) limit 500`, [now - IMAGE_KEEP, now - DAY])).map(r => r.name);
    });
    if (!names.length) return;
    await env.images.remove(names);
    await tx(async q => {
      await q(`update nl_offers set image = '' where image ${IN(1)}`, [J(names)]);
      await q(`delete from nl_images where name ${IN(1)}`, [J(names)]);
    });
  }

  /* ---------- Push-хабарлама ---------- */
  async function subscribe(q, d, targets) {
    const s = d.sub || {}, k = s.keys || {}, lang = ['kk', 'ru', 'en'].includes(d.lang) ? d.lang : 'kk';
    let ok = endpointOk(s.endpoint);
    try { ok = ok && unb64u(k.p256dh).length === 65 && unb64u(k.p256dh)[0] === 4 && unb64u(k.auth).length === 16; } catch { ok = false; }
    if (!ok) return fail('push_bad');
    for (const t of targets) {
      await q(`insert into nl_push (endpoint, target, p256dh, auth, lang, "createdAt") values ($1, $2, $3, $4, $5, $6)
        on conflict (endpoint, target) do update set p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, "createdAt" = excluded."createdAt"`,
        [s.endpoint, t, k.p256dh, k.auth, lang, Date.now()]);
      await q(`delete from nl_push where target = $1 and endpoint not in
        (select endpoint from nl_push where target = $1 order by "createdAt" desc, endpoint limit ${PUSH_PER_TARGET})`, [t]);
    }
    return { ok: true, data: { count: targets.length } };
  }
  const push = {
    staffPush: req => asStaff(req, false, (q, u) => subscribe(q, req.data, ['user:' + u.id])),
    /* Endpoint — болжауға келмейтін ұзын мекенжай, сондықтан оны білген құрылғы ғана өшіре алады */
    pushOff: req => tx(async q => {
      await q(`delete from nl_push where endpoint = $1 and target like $2`, [String(req.data.endpoint || ''), req.data.scope === 'staff' ? 'user:%' : 'order:%']);
      if (req.data.scope !== 'staff') await q(`delete from nl_push where endpoint = $1 and target like 'reader:%'`, [String(req.data.endpoint || '')]);
      return { ok: true, data: { ok: true } };
    })
  };
  async function deliver(S, s, message) {
    const body = await encrypt(J(message), s.p256dh, s.auth);
    return env.fetch(s.endpoint, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000), headers: {
      'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: message.key === 'n_return_soon' ? '3600' : '43200', Urgency: 'high',
      Authorization: await vapidHeader(s.endpoint, { publicKey: S.vapidPublic, privateKey: S.vapidPrivate }, env.site, Date.now()) } });
  }
  /* Орнатудан кейінгі тексеріс (scripts/check-live.mjs): скрин қоймасы мен push. Тапсырыстарға тимейді */
  async function selfTest(d) {
    const name = 'selftest/' + env.uuid() + '.jpg', bytes = Uint8Array.from({ length: 200 }, (_, i) => (i * 7) % 256), out = {};
    await env.images.put(name, bytes);
    const url = (await env.images.sign([name], 60))[name];
    const got = url ? new Uint8Array(await (await env.fetch(url)).arrayBuffer()) : [];
    out.images = got.length === 200 && bytes.every((b, i) => b === got[i]);
    await env.images.remove([name]);
    if (d.sub && endpointOk(d.sub.endpoint)) {
      const S = {}; (await tx(q => q(`select key, value from nl_settings where key in ('vapidPublic', 'vapidPrivate')`, []))).forEach(r => { S[r.key] = r.value; });
      out.push = (await deliver(S, d.sub, { key: 'n_status', orderId: 'TEST', params: { to: 'ready' }, lang: 'kk' })).status;
    }
    return { ok: true, data: out };
  }
  async function sendPush(list) {
    const wanted = list.filter(pushWanted);
    if (!wanted.length) return;
    const { S, subs, owner } = await tx(async q => {
      const S = {}; (await q(`select key, value from nl_settings where key in ('vapidPublic', 'vapidPrivate', 'acceptEnd')`, [])).forEach(r => { S[r.key] = r.value; });
      const orders = [...new Set(wanted.filter(n => n.audience === 'reader').map(n => n.orderId))], owner = {};
      (await q(`select id, "readerId" from nl_orders where "readerId" <> '' and id ${IN(1)}`, [J(orders)])).forEach(o => { owner[o.id] = 'reader:' + o.readerId; });
      const subs = await q(`select * from nl_push where target ${IN(1)} or ($2 = '1' and target in (select 'user:' || id from nl_users where active = '1'))`,
        [J(orders.map(id => 'order:' + id).concat(Object.values(owner))), wanted.some(n => n.audience === 'staff') ? '1' : '0']);
      return { S, subs, owner };
    });
    if (!S.vapidPublic) return;
    /* Бір құрылғы тапсырыс бойынша да, тіркелгі бойынша да жазылса, хабар бір рет барады */
    const jobs = wanted.flatMap(n => [...new Map(subs.filter(s => (n.audience === 'staff' ? s.target.startsWith('user:')
      : s.target === 'order:' + n.orderId || s.target === owner[n.orderId])).map(s => [s.endpoint, { n, s }])).values()]);
    const dead = new Set();
    const one = async ({ n, s }) => {
      try {
        const res = await deliver(S, s, { scope: n.audience, key: n.key, orderId: n.orderId, params: { end: S.acceptEnd || '16:00', ...JSON.parse(n.params) }, lang: s.lang });
        if (res.status === 404 || res.status === 410) dead.add(s.endpoint);
        else if (!res.ok) console.error('push', new URL(s.endpoint).hostname, res.status, (await res.text()).slice(0, 200));
      } catch (e) { console.error('push', String(e)); }
    };
    for (let i = 0; i < jobs.length; i += 20) await Promise.all(jobs.slice(i, i + 20).map(one));
    if (dead.size) await tx(q => q(`delete from nl_push where endpoint ${IN(1)}`, [J([...dead])]));
  }

  /* ---------- Сақтық көшірме ---------- */
  async function makeBackup(actor) {
    const now = Date.now();
    try {
      const parts = await tx(async q => {
        await q('set transaction isolation level repeatable read', []);
        const out = [];
        for (const n of BACKUP_TABLES) {
          const r = await q(`select coalesce(json_agg(t), '[]'::json)::text as j from (select ${NL_SCHEMA[n].map(Q).join(',')}
            from ${T(n)} ${n === 'Log' ? 'order by seq' : ''}) t`, []);
          out.push(JSON.stringify(n) + ':' + r[0].j);
        }
        return out;
      });
      const name = 'nl-' + new Date(now + 5 * HOUR).toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json.gz';
      const bytes = await env.gzip(`{"format":"night-library-1","createdAt":${now},"tables":{${parts.join(',')}}}`);
      await env.storage.put(name, bytes);
      const files = (await env.storage.list()).map(f => f.name).filter(x => /^nl-.*\.json\.gz$/.test(x)).sort().reverse();
      if (files.length > BACKUP_KEEP) await env.storage.remove(files.slice(BACKUP_KEEP));
      await mark({ lastBackupAt: now, lastBackupError: '' }, core => core.log(actor ? 'staff' : 'system', actor || 'system', '', 'backup', '', '', { file: name, bytes: bytes.length }));
      return { ok: true, data: { name, bytes: bytes.length } };
    } catch (e) {
      console.error('backup', e);
      await mark({ lastBackupError: String(now) });
      return fail('backup_failed');
    }
  }
  const mark = (values, fn) => tx(async q => {
    await lock(q);
    const ops = [], core = makeCore(await load(q, { Settings: true }), ops, {});
    core.loadSettings();
    for (const k in values) core.setSetting(k, values[k]);
    if (fn) fn(core);
    await flush(q, ops);
  });
  const backup = {
    backupList: async req => {
      const r = await asStaff(req, true, async (q, u, core) => {
        const S = core.loadSettings();
        return { ok: true, data: { lastAt: Number(S.lastBackupAt) || 0, failedAt: Number(S.lastBackupError) || 0 } };
      });
      if (!r.ok) return r;
      const files = (await env.storage.list()).filter(f => /^nl-.*\.json\.gz$/.test(f.name))
        .map(f => ({ name: f.name, bytes: f.bytes })).sort((a, b) => (a.name < b.name ? 1 : -1));
      return { ok: true, data: { ...r.data, files } };
    },
    backupNow: async req => {
      let name = '';
      const r = await asStaff(req, true, async (q, u) => { name = u.name; return { ok: true }; });
      return r.ok ? makeBackup(name) : r;
    },
    backupLink: async req => {
      const file = String((req.data || {}).name || '');
      if (!/^nl-[0-9-]+\.json\.gz$/.test(file)) return fail('not_found');
      const r = await asStaff(req, true, async (q, u, core) => { core.log('staff', u.name, '', 'backup_download', '', '', { file }); return { ok: true }; });
      return r.ok ? { ok: true, data: { url: await env.storage.sign(file, 60) } } : r;
    }
  };
  /* Көшірмеден қалпына келтіру: тек бос базаға (тапсырысы да, журналы да жоқ) */
  async function restore(b) {
    if (!b || b.format !== 'night-library-1' || !b.tables) return fail('restore_bad_file');
    return tx(async q => {
      await lock(q);
      const c = (await q('select (select count(*) from nl_orders) + (select count(*) from nl_log) as n', []))[0];
      if (Number(c.n)) return fail('restore_not_empty');
      const counts = {};
      for (const n of BACKUP_TABLES) {
        const rows = (b.tables[n] || []).map(r => { const o = {}; NL_SCHEMA[n].forEach(k => { o[k] = r[k] == null ? '' : String(r[k]); }); return o; });
        if (n !== 'Log') await q(`delete from ${T(n)}`, []);
        await insertRows(q, T(n), NL_SCHEMA[n], rows);
        counts[n] = rows.length;
      }
      return { ok: true, data: counts };
    });
  }

  return async function handle(input, headers) {
    input = input && typeof input === 'object' ? input : {};
    const out = [];
    const req = { action: input.action, token: input.token, data: input.data && typeof input.data === 'object' ? input.data : {}, out };
    const result = await route(req, headers);
    /* Хабарлар деректер сақталған соң ғана жіберіледі және жауапты кідіртпейді */
    if (result.ok && out.length) env.later(sendPush(out).catch(e => console.error('push', e)));
    return result;
  };

  async function route(req, headers) {
    const action = String(req.action || ''), h = headers || {}, ip = String(h.ip || '-');
    try {
      /* Ішкі әрекеттер: тек құпия кілтпен (pg_cron және бастапқы баптау) */
      if (action.startsWith('__')) {
        if (!env.cronSecret || h['x-cron-secret'] !== env.cronSecret) return fail('forbidden');
        if (action === '__tick') {
          return await tx(async q => {
            await lock(q);
            const ops = [], now = Date.now();
            const done = makeCore(await load(q, plan('__tick', {}, '', now)), ops, {}).tick();
            await flush(q, ops, req.out);
            await q('delete from nl_rate where "resetAt" < $1', [now]);
            return { ok: true, data: done };
          });
        }
        if (action === '__backup') {
          const r = await makeBackup('');
          await cleanup().catch(e => console.error('cleanup', e));
          return r;
        }
        if (action === '__selftest') return await selfTest(req.data);
        if (action === '__restore') return await restore(req.data);
        if (action === '__setup') {
          await tx(async q => { for (const s of schemaSQL()) await q(s, []); });
          if (env.afterSchema) await env.afterSchema(req.data);
          const fresh = await vapidKeys();
          return await tx(async q => {
            const ops = [], core = makeCore(await load(q, plan('__setup', {}, '', Date.now())), ops, {});
            /* Push кілті бір рет қана жасалады: ауысса, барлық құрылғы қайта жазылуы керек болады */
            if (!core.loadSettings().vapidPublic) { core.setSetting('vapidPublic', fresh.publicKey); core.setSetting('vapidPrivate', fresh.privateKey); }
            const created = core.ensureAdmin('admin', String(req.data.adminPassword || env.uuid()), req.data.name || 'Әкімші');
            await flush(q, ops);
            return { ok: true, data: { adminCreated: created } };
          });
        }
        return fail('unknown_action');
      }
      if (action === 'offerImage') return await offerImage(req);
      if (Object.hasOwn(push, action)) return await push[action](req);
      if (Object.hasOwn(backup, action)) return await backup[action](req);
      if (action === 'login') return await login(req, ip);
      if (action === 'createOrder') return await createOrder(req, ip);
      if (/^acc[A-Z]/.test(action)) return await accountAction(req, ip);
      if (/^reader/.test(action)) return await withImages(await reader(req, ip));
      return await withImages(await tx(async q => {
        const extra = {};
        if (action === 'log') {
          const f = logFilter(req.data);
          extra.logTotal = Number((await q(`select count(*) as n from nl_log where ${f.where}`, f.params))[0].n);
        }
        return (await run(q, req, extra)).result;
      }));
    } catch (e) {
      console.error(action, e);
      return fail('server_error');
    }
  }
}
