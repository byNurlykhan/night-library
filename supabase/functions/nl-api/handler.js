/*
 * Түнгі кітапхана — Supabase Edge Function өңдегіші.
 * Ортаға тәуелсіз: Deno-да (postgres.js) да, Node тестінде (PGlite) де жұмыс істейді.
 *
 * Әр сұраныс бір Postgres транзакциясы ішінде орындалады:
 *   1) жазу әрекеті болса, advisory lock алынады (екі оқырман бір кітапты бір сәтте брондай алмайды);
 *   2) керек кестелер жадқа жүктеледі;
 *   3) ортақ бизнес-логика (core.js) синхронды жұмыс істейді, өзгерістер журналға жиналады;
 *   4) өзгерістер сол транзакцияда SQL арқылы жазылады.
 * Уақыт тек сервер сағатымен (Date.now()) есептеледі.
 */
import { createCore, NL_SCHEMA, NL_WRITE_ACTIONS } from './core.js';

const T = name => 'nl_' + name.toLowerCase();
const Q = c => '"' + c + '"';
export const KEYS = { Settings: 'key', Users: 'id', Sessions: 'token', Orders: 'id', Requests: null, Offers: 'id',
  Catalog: 'id', Notifications: 'id', Log: null };

/* Кестелер, триггерлер, қауіпсіздік. Бірнеше рет іске қосуға болады. */
export function schemaSQL() {
  const out = [];
  for (const name of Object.keys(NL_SCHEMA)) {
    const cols = NL_SCHEMA[name].map(c => Q(c) + " text not null default ''");
    if (name === 'Log') cols.unshift('seq bigserial primary key');
    if (name === 'Requests') cols.push('primary key ("orderId", n)');
    else if (KEYS[name]) cols[NL_SCHEMA[name].indexOf(KEYS[name])] = Q(KEYS[name]) + ' text primary key';
    out.push(`create table if not exists ${T(name)} (${cols.join(', ')});`);
    /* RLS қосулы, бірақ саясат жоқ: деректерді тек сервер функциясы көреді, ашық API арқылы ешкім оқи алмайды */
    out.push(`alter table ${T(name)} enable row level security;`);
    out.push(`do $$ begin if exists (select 1 from pg_roles where rolname = 'anon') then
      execute 'revoke all on ${T(name)} from anon, authenticated'; end if; end $$;`);
  }
  out.push(`create index if not exists nl_offers_order on nl_offers ("orderId");`);
  out.push(`create index if not exists nl_notif_order on nl_notifications ("orderId");`);
  /* Журнал тек толығады: өзгертуге де, өшіруге де болмайды */
  out.push(`create or replace function nl_log_immutable() returns trigger language plpgsql as $$
    begin raise exception 'nl_log is append-only'; end $$;`);
  out.push(`drop trigger if exists nl_log_no_change on nl_log;`);
  out.push(`create trigger nl_log_no_change before update or delete on nl_log for each row execute function nl_log_immutable();`);
  out.push(`drop trigger if exists nl_log_no_truncate on nl_log;`);
  out.push(`create trigger nl_log_no_truncate before truncate on nl_log for each statement execute function nl_log_immutable();`);
  return out;
}

/* Қай әрекетке қай кестелер керек (status сияқты жиі шақырылатындар жеңіл болсын) */
function tablesFor(action) {
  if (action === 'status') return ['Settings'];
  const all = Object.keys(NL_SCHEMA).filter(n => n !== 'Log');
  if (['log', 'getOrder', 'saveOffers', 'transition'].includes(action)) all.push('Log');
  return all;
}

function memoryDB(data, ops) {
  const rows = n => (data[n] = data[n] || []);
  const norm = (n, o) => { const r = {}; NL_SCHEMA[n].forEach(k => { r[k] = o[k] == null ? '' : String(o[k]); }); return r; };
  return {
    read: n => rows(n).map(o => ({ ...o })),
    append(n, o) { this.appendMany(n, [o]); },
    appendMany(n, arr) {
      const list = arr.map(o => norm(n, o));
      list.forEach(r => rows(n).push(r));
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
      data[n] = rows(n).filter(r => String(r[key]) !== String(val));
      ops.push({ op: 'delete', n, key, val: String(val) });
    },
    replaceAll(n, arr) {
      if (n === 'Log') throw new Error('log is append-only');
      data[n] = [];
      ops.push({ op: 'deleteAll', n });
      this.appendMany(n, arr);
    }
  };
}

async function flush(q, ops) {
  for (const o of ops) {
    const t = T(o.n);
    if (o.op === 'insert') {
      const cols = NL_SCHEMA[o.n];
      for (let i = 0; i < o.list.length; i += 200) {
        const chunk = o.list.slice(i, i + 200), params = [], values = [];
        chunk.forEach(r => { values.push('(' + cols.map(c => { params.push(r[c]); return '$' + params.length; }).join(',') + ')'); });
        await q(`insert into ${t} (${cols.map(Q).join(',')}) values ${values.join(',')}`, params);
      }
    } else if (o.op === 'update') {
      const ks = Object.keys(o.p);
      if (!ks.length) continue;
      const params = ks.map(k => o.p[k]).concat([o.val]);
      await q(`update ${t} set ${ks.map((k, i) => Q(k) + '=$' + (i + 1)).join(',')} where ${Q(o.key)}=$${params.length}`, params);
    } else if (o.op === 'delete') {
      await q(`delete from ${t} where ${Q(o.key)}=$1`, [o.val]);
    } else if (o.op === 'deleteAll') {
      await q(`delete from ${t}`, []);
    }
  }
}

