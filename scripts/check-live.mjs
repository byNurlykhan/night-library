// Нақты серверді тексеру: скрин қоймасы және push-хабарлама (Mozilla push қызметіндегі уақытша сынақ құрылғысы арқылы).
// Тапсырыстарға тимейді. Іске қосу: node scripts/check-live.mjs <функция сілтемесі>
import { readFileSync } from 'node:fs';
import { b64u, unb64u } from '../supabase/functions/nl-api/push.js';
const url = process.argv[2];
const secret = readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/^NL_CRON_SECRET=(.+)$/m)[1].trim();
const call = async (action, data) => (await fetch(url, { method: 'POST', headers: { 'x-cron-secret': secret }, body: JSON.stringify({ action, data }) })).json();
setTimeout(() => { console.log('уақыт бітті: push келмеді'); process.exit(1); }, 40000);

const key = (await call('status')).data.pushKey, enc = new TextEncoder();
const me = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const pub = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info },
  await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
async function decrypt(b) {
  const salt = b.slice(0, 16), as = b.slice(21, 86), dh = { name: 'ECDH', namedCurve: 'P-256' };
  const secretBits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', as, dh, false, []) }, me.privateKey, 256));
  const ikm = await hkdf(auth, secretBits, new Uint8Array([...enc.encode('WebPush: info\0'), ...pub, ...as]), 32);
  const k = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  return new TextDecoder().decode((await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k, b.slice(86))).slice(0, -1));
}
const ws = new WebSocket('wss://push.services.mozilla.com/');
ws.onerror = e => { console.log('Mozilla push қызметіне қосылу мүмкін болмады', e.message || ''); process.exit(1); };
ws.onopen = () => ws.send(JSON.stringify({ messageType: 'hello', use_webpush: true, broadcasts: {} }));
ws.onmessage = async e => {
  const m = JSON.parse(e.data);
  if (m.messageType === 'hello') ws.send(JSON.stringify({ messageType: 'register', channelID: crypto.randomUUID(), key }));
  if (m.messageType === 'register') console.log('сервер жауабы:', JSON.stringify(await call('__selftest', { sub: { endpoint: m.pushEndpoint, p256dh: b64u(pub), auth: b64u(auth) } })));
  if (m.messageType === 'notification') {
    console.log('келген хабар:', await decrypt(unb64u(m.data)));
    ws.onerror = null;
    ws.send(JSON.stringify({ messageType: 'unregister', channelID: m.channelID })); ws.close();
    setTimeout(() => process.exit(0), 300);
  }
};
