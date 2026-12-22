// Сөздікті тексеру: үш тілде кілттер бірдей ме, кодтағы барлық кілт бар ма, артық кілт жоқ па
import { readFileSync, readdirSync } from 'node:fs';
const root = new URL('../frontend/', import.meta.url), read = f => readFileSync(new URL(f, root), 'utf8');
globalThis.window = globalThis; (0, eval)(read('js/dict.js'));
const D = globalThis.NL_DICT, kk = Object.keys(D.kk); let bad = 0;
const say = m => { console.log(m); bad++; };
for (const l of ['ru', 'en']) {
  kk.filter(k => !(k in D[l]) && !/_(one|few)$/.test(k)).forEach(k => say(`${l}: жоқ ${k}`));
  Object.keys(D[l]).filter(k => !(k in D.kk) && !/_(one|few)$/.test(k)).forEach(k => say(`kk: жоқ ${k}`));
}
const src = readdirSync(new URL('js/', root)).filter(f => f.endsWith('.js') && f !== 'dict.js').map(f => read('js/' + f)).join('\n') + read('sw.js');
const pre = [...src.matchAll(/'([a-z]+\.[A-Za-z0-9_.]*)' \+/g)].map(m => m[1]);
const lits = [...src.matchAll(/'([a-z]+(?:\.[A-Za-z0-9_]+)+\.?)'/g)].map(m => m[1]), groups = new Set(kk.map(k => k.split('.')[0]));
lits.filter(k => groups.has(k.split('.')[0]) && !pre.includes(k) && !(k in D.kk) && !(k + '_many' in D.kk) && !(k + 'Ask' in D.kk)).forEach(k => say('кодта бар, сөздікте жоқ: ' + k));
const dyn = pre.concat(['err.', 'action.', 'set.', 'status.', 'mon.', 'wd.', 'day.', 'act.', 'notif.']);
kk.filter(k => !lits.includes(k) && !lits.includes(k.replace(/_(one|few|many)$/, '')) && !dyn.some(p => k.startsWith(p))).forEach(k => console.log('қолданылмайды: ' + k));
console.log(bad ? bad + ' қате' : 'сөздік дұрыс'); process.exit(bad ? 1 : 0);
