/*
 * Web Push: хабарды шифрлау (RFC 8291, aes128gcm) және сервер қолтаңбасы (VAPID, RFC 8292).
 * Тек WebCrypto қолданылады, сондықтан Deno мен Node-та бірдей жұмыс істейді.
 */
const enc = new TextEncoder();
export const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const concat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { out.set(x, i); i += x.length; }); return out; };

const jwk = (pub, d) => ({ kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ...(d ? { d } : {}), ext: true });

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

export async function vapidKeys() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { publicKey: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), privateKey: (await crypto.subtle.exportKey('jwk', k.privateKey)).d };
}

/* fixed — тек RFC үлгісімен тексеруге арналған { salt, publicKey, privateKey } */
export async function encrypt(text, p256dh, auth, fixed) {
  const ua = unb64u(p256dh), dh = { name: 'ECDH', namedCurve: 'P-256' };
  let as, priv;
  if (fixed) {
    as = unb64u(fixed.publicKey); priv = await crypto.subtle.importKey('jwk', jwk(as, fixed.privateKey), dh, false, ['deriveBits']);
  } else {
    const k = await crypto.subtle.generateKey(dh, true, ['deriveBits']);
    as = new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey)); priv = k.privateKey;
  }
  const salt = fixed ? unb64u(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const uaKey = await crypto.subtle.importKey('raw', ua, dh, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, priv, 256));
  const ikm = await hkdf(unb64u(auth), secret, concat(enc.encode('WebPush: info\0'), ua, as), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, body);
}

export async function vapidHeader(endpoint, keys, subject, now) {
  const part = o => b64u(enc.encode(JSON.stringify(o)));
  const data = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject });
  const key = await crypto.subtle.importKey('jwk', jwk(unb64u(keys.publicKey), keys.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(data));
  return `vapid t=${data}.${b64u(sig)}, k=${keys.publicKey}`;
}

/* Сервер тек белгілі push қызметтеріне ғана сұраныс жібереді: бөтен мекенжай қабылданбайды */
export function endpointOk(url) {
  let u; try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && String(url).length <= 1000 &&
    /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)$/.test(u.hostname);
}
