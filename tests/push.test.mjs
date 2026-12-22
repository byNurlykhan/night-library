// Push шифрлауы: RFC 8291 қосымшасындағы үлгімен байтына дейін салыстыру және VAPID қолтаңбасын тексеру
import { encrypt, vapidKeys, vapidHeader, b64u, unb64u } from '../supabase/functions/nl-api/push.js';
import { ok, done } from './env.mjs';
const body = await encrypt('When I grow up, I want to be a watermelon',
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
  { salt: 'DGv6ra1nlYgDCS1FRnbzlw', privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8' });
ok(b64u(body) === 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN', 'matches the RFC 8291 example');
const k = await vapidKeys(), h = await vapidHeader('https://fcm.googleapis.com/x', k, 'https://example.org/', Date.now());
const [, tok, key] = h.match(/^vapid t=(.+), k=(.+)$/), [a, b, sig] = tok.split('.');
const pub = await crypto.subtle.importKey('raw', unb64u(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64u(sig), new TextEncoder().encode(a + '.' + b)), 'VAPID signature is valid');
ok(JSON.parse(Buffer.from(unb64u(b)).toString()).aud === 'https://fcm.googleapis.com', 'audience is the push service');
done();