/* CSV оқу (Google Sheets экспорты үшін) */
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  text = text.replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(v => String(v).trim()));
}
function sheetCsvUrl(url) {
  const m = String(url).match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!m) throw new Error('bad sheet url');
  const gid = (String(url).match(/[#&?]gid=(\d+)/) || [])[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? '&gid=' + gid : ''}`;
}

/**
 * tx(fn): транзакция ашып, fn(q) шақырады; q(text, params) → жолдар массиві.
 * env: { cronSecret, fetch }
 */
export function createHandler({ tx, env }) {
  async function run(req, extra) {
    const action = String(req.action || '');
    return tx(async q => {
      if (NL_WRITE_ACTIONS.includes(action) || extra.tick || extra.setup) await q('select pg_advisory_xact_lock(424242)', []);
      const data = {};
      for (const n of (extra.tick || extra.setup ? Object.keys(NL_SCHEMA).filter(n => n !== 'Log') : tablesFor(action))) {
        const order = n === 'Log' ? ' order by seq' : '';
        data[n] = (await q(`select ${NL_SCHEMA[n].map(Q).join(',')} from ${T(n)}${order}`, [])).map(r => {
          const o = {}; NL_SCHEMA[n].forEach(c => { o[c] = r[c] == null ? '' : String(r[c]); }); return o;
        });
      }
      const ops = [];
      const host = {
        now: () => Date.now(), db: memoryDB(data, ops), lock: fn => fn(), sha256: env.sha256, uuid: env.uuid,
        importSheet: extra.sheetTable ? () => extra.sheetTable : undefined,
        fetchJson: extra.apiJson !== undefined ? () => extra.apiJson : undefined
      };
      const core = createCore(host);
      let result;
      if (extra.setup) {
        core.loadSettings();
        const created = core.ensureAdmin('admin', extra.setup.password, extra.setup.name || 'Әкімші');
        result = { ok: true, data: { adminCreated: created } };
      } else if (extra.tick) {
        result = { ok: true, data: core.tick() };
      } else {
        result = core.handle(req);
      }
      await flush(q, ops);
      return result;
    });
  }

  return async function handle(req, headers) {
    const action = String((req && req.action) || '');
    const secretOk = env.cronSecret && headers && headers['x-cron-secret'] === env.cronSecret;
    try {
      /* Ішкі әрекеттер: тек құпия кілтпен (pg_cron және бастапқы баптау) */
      if (action === '__tick') {
        if (!secretOk) return { ok: false, error: 'forbidden', params: {} };
        return await run(req, { tick: true });
      }
      if (action === '__setup') {
        if (!secretOk) return { ok: false, error: 'forbidden', params: {} };
        await tx(async q => { for (const s of schemaSQL()) await q(s, []); });
        if (env.afterSchema) await env.afterSchema(req.data || {});
        return await run(req, { setup: { password: String((req.data || {}).adminPassword || '') } });
      }
      if (action.startsWith('__')) return { ok: false, error: 'unknown_action', params: {} };

      const extra = {};
      /* Core синхронды болғандықтан, сыртқы деректер алдын ала алынады */
      if (action === 'catalogImportSheet') {
        try {
          const res = await env.fetch(sheetCsvUrl((req.data || {}).url));
          if (!res.ok) throw new Error('http ' + res.status);
          const text = await res.text();
          if (/^\s*</.test(text)) throw new Error('not csv');
          extra.sheetTable = parseCSV(text);
        } catch (e) { return { ok: false, error: 'sheet_access', params: {} }; }
      }
      if (action === 'catalogSearch') {
        const rows = await tx(async q => q(`select key, value from nl_settings where key in ('catalogMode','catalogApiUrl','catalogApiKey')`, []));
        const S = Object.fromEntries(rows.map(r => [r.key, r.value]));
        if (S.catalogMode === 'api' && S.catalogApiUrl) {
          const qtext = String((req.data || {}).q || '');
          const url = S.catalogApiUrl.replace('{q}', encodeURIComponent(qtext)).replace('{limit}', String(Math.min(Number((req.data || {}).limit) || 20, 50)));
          try {
            const res = await env.fetch(url, { headers: S.catalogApiKey ? { Authorization: 'Bearer ' + S.catalogApiKey } : {} });
            extra.apiJson = await res.json();
          } catch (e) { return { ok: false, error: 'catalog_api', params: {} }; }
        }
      }
      return await run(req, extra);
    } catch (e) {
      console.error(e);
      return { ok: false, error: 'server_error', params: {} };
    }
  };
}
