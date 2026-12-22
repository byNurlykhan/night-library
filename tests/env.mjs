// Тест ортасы: PGlite (нақты Postgres) + жадтағы қойма
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { createHash, pbkdf2Sync, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createHandler } from '../supabase/functions/nl-api/handler.js';
export const sha256 = s => createHash('sha256').update(s, 'utf8').digest('hex');
export const files = new Map();
export const flags = { storageDown: false };
export const env = { cronSecret: 'sec', fetch: async () => { throw new Error('no network'); }, sha256,
  kdf: (s, p, n) => pbkdf2Sync(p, s, n, 32, 'sha256').toString('hex'),
  uuid: () => randomUUID().replace(/-/g, ''), gzip: async s => gzipSync(s),
  storage: { put: async (n, b) => { if (flags.storageDown) throw new Error('storage down'); files.set(n, b); },
    list: async () => [...files].map(([name, b]) => ({ name, bytes: b.length })),
    sign: async n => 'https://x/' + n, remove: async ns => ns.forEach(n => files.delete(n)) } };
export async function make() {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  const tx = fn => pg.transaction(async t => fn(async (text, params) => (await t.query(text, params)).rows));
  return { pg, tx, handle: createHandler({ tx, env }) };
}
let bad = 0;
export const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) bad++; };
export const done = () => { console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0); };
