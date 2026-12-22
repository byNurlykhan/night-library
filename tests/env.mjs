// Тест ортасы: PGlite (нақты Postgres) + жадтағы қойма
import { PGlite } from '@electric-sql/pglite';
import { createHash, pbkdf2Sync, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createHandler } from '../supabase/functions/nl-api/handler.js';
export const sha256 = s => createHash('sha256').update(s, 'utf8').digest('hex');
export const files = new Map();
export const images = new Map(), sent = [], jobs = [];
export const flags = { storageDown: false, pushStatus: 201 };
export const env = { cronSecret: 'sec', sha256, site: 'https://example.org/',
  /* Push қызметінің орнына: сұраныстарды жинап алады */
  fetch: async (url, o) => { sent.push({ url, ...o }); return { ok: flags.pushStatus < 300, status: flags.pushStatus, text: async () => '' }; },
  later: p => jobs.push(p),
  images: { put: async (n, b) => { images.set(n, b); }, remove: async ns => ns.forEach(n => images.delete(n)),
    sign: async ns => Object.fromEntries(ns.filter(n => images.has(n)).map(n => [n, 'data:image/jpeg;base64,' + Buffer.from(images.get(n)).toString('base64')])) },
  kdf: (s, p, n) => pbkdf2Sync(p, s, n, 32, 'sha256').toString('hex'),
  uuid: () => randomUUID().replace(/-/g, ''), gzip: async s => gzipSync(s),
  storage: { put: async (n, b) => { if (flags.storageDown) throw new Error('storage down'); files.set(n, b); },
    list: async () => [...files].map(([name, b]) => ({ name, bytes: b.length })),
    sign: async n => 'https://x/' + n, remove: async ns => ns.forEach(n => files.delete(n)) } };
export async function make() {
  const pg = await PGlite.create();
  const tx = fn => pg.transaction(async t => fn(async (text, params) => (await t.query(text, params)).rows));
  return { pg, tx, handle: createHandler({ tx, env }) };
}
let bad = 0;
export const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) bad++; };
export const done = () => { console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0); };
