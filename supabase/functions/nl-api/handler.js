/*
 * Түнгі кітапхана — Supabase Edge Function өңдегіші.
 * Ортаға тәуелсіз: Deno-да (postgres.js) да, Node тестінде (PGlite) де жұмыс істейді.
 *
 * Әр сұраныс бір Postgres транзакциясы ішінде орындалады:
 *   1) жазу әрекеті болса, advisory lock алынады (екі оқырман бір кітапты бір сәтте брондай алмайды);
 *   2) осы әрекетке керек жолдар ғана жадқа жүктеледі (plan);
 *   3) ортақ бизнес-логика (core.js) синхронды жұмыс істейді, өзгерістер тізімге жиналады;
 *   4) әрекет сәтті болса, өзгерістер сол транзакцияда SQL арқылы жазылады.
 * Қор (nl_catalog) жадқа толық жүктелмейді: іздеу мен импорт Postgres ішінде жүреді.
 * Уақыт тек сервер сағатымен (Date.now()) есептеледі.
 */
import { createCore, NL_SCHEMA, NL_WRITE_ACTIONS, NLCatalog } from './core.js';

const T = name => 'nl_' + name.toLowerCase();
const Q = c => '"' + c + '"';
export const KEYS = { Settings: 'key', Users: 'id', Sessions: 'token', Orders: 'id', Requests: null, Offers: 'id',
  Catalog: 'id', Notifications: 'id', Log: null };
const CAT = NL_SCHEMA.Catalog;
const CAT_DATA = CAT.filter(c => c !== 'id' && c !== 'reservedBy').concat(['search']);
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/* Шабуылдан қорғаныс шектері. Кітапхана Wi-Fi желісінде бәрінің IP мекенжайы ортақ болуы мүмкін,
   сондықтан IP бойынша шектер кең, ал нақты логин мен билет бойынша тар. */
