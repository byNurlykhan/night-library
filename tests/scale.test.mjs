// 200 000 жазбалық қор: импорт пен іздеу уақыты
import { make, ok, done } from './env.mjs';
const N = Number(process.env.ROWS || 200000);
const { pg, handle } = await make(), SEC = { 'x-cron-secret': 'sec' };
await handle({ action: '__setup', data: { adminPassword: 'admin12345' } }, SEC);
const tok = (await handle({ action: 'login', data: { login: 'admin', password: 'admin12345' } }, {})).data.token;
const call = (action, data) => handle({ action, data, token: tok }, {});
const w = 'тарих қазақ әдебиет ғылым физика химия роман әңгіме өлең жинақ дала қала теңіз аспан жұлдыз жол көш батыр хан сұлтан мектеп оқулық негіздері кіріспе экономика құқық медицина қоғам мәдениет өнер'.split(' ');
const sn = 'Ахметов Серіков Жұмабаев Нұрланов Оспанов Қалиев Иванов Петров Сидоров Ермеков Тілеуов Байжанов'.split(' ');
const pick = (a, i, k) => a[(i * k + (i >> 3) * 7) % a.length];
const row = i => [`K${i}`, `${pick(w, i, 7)} ${pick(w, i, 13)} ${pick(w, i, 29)} ${i % 977}`, pick(sn, i, 5), '2001', String(9786010000000 + i), 'kk', 'x', 'S' + i];
let t = performance.now();
const { importId } = (await call('catalogImportStart', { mode: 'replace' })).data; let worst = 0;
for (let i = 0; i < N; i += 2000) {
  const table = [['id', 'title', 'author', 'year', 'isbn', 'language', 'subject', 'shelf'], ...Array.from({ length: Math.min(2000, N - i) }, (_, k) => row(i + k))];
  if (i === N / 2) table[1] = ['RARE', 'Көшпенділер', 'Ілияс Есенберлин', '1976', '', 'kk', '', 'R1'];
  const a = performance.now(); const r = await call('catalogImportChunk', { importId, offset: i, table }); worst = Math.max(worst, performance.now() - a);
  if (!r.ok) ok(false, 'chunk ' + i + ' ' + r.error);
}
console.log('chunks', Math.round(performance.now() - t), 'ms, slowest', Math.round(worst), 'ms'); t = performance.now();
ok((await call('catalogImportFinish', { importId, mode: 'replace' })).data?.imported === N, 'imported ' + N);
console.log('finish', Math.round(performance.now() - t), 'ms');
await pg.query('analyze nl_catalog');
for (const [q, id] of [['Есенберлин', 'RARE'], ['кошпендилер', 'RARE'], ['Көшпенділр есенберлин', 'RARE'], [String(9786010000000 + N - 5), 'K' + (N - 5)], ['қазақ', null], [row(777)[1].split(' ').slice(0, 2).join(' '), null], ['Ахметов', null], ['Ахметав физка', null]]) {
  t = performance.now(); const r = await call('catalogSearch', { q, limit: 20 }); const ms = Math.round(performance.now() - t);
  ok(r.ok && r.data.items.length > 0 && (!id || r.data.items[0].id === id), `${q} → ${r.data?.items[0]?.title} (${ms} ms)`);
}
for (const a of ['dashboard', 'catalogStats']) { t = performance.now(); const r = await call(a, {}); ok(r.ok, `${a} ${Math.round(performance.now() - t)} ms`); }
done();
