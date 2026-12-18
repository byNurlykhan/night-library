// Түнгі кітапхана — Supabase Edge Function (Deno).
// Барлық сұраныс осы бір функцияға келеді: POST { action, data, token }.
import postgres from 'npm:postgres@3.4.5';
import { createHash } from 'node:crypto';
import { createHandler } from './handler.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 4, idle_timeout: 20 });
const CRON_SECRET = Deno.env.get('NL_CRON_SECRET') || '';
const FUNCTION_URL = (Deno.env.get('SUPABASE_URL') || '') + '/functions/v1/nl-api';

const tx = (fn: (q: (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<unknown>) =>
  sql.begin((t) => fn((text, params) => t.unsafe(text, params as never[]) as unknown as Promise<Record<string, unknown>[]>));

const handle = createHandler({
  tx,
  env: {
    cronSecret: CRON_SECRET,
    fetch: (url: string, init?: RequestInit) => fetch(url, init),
    sha256: (s: string) => createHash('sha256').update(s, 'utf8').digest('hex'),
    uuid: () => crypto.randomUUID().replace(/-/g, ''),
    /* Бастапқы баптауда 5 минуттық pg_cron тапсырмасын орнатады */
    afterSchema: async () => {
      await sql.unsafe('create extension if not exists pg_cron');
      await sql.unsafe('create extension if not exists pg_net');
      await sql`select cron.unschedule(jobid) from cron.job where jobname = 'nl-tick'`;
      const body = JSON.stringify({ action: '__tick' });
      const headers = JSON.stringify({ 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET });
      const command = `select net.http_post(url := '${FUNCTION_URL}', headers := '${headers}'::jsonb, body := '${body}'::jsonb, timeout_milliseconds := 30000)`;
      await sql`select cron.schedule('nl-tick', '*/5 * * * *', ${command})`;
    }
  }
});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, x-cron-secret, authorization, apikey'
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  let body: Record<string, unknown> = { action: 'status' };
  if (req.method === 'POST') {
    try { body = JSON.parse(await req.text()); } catch { body = {}; }
  }
  const headers = { 'x-cron-secret': req.headers.get('x-cron-secret') || '' };
  const result = await handle(body, headers);
  return new Response(JSON.stringify(result), { headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
});