export const LIMITS = {
  loginUser: { max: 5, ms: 15 * MIN },     // бір IP-ден бір логинге қате құпиясөз
  loginIp: { max: 30, ms: 15 * MIN },      // бір IP-ден барлық логинге қате құпиясөз
  loginAll: { max: 100, ms: HOUR },        // бір логинге барлық IP-ден қате құпиясөз
  orderTicket: { max: 5, ms: DAY },        // бір билеттен тапсырыс
  orderIp: { max: 40, ms: HOUR },          // бір IP-ден тапсырыс
  lookupIp: { max: 60, ms: 15 * MIN }      // бір IP-ден қате «нөмір + билет» жұбы
};
const BACKUP_KEEP = 30;
const BACKUP_TABLES = ['Settings', 'Users', 'Orders', 'Requests', 'Offers', 'Catalog', 'Notifications', 'Log'];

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
    lockDown(T(name));
  }
  /* Қорды іздеу: триграмма индексі бар дайын кілт */
  out.push(`do $$ begin if exists (select 1 from pg_namespace where nspname = 'extensions')
    then create extension if not exists pg_trgm with schema extensions;
    else create extension if not exists pg_trgm; end if; end $$;`);
  out.push(`alter table nl_catalog add column if not exists search text not null default '';`);
  out.push(`create index if not exists nl_catalog_search on nl_catalog using gin (search gin_trgm_ops);`);
  out.push(`create index if not exists nl_catalog_reserved on nl_catalog ("reservedBy") where "reservedBy" <> '';`);
  out.push(`create table if not exists nl_import ("importId" text not null, ${CAT.filter(c => c !== 'reservedBy')
    .map(c => Q(c) + " text not null default ''").join(', ')}, search text not null default '',
    "createdAt" bigint not null, primary key ("importId", id));`);
  lockDown('nl_import');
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
function plan(action, d, token, now) {
  const staff = { Settings: true, Users: true, Sessions: ['token = $1', [token]] };
  const byOrder = ids => {
    const sub = `"orderId" in (select id from nl_orders where ${DIG} ${IN(1)})`;
    return { Orders: [`${DIG} ${IN(1)}`, [J(ids)]], Requests: [sub, [J(ids)]], Offers: [sub, [J(ids)]], sub };
  };
  /* Брондалған кітаптар әрқашан аз, оларға осы тапсырыстың тізіміндегі кітаптар қосылады */
  const reserved = [`"reservedBy" <> ''`, []];
  const catalogOf = (ids, extra) => [`"reservedBy" <> '' or id ${IN(2)} or id in
    (select "catalogId" from nl_offers where "orderId" in (select id from nl_orders where ${DIG} ${IN(1)}))`, [J(ids), J(extra)]];
  const toShelf = `status = 'returned_to_shelf' and id in (select "orderId" from nl_offers where selected = '1' and returned <> '1')`;

  switch (action) {
    case 'status': case 'createOrder': case 'logout':
      return { Settings: true };
    case 'login':
      return { Settings: true, Users: true };
    case 'readerOrders': case 'readerNotifications': case 'readerMarkRead':
    case 'readerSelect': case 'readerConfirm': {
      const pairs = Array.isArray(d.pairs) ? d.pairs.slice(0, 30) : [d];
      const ids = pairs.map(p => digits(p && p.orderId)).filter(x => x.length >= 5);
      const o = byOrder(ids);
      if (action === 'readerNotifications' || action === 'readerMarkRead') {
        return { Settings: true, Orders: o.Orders, Notifications: [`audience = 'reader' and ${o.sub}`, [J(ids)]] };
      }
      const p = { Settings: true, Orders: o.Orders, Requests: o.Requests, Offers: o.Offers };
      if (action === 'readerConfirm') p.Catalog = catalogOf(ids, []);
      return p;
    }
    case 'dashboard': {
      const w = `status in ('new','processing','awaiting_choice','confirmed','ready','issued')
        or nullif("updatedAt", '')::numeric > $1 or (${toShelf})`;
      const from = [now - 121 * DAY];
      return { ...staff, Orders: [w, from], Requests: [`"orderId" in (select id from nl_orders where ${w})`, from],
        Offers: [`"orderId" in (select id from nl_orders where ${toShelf})`, []] };
    }
    case 'getOrder': case 'saveOffers': case 'transition': {
      const ids = [digits(d.orderId)].filter(x => x.length >= 5), o = byOrder(ids);
      const extra = (Array.isArray(d.offers) ? d.offers : []).slice(0, 60).map(f => String((f && f.catalogId) || '')).filter(Boolean);
      return { ...staff, Orders: o.Orders, Requests: o.Requests, Offers: o.Offers, Log: [o.sub, [J(ids)]], Catalog: catalogOf(ids, extra) };
    }
    case 'tonight': {
      const w = `"visitDate" >= $1 and status in ('confirmed','ready','issued')`, p = [isoDay(now - 2 * DAY)];
      return { ...staff, Orders: [w, p], Offers: [`"orderId" in (select id from nl_orders where ${w})`, p] };
    }
    case 'returnList': case 'markReturned':
      return { ...staff, Orders: [toShelf, []], Offers: [`"orderId" in (select id from nl_orders where ${toShelf})`, []], Catalog: reserved };
    case 'staffNotifications': case 'staffMarkRead':
      return { ...staff, Notifications: [`audience = 'staff'`, [], `order by nullif("createdAt", '')::numeric desc limit 300`] };
    case 'log': {
      const f = logFilter(d);
      return { ...staff, Log: [f.where, f.params, 'order by seq desc limit 20000'] };
    }
    case 'runTick':
      return { ...staff, ...plan('__tick', d, token, now), Users: true };
    case '__tick':
      return { Settings: true, Orders: [`status in ('new','processing','awaiting_choice','confirmed','ready','issued')`, []],
        Catalog: reserved, Sessions: [`token = $1 or nullif("expiresAt", '')::numeric < $2`, [token || '', now]] };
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

async function flush(q, ops) {
  for (const o of ops) {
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

/* ---------- Қорды Postgres ішінде іздеу ---------- */
async function searchCandidates(q, text) {
  const isbn = NLCatalog.isbnDigits(text), key = NLCatalog.key(String(text || '').slice(0, 200));
  const cols = CAT.map(Q).join(',');
  if (isbn.length >= 8 && !/[a-wyz]/.test(key)) {
    return q(`select ${cols} from nl_catalog where search like $1 limit 50`, ['%' + isbn + '%']);
  }
  const words = [...new Set(key.split(' ').filter(Boolean))].slice(0, 8);
  const long = words.filter(w => w.length >= 3);
  if (!words.length) return [];
  if (!long.length) {
    return q(`select ${cols} from nl_catalog where (' ' || search) like $1 limit 300`, ['% ' + words[0] + '%']);
  }
  /* Алдымен дәл сөздер: индекс арқылы өте тез. Аз табылса ғана қатеге төзімді іздеу қосылады. */
  const exact = await q(`select ${cols} from nl_catalog where ${long.map((_, i) => `search like $${i + 1}`).join(' and ')} limit 300`,
    long.map(w => '%' + w + '%'));
  if (exact.length >= 10) return exact;
  await q(`select set_config('pg_trgm.word_similarity_threshold', '0.3', true)`, []);
  const rank = long.map((_, i) => `word_similarity($${i + 1}, search)`).join(' + ');
  const any = long.map((_, i) => `$${i + 1} <% search`).join(' or ');
  const fuzzy = await q(`select ${cols} from nl_catalog where ${any} order by ${rank} desc, id limit 300`, long);
  const have = new Set(exact.map(r => r.id));
  return exact.concat(fuzzy.filter(r => !have.has(r.id)));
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

/* CSV оқу (Google Sheets экспорты сайтта бөлінеді, мұнда тек мекенжай тексеріледі) */
function sheetCsvUrl(url) {
  const m = String(url).match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!m) return null;
  const gid = (String(url).match(/[#&?]gid=(\d+)/) || [])[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? '&gid=' + gid : ''}`;
}

/**
 * tx(fn): транзакция ашып, fn(q) шақырады; q(text, params) → жолдар массиві.
 * env: { cronSecret, fetch, sha256, kdf, uuid, gzip, storage: { put, list, sign, remove }, afterSchema? }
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
    const data = await load(q, plan(action, d, token, now));
    const ops = [];
    const result = makeCore(data, ops, extra || {}).handle({ action, data: d, token });
    if (result.detail) { console.error(action, result.detail); delete result.detail; }
    if (result.ok) await flush(q, ops);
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
      const { result, data } = await run(q, req);
      const pairs = Array.isArray(d.pairs) ? d.pairs.slice(0, 30) : [d];
      const wrong = pairs.filter(p => !data.Orders.some(o => digits(o.id) === digits(p && p.orderId) &&
        o.ticket.toLowerCase() === String((p && p.ticket) || '').trim().toLowerCase())).length;
      if (wrong) {
        const st = await rateHit(q, k, LIMITS.lookupIp, now, wrong);
        if (st.n > LIMITS.lookupIp.max) return blocked(st, now);
      }
      return result;
    });
  }

  /* ---------- Қор ---------- */
  const catalog = {
    catalogSearch: req => tx(async q => {
      const token = String(req.token || ''), base = await load(q, plan('me', {}, token, Date.now()));
      base.Catalog = [];
      const probe = makeCore(base, [], {});
      try { probe.staff(token); } catch (e) { if (e && e.code) return fail(e.code, e.params); throw e; }
      (await searchCandidates(q, (req.data || {}).q)).forEach(r => base.Catalog.push(r));
      return makeCore(base, [], {}).handle({ action: 'catalogSearch', data: req.data || {}, token });
    }),
    catalogStats: req => asStaff(req, false, async q => {
      const c = (await q(`select count(*) as count, count(*) filter (where "reservedBy" <> '') as reserved from nl_catalog`, []))[0];
      return { ok: true, data: { count: Number(c.count), reserved: Number(c.reserved) } };
    }),
    /* Импорт үш қадаммен жүреді: бастау → бөліктер → аяқтау. Аяқталғанша қазіргі қор өзгермейді. */
    catalogImportStart: req => asStaff(req, false, async q => {
      await q('delete from nl_import where "createdAt" < $1', [Date.now() - DAY]);
      const m = (await q(`select max(substr(id, 2)::bigint) as m from nl_catalog where id ~ '^B[0-9]{6,12}$'`, []))[0];
      return { ok: true, data: { importId: env.uuid(), base: (req.data || {}).mode === 'append' ? Number(m.m || 0) : 0 } };
    }),
    catalogImportChunk: req => asStaff(req, false, async q => {
      const d = req.data || {}, table = d.table;
      if (!/^[0-9a-f]{32}$/.test(String(d.importId)) || !Array.isArray(table) || table.length > 2001) return fail('import_empty');
      const cut = (v, n) => String(v == null ? '' : v).replaceAll('\u0000', '').trim().slice(0, n), off = Math.max(0, Number(d.offset) || 0);
      const max = { title: 300, author: 200, year: 10, isbn: 20, language: 40, subject: 200, shelf: 80 };
      const mapped = NLCatalog.mapTable(table, d.aliases || {});
      if (!mapped.length && off === 0) return fail('import_no_columns');
      const seen = new Map();
      mapped.forEach((r, i) => {
        const o = { importId: String(d.importId), createdAt: Date.now(), id: cut(r.id, 60) || 'B' + String(off + i + 1).padStart(6, '0') };
        for (const k in max) o[k] = cut(r[k], max[k]);
        o.search = NLCatalog.searchKey(o);
        seen.set(o.id, o);
      });
      const cols = ['importId', 'id', ...CAT_DATA, 'createdAt'];
      await insertRows(q, 'nl_import', cols, [...seen.values()], `on conflict ("importId", id) do update set ${CAT_DATA.map(c => `${Q(c)} = excluded.${Q(c)}`).join(', ')}`);
      return { ok: true, data: { rows: mapped.length } };
    }),
    catalogImportFinish: req => asStaff(req, false, async (q, u, core) => {
      const d = req.data || {}, id = String(d.importId || ''), mode = d.mode === 'append' ? 'append' : 'replace';
      await lock(q);
      const n = Number((await q('select count(*) as n from nl_import where "importId" = $1', [id]))[0].n);
      if (!n) return fail('import_empty');
      /* Брондалған кітап жаңа файлда болмаса да қалады: оқырманның тапсырысы бұзылмайды */
      if (mode === 'replace') {
        await q(`delete from nl_catalog c where c."reservedBy" = '' and not exists
          (select 1 from nl_import i where i."importId" = $1 and i.id = c.id)`, [id]);
      }
      const cols = ['id', ...CAT_DATA].map(Q).join(',');
      await q(`insert into nl_catalog as c (${cols}) select ${cols} from nl_import where "importId" = $1
        on conflict (id) do update set ${CAT_DATA.map(c => `${Q(c)} = excluded.${Q(c)}`).join(', ')}
        where (${CAT_DATA.map(c => 'c.' + Q(c)).join(',')}) is distinct from (${CAT_DATA.map(c => 'excluded.' + Q(c)).join(',')})`, [id]);
      await q('delete from nl_import where "importId" = $1', [id]);
      core.log('staff', u.name, '', 'catalog_import', '', '', { rows: n, mode, source: d.source === 'sheets' ? 'sheets' : 'csv' });
      return { ok: true, data: { imported: n } };
    }),
    catalogSheet: async req => {
      const ok = await asStaff(req, false, async () => ({ ok: true }));
      if (!ok.ok) return ok;
      const url = sheetCsvUrl((req.data || {}).url);
      if (!url) return fail('sheet_access');
      try {
        const res = await env.fetch(url), text = res.ok ? await res.text() : '<';
        if (/^\s*</.test(text)) return fail('sheet_access');
        return { ok: true, data: { csv: text } };
      } catch (e) { return fail('sheet_access'); }
    }
  };

  /* ---------- Сақтық көшірме ---------- */
  async function makeBackup(actor) {
    const now = Date.now();
    try {
      const parts = await tx(async q => {
        await q('set transaction isolation level repeatable read', []);
        const out = [];
        for (const n of BACKUP_TABLES) {
          /* Қордың өзі кітапхананың файлында бар, сондықтан тек брондалған жолдары сақталады */
          const r = await q(`select coalesce(json_agg(t), '[]'::json)::text as j from (select ${NL_SCHEMA[n].map(Q).join(',')}
            from ${T(n)} ${n === 'Catalog' ? `where "reservedBy" <> ''` : ''} ${n === 'Log' ? 'order by seq' : ''}) t`, []);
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
        if (n === 'Catalog') {
          rows.forEach(r => { r.search = NLCatalog.searchKey(r); });
          await insertRows(q, 'nl_catalog', [...CAT, 'search'], rows, `on conflict (id) do update set "reservedBy" = excluded."reservedBy"`);
        } else {
          if (n !== 'Log') await q(`delete from ${T(n)}`, []);
          await insertRows(q, T(n), NL_SCHEMA[n], rows);
        }
        counts[n] = rows.length;
      }
      return { ok: true, data: counts };
    });
  }

  return async function handle(req, headers) {
    req = req && typeof req === 'object' ? req : {};
    if (!req.data || typeof req.data !== 'object') req.data = {};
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
            await flush(q, ops);
            await q('delete from nl_rate where "resetAt" < $1', [now]);
            return { ok: true, data: done };
          });
        }
        if (action === '__backup') return await makeBackup('');
        if (action === '__restore') return await restore(req.data);
        if (action === '__setup') {
          await tx(async q => { for (const s of schemaSQL()) await q(s, []); });
          await tx(async q => {
            /* Бұрын жүктелген қорға іздеу кілтін қосу */
            for (;;) {
              const rows = await q(`select id, title, author, isbn from nl_catalog where search = '' and title <> '' limit 2000`, []);
              if (!rows.length) break;
              for (const r of rows) await q('update nl_catalog set search = $1 where id = $2', [NLCatalog.searchKey(r) || '-', r.id]);
            }
            await q(`delete from nl_settings where key in ('catalogMode', 'catalogApiUrl', 'catalogApiKey')`, []);
          });
          if (env.afterSchema) await env.afterSchema(req.data);
          return await tx(async q => {
            const ops = [], core = makeCore(await load(q, plan('__setup', {}, '', Date.now())), ops, {});
            const created = core.ensureAdmin('admin', String(req.data.adminPassword || env.uuid()), req.data.name || 'Әкімші');
            await flush(q, ops);
            return { ok: true, data: { adminCreated: created } };
          });
        }
        return fail('unknown_action');
      }
      if (Object.hasOwn(catalog, action)) return await catalog[action](req);
      if (Object.hasOwn(backup, action)) return await backup[action](req);
      if (action === 'login') return await login(req, ip);
      if (action === 'createOrder') return await createOrder(req, ip);
      if (/^reader/.test(action)) return await reader(req, ip);
      return await tx(async q => {
        const extra = {};
        if (action === 'log') {
          const f = logFilter(req.data);
          extra.logTotal = Number((await q(`select count(*) as n from nl_log where ${f.where}`, f.params))[0].n);
        }
        return (await run(q, req, extra)).result;
      });
    } catch (e) {
      console.error(action, e);
      return fail('server_error');
    }
  };
}
