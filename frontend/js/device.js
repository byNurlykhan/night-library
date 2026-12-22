/* Құрылғы мүмкіндіктері: push-хабарлама, QR-код (көрсету, сканерлеу, басып шығару), скрин дайындау */
(function () {
  'use strict';
  const NL = window.NL;
  const { h, t, icon, Store, API } = NL;

  /* ---------- Push-хабарлама ---------- */
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const serverKey = () => (API.lastStatus || {}).pushKey || '';
  const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const toB64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  const Push = {
    /* on | off | denied | ios (алдымен орнату керек) | none (браузер қолдамайды) */
    state(scope) {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isIOS() && !standalone() ? 'ios' : 'none';
      if (!serverKey()) return 'none';
      if (Notification.permission === 'denied') return 'denied';
      return Notification.permission === 'granted' && Store.get('push_' + scope, false) ? 'on' : 'off';
    },
    async subscription(create) {
      const reg = create ? await navigator.serviceWorker.ready : await navigator.serviceWorker.getRegistration();
      if (!reg) return null;
      let sub = await reg.pushManager.getSubscription();
      /* Сервер кілті ауысқан болса, ескі жазылым жарамсыз */
      if (sub && sub.options && sub.options.applicationServerKey && toB64(sub.options.applicationServerKey) !== serverKey()) { await sub.unsubscribe(); sub = null; }
      if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(serverKey()) });
      return sub;
    },
    async send(scope, sub) {
      const data = { sub: sub.toJSON(), lang: NL.getLang() };
      if (scope === 'staff') return API.call('staffPush', data);
      const pairs = Store.pairs();
      return pairs.length ? API.call('readerPush', Object.assign(data, { pairs })) : null;
    },
    async enable(scope) {
      if ((await Notification.requestPermission()) !== 'granted') throw new NL.ApiError('push_denied');
      let sub;
      try { sub = await Push.subscription(true); } catch (e) { console.warn(e); throw new NL.ApiError('push_failed'); }
      await Push.send(scope, sub);
      Store.set('push_' + scope, true);
    },
    /* Осы құрылғыдағы жазылымды сервермен сәйкестендіру: жаңа тапсырыс қосылғанда, тіл ауысқанда, сайт ашылғанда */
    async sync(scope) {
      if (Push.state(scope) !== 'on' || (scope === 'staff' && !NL.isStaff())) return;
      try { const sub = await Push.subscription(true); if (sub) await Push.send(scope, sub); } catch (e) { console.warn('push', e); }
    },
    /* Серверден өшіреді. keep: келесі тапсырыста қайта қосылады */
    async off(scope, keep) {
      if (!keep) Store.del('push_' + scope);
      try { const sub = await Push.subscription(false); if (sub) await API.call('pushOff', { endpoint: sub.endpoint, scope }); } catch (e) { console.warn('push', e); }
    }
  };
  NL.Push = Push;
  window.addEventListener('nl:lang', () => { Push.sync('reader'); Push.sync('staff'); });

  /* always=false болса, қосулы тұрғанда не қолдау болмаса ештеңе көрсетпейді */
  NL.pushCard = function (scope, always) {
    const box = h('div', { class: 'card pad stack-s' });
    function draw() {
      const st = Push.state(scope);
      box.hidden = !always && (st === 'on' || st === 'none');
      const act = (key, cls, fn) => h('button', { type: 'button', class: 'btn ' + cls, onclick: async e => {
        e.currentTarget.disabled = true;
        try { await fn(); } catch (err) { NL.toastErr(err); }
        draw();
      } }, icon('bell', 18), t(key));
      box.replaceChildren(h('h3', { class: 'card-title' }, icon('bell', 20), t('push.title')),
        h('p', { class: 'muted small' }, t(st === 'off' ? 'push.text.' + scope : 'push.state.' + st)));
      if (st === 'off') box.appendChild(h('div', null, act('push.enable', 'primary', async () => { await Push.enable(scope); NL.toast(t('push.enabled'), 'ok'); })));
      if (st === 'on') box.appendChild(h('div', null, act('push.disable', 'soft', () => Push.off(scope))));
      if (st === 'ios') box.appendChild(h('div', null, h('button', { type: 'button', class: 'btn primary', onclick: () => NL.install() }, icon('download', 18), t('profile.installBtn'))));
    }
    draw();
    return box;
  };

  /* Қашан алынды, қашан қайтарылды */
  NL.handTimes = o => h('div', { class: 'meta' },
    o.issuedAt ? h('span', null, NL.icon('clock', 16), t('hand.issuedAt', { at: NL.fmtDateTime(o.issuedAt) })) : null,
    o.returnedAt ? h('span', null, NL.icon('check', 16), t('hand.returnedAt', { at: NL.fmtDateTime(o.returnedAt) })) : null);

  /* ---------- QR-код ---------- */
  const loaded = {};
  const lib = src => loaded[src] || (loaded[src] = new Promise((res, rej) => {
    document.head.appendChild(h('script', { src, onload: res, onerror: () => { delete loaded[src]; rej(new NL.ApiError('network')); } }));
  }));
  NL.siteUrl = () => location.origin + location.pathname.replace(/index\.html$/, '');
  const digits = s => String(s || '').replace(/\D/g, '');
  /* Кодта тек тапсырыс нөмірі бар: билет те, аты-жөні де жоқ. Нөмірдің өзімен тапсырысты ашу мүмкін емес */
  NL.orderUrl = id => NL.siteUrl() + '#/q/' + digits(id);
  NL.qr = async function (text) {
    await lib('js/vendor/qrcode.js');
    const q = window.qrcode(0, 'M'); q.addData(text); q.make();
    const el = h('div', { class: 'qr', role: 'img', 'aria-label': t('qr.label') });
    el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
    return el;
  };
  NL.qrHolder = function (text) {
    const box = h('div', { class: 'qr-box' });
    NL.qr(text).then(el => box.replaceChildren(el)).catch(() => { box.hidden = true; });
    return box;
  };
  /* Сканерленген не қолмен терілген мәтіннен тапсырыс нөмірі */
  NL.orderFromCode = function (text, typed) {
    const m = String(text).match(/[#/]q\/(\d{9,12})\s*$/);
    if (m) return m[1];
    const d = digits(text);
    return typed && d.length >= 9 && d.length <= 12 ? d : null;
  };
  /* Камерадан QR оқу. Бет ауысқанда камера өзі өшеді */
  NL.scan = async function (video, onText) {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    let on = true;
    const stop = () => { on = false; stream.getTracks().forEach(x => x.stop()); video.srcObject = null; };
    NL.onLeave(stop);
    video.srcObject = stream;
    await video.play();
    let read;
    const native = 'BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats().catch(() => [])).indexOf('qr_code') >= 0;
    if (native) {
      const det = new window.BarcodeDetector({ formats: ['qr_code'] });
      read = async () => { const r = await det.detect(video); return r.length ? r[0].rawValue : ''; };
    } else {
      await lib('js/vendor/jsQR.js');
      const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
      read = async () => {
        const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
        cv.width = Math.round(video.videoWidth * k); cv.height = Math.round(video.videoHeight * k);
        if (!cv.width) return '';
        cx.drawImage(video, 0, 0, cv.width, cv.height);
        const r = window.jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
        return r ? r.data : '';
      };
    }
    (async () => {
      while (on) {
        const text = video.readyState >= 2 ? await read().catch(() => '') : '';
        if (on && text) onText(text);
        await new Promise(r => setTimeout(r, 180));
      }
    })();
    return stop;
  };

  /* Тек берілген бөлікті басып шығару */
  NL.print = function (node) {
    const area = h('div', { class: 'print-area' }, node);
    document.body.appendChild(area);
    document.documentElement.classList.add('printing');
    const done = () => { document.documentElement.classList.remove('printing'); area.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 60);
  };

  /* ---------- Скрин ---------- */
  /* Кез келген суретті шағын JPEG-ке айналдырады: тез жүктеледі, суреттің қосымша деректері (орны т.б.) қалмайды */
  NL.toJpeg = async function (file) {
    let img;
    try { img = await createImageBitmap(file); } catch (e) { throw new NL.ApiError('image_bad'); }
    for (const [side, quality] of [[1600, .86], [1600, .7], [1200, .7], [900, .6]]) {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const cv = h('canvas', { width: Math.max(1, Math.round(img.width * k)), height: Math.max(1, Math.round(img.height * k)) });
      const cx = cv.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
      cx.drawImage(img, 0, 0, cv.width, cv.height);
      const url = cv.toDataURL('image/jpeg', quality);
      if (url.length * .75 < 1100000) return url;
    }
    throw new NL.ApiError('image_big');
  };
  /* Кіші сурет, басса үлкейеді */
  NL.thumb = function (url) {
    if (!url) return null;
    return h('button', { type: 'button', class: 'thumb', 'aria-label': t('offer.openImage'), onclick: e => {
      e.preventDefault(); e.stopPropagation();
      NL.sheet(h('img', { src: url, alt: t('offer.image'), class: 'full-shot' }), { class: 'wide-sheet' });
    } }, h('img', { src: url, alt: t('offer.image'), loading: 'lazy' }));
  };
})();
