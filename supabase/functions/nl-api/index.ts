// Түнгі кітапхана — Supabase Edge Function (Deno).
// Барлық сұраныс осы бір функцияға келеді: POST { action, data, token }.
import postgres from 'npm:postgres@3.4.5';
import { createHash, pbkdf2Sync } from 'node:crypto';
import { createHandler } from './handler.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 4, idle_timeout: 20 });
const CRON_SECRET = Deno.env.get('NL_CRON_SECRET') || '';
const BASE = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const FUNCTION_URL = BASE + '/functions/v1/nl-api';
const BUCKET = 'nl-backups', IMAGES = 'nl-images';
/* Push қызметтері сервер иесімен байланысатын мекенжай ретінде сайт сілтемесін алады */
const SITE = Deno.env.get('NL_SITE_URL') || 'https://bynurlykhan.github.io/night-library/';
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const tx = (fn: (q: (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<unknown>) =>
  sql.begin(async (t) => {
    await t.unsafe(`set local lock_timeout = '10s'`);
    return await fn((text, params) => t.unsafe(text, params as never[]) as unknown as Promise<Record<string, unknown>[]>);
  });

/* Көшірмелер жабық қоймада (Supabase Storage) жатады, сырттан ашылмайды */
async function store(method: string, path: string, body?: BodyInit, type = 'application/json') {
  const res = await fetch(`${BASE}/storage/v1/${path}`, {
    method, body, headers: { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY, 'Content-Type': type }
  });
  if (!res.ok) throw new Error(`storage ${method} ${path.split('?')[0]}: ${res.status} ${await res.text()}`);
  return await res.json();
}
const storage = {
  put: (name: string, bytes: Uint8Array) => store('POST', `object/${BUCKET}/${name}`, bytes as unknown as BodyInit, 'application/gzip'),
  list: async () => {
    const r = await store('POST', `object/list/${BUCKET}`, JSON.stringify({ prefix: '', limit: 200, sortBy: { column: 'name', order: 'desc' } }));
    return r.map((f: { name: string; metadata?: { size?: number } }) => ({ name: f.name, bytes: f.metadata?.size || 0 }));
  },
  sign: async (name: string, seconds: number) => {
    const r = await store('POST', `object/sign/${BUCKET}/${name}`, JSON.stringify({ expiresIn: seconds }));
    return `${BASE}/storage/v1${r.signedURL}&download=${name}`;
  },
  remove: (names: string[]) => store('DELETE', `object/${BUCKET}`, JSON.stringify({ prefixes: names }))
};

/* Скриндер де жабық қоймада: оқырман тек уақытша сілтеме алады */
const images = {
  put: (name: string, bytes: Uint8Array) => store('POST', `object/${IMAGES}/${name}`, bytes as unknown as BodyInit, 'image/jpeg'),
  sign: async (names: string[], seconds: number) => {
    const r = await store('POST', `object/sign/${IMAGES}`, JSON.stringify({ expiresIn: seconds, paths: names }));
    return Object.fromEntries(r.filter((x: { signedURL?: string }) => x.signedURL)
      .map((x: { path: string; signedURL: string }) => [x.path, `${BASE}/storage/v1${x.signedURL}`]));
  },
  remove: (names: string[]) => store('DELETE', `object/${IMAGES}`, JSON.stringify({ prefixes: names }))
};

const handle = createHandler({
  tx,
  env: {
    cronSecret: CRON_SECRET,
    fetch: (url: string, init?: RequestInit) => fetch(url, init),
    sha256: (s: string) => createHash('sha256').update(s, 'utf8').digest('hex'),
    kdf: (salt: string, pass: string, iterations: number) => pbkdf2Sync(pass, salt, iterations, 32, 'sha256').toString('hex'),
    uuid: () => crypto.randomUUID().replace(/-/g, ''),
    gzip: async (s: string) => new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()),
    storage, images, site: SITE,
    later: (p: Promise<unknown>) => EdgeRuntime.waitUntil(p),
    /* Бастапқы баптауда pg_cron тапсырмалары мен көшірме қоймасын орнатады */
    afterSchema: async () => {
      const buckets = await store('GET', 'bucket');
      for (const id of [BUCKET, IMAGES]) {
        if (!buckets.some((b: { id: string }) => b.id === id)) await store('POST', 'bucket', JSON.stringify({ id, name: id, public: false }));
      }
      await sql.unsafe('create extension if not exists pg_cron');
      await sql.unsafe('create extension if not exists pg_net');
      const headers = JSON.stringify({ 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET });
      /* pg_cron UTC бойынша жүреді: 22:00 UTC = Алматыда 03:00, түнгі сеанс біткен соң */
      for (const [name, when, action] of [['nl-tick', '*/5 * * * *', '__tick'], ['nl-backup', '0 22 * * *', '__backup']]) {
        const command = `select net.http_post(url := '${FUNCTION_URL}', headers := '${headers}'::jsonb, body := '${JSON.stringify({ action })}'::jsonb, timeout_milliseconds := 60000)`;
        await sql`select cron.schedule(${name}, ${when}, ${command})`;
      }
    }
  }
});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, x-cron-secret, authorization, apikey'
};
const MAX_BODY = 3_000_000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const secret = req.headers.get('x-cron-secret') || '';
  let body: Record<string, unknown> = { action: 'status' };
  if (req.method === 'POST') {
    try {
      if (Number(req.headers.get('content-length') || 0) > MAX_BODY && secret !== CRON_SECRET) throw new Error('too large');
      const text = await req.text();
      if (text.length > MAX_BODY && secret !== CRON_SECRET) throw new Error('too large');
      body = JSON.parse(text);
    } catch { body = {}; }
  }
  /* cf-connecting-ip мәнін Cloudflare өзі қояды, клиент оны өзгерте алмайды */
  const ip = req.headers.get('cf-connecting-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  const result = await handle(body, { 'x-cron-secret': secret, ip });
  return new Response(JSON.stringify(result), { headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
});
