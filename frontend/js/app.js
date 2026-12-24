/* Қосымша қаңқасы: маршруттар, жоғарғы панель, төменгі навигация, хабарлама тексеру, тақырып, PWA */
(function () {
  'use strict';
  const NL = window.NL;
  const { h, t, icon, Store, API } = NL;

  /* ---------- Тақырып (жарық / күңгірт) ---------- */
  function applyTheme() {
    const th = Store.get('theme', 'auto');
    document.documentElement.dataset.theme = th;
    const dark = th === 'dark' || (th === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name=theme-color]').setAttribute('content', dark ? '#0F1420' : '#F5F7FB');
  }
  NL.setTheme = th => { Store.set('theme', th); applyTheme(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  applyTheme();

  /* ---------- Таймерлер: бет ауысқанда өзі тоқтайды ---------- */
  let timers = [];
  NL.every = (ms, fn) => { const id = setInterval(fn, ms); timers.push(id); return id; };
  let leave = [];
  /* Беттен кеткенде орындалатын әрекет (мысалы, камераны өшіру) */
  NL.onLeave = fn => leave.push(fn);
  function clearTimers() { timers.forEach(clearInterval); timers = []; const l = leave; leave = []; l.forEach(fn => fn()); }

  /* ---------- Маршруттар ---------- */
  const routes = [];
  NL.route = (pattern, view) => routes.push({ re: new RegExp('^' + pattern.replace(/:(\w+)/g, '([^/]+)') + '$'), view });
  NL.go = path => { if (location.hash === '#' + path) render(); else location.hash = path; };
  NL.refresh = () => render(true);

  const view = document.getElementById('view');
  const top = document.getElementById('top');
  const nav = document.getElementById('nav');
  let current = null;
  let renderSeq = 0;

  NL.isStaff = () => !!Store.get('token', '');
  NL.user = () => Store.get('user', null);

  async function render(soft) {
    const path = decodeURIComponent(location.hash.replace(/^#/, '')) || '/';
    let match = null, params = [];
    for (const r of routes) { const m = path.match(r.re); if (m) { match = r; params = m.slice(1); break; } }
    if (!match) { NL.go('/'); return; }
    const seq = ++renderSeq;
    clearTimers();
    if (!soft) {
      view.classList.add('leaving');
      view.replaceChildren(NL.spinner());
    }
    let page;
    try {
      page = await match.view(...params);
    } catch (e) {
      console.error(e);
      page = { title: t('err.title'), back: true, node: h('div', { class: 'card pad stack' }, h('p', null, NL.errText(e)),
        h('button', { class: 'btn primary', onclick: () => render() }, t('common.retry'))) };
    }
    if (seq !== renderSeq || !page) return;
    if (page.redirect) { NL.go(page.redirect); return; }
    current = page;
    drawTop(page);
    drawNav(page);
    view.replaceChildren(page.node);
    view.classList.remove('leaving');
    view.classList.remove('entering');
    void view.offsetWidth;
    view.classList.add('entering');
    if (!soft) { window.scrollTo(0, 0); document.getElementById('scroll').scrollTop = 0; }
    hideSplash();
    document.title = page.title ? page.title + ' · ' + t('app.name') : t('app.name');
    updateBell();
  }
  function hideSplash() {
    const s = document.getElementById('splash');
    if (!s) return;
    document.documentElement.classList.remove('boot');
    s.classList.add('gone');
    setTimeout(() => s.remove(), 250);
  }
  /* Жаңа нұсқа жүктелсе, келесі бетке өткенде қосылады: оқып не жазып отырған бет үзілмейді */
  let newVersion = false;
  window.addEventListener('hashchange', () => { if (newVersion) location.reload(); else render(); });
  window.addEventListener('nl:lang', () => { render(true); drawInstallCard(); });
  window.addEventListener('nl:logout', () => { if (location.hash.indexOf('#/staff') === 0 && location.hash !== '#/staff/login') NL.go('/staff/login'); });

  /* ---------- Жоғарғы панель ---------- */
  function langSwitch() {
    const cur = NL.getLang();
    return h('div', { class: 'lang', role: 'group', 'aria-label': t('profile.language') },
      ['kk', 'ru', 'en'].map(l => h('button', {
        class: l === cur ? 'on' : '', 'aria-pressed': String(l === cur), onclick: () => NL.setLang(l)
      }, t('lang.' + l))));
  }
  const bell = () => h('a', { class: 'circle-btn bell', href: NL.isStaffPage() ? '#/staff/notifications' : '#/notifications', 'aria-label': t('nav.notifications') },
    icon('bell', 22), h('i', { class: 'red-dot', id: 'bell-dot', hidden: true }));
  NL.isStaffPage = () => location.hash.indexOf('#/staff') === 0;

  function drawTop(page) {
    if (page.bare) { top.replaceChildren(); top.hidden = true; return; }
    top.hidden = false;
    if (page.home) {
      top.replaceChildren(
        h('a', { class: 'brand', href: page.kind === 'staff' ? '#/staff' : '#/' },
          h('img', { class: 'brand-mark', src: 'icons/logo-192.png', alt: '', width: 36, height: 36 }),
          h('span', { class: 'brand-text' }, h('b', null, t('app.name')), h('small', null, page.kind === 'staff' ? t('staff.panel') : t('app.tag')))),
        h('div', { class: 'top-right' }, langSwitch(), page.kind === 'staff' && !NL.isStaff() ? null : bell()));
    } else {
      const back = h('button', { class: 'circle-btn', 'aria-label': t('common.back'), onclick: () => {
        if (typeof page.back === 'string') NL.go(page.back); else if (history.length > 1) history.back(); else NL.go('/');
      } }, icon('back', 22));
      top.replaceChildren(back, h('h1', { class: 'top-title' }, page.title || ''),
        page.kind === 'staff' && !NL.isStaff() ? h('span', { class: 'circle-spacer' }) : bell());
    }
  }

  /* ---------- Төменгі навигация ---------- */
  function drawNav(page) {
    if (page.bare || page.nav === false) { nav.hidden = true; document.body.classList.remove('has-nav'); return; }
    const items = page.kind === 'staff'
      ? [['/staff', 'grid', 'nav.dashboard'], ['/staff/tonight', 'lamp', 'nav.tonight'], ['/staff/returns', 'rotate', 'nav.returns'],
        ['/staff/scan', 'qr', 'nav.scan'], ['/staff/log', 'file', 'nav.log']]
      : [['/', 'home', 'nav.home'], ['/orders', 'list', 'nav.orders'], ['/notifications', 'bell', 'nav.notifications'], ['/profile', 'user', 'nav.profile']];
    if (page.kind === 'staff' && !NL.isStaff()) { nav.hidden = true; document.body.classList.remove('has-nav'); return; }
    nav.hidden = false;
    document.body.classList.add('has-nav');
    nav.replaceChildren(h('div', { class: 'nav-pill' }, items.map(([href, ic, key]) => {
      const on = page.navKey === href;
      return h('a', { class: 'nav-item' + (on ? ' on' : ''), href: '#' + href, 'aria-label': t(key), title: t(key), 'aria-current': on ? 'page' : null },
        icon(ic, 22), href.endsWith('notifications') ? h('i', { class: 'red-dot', 'data-dot': '1', hidden: true }) : null);
    })));
  }

  /* ---------- Хабарламаларды 30 секунд сайын тексеру ---------- */
  let unread = 0;
  function updateBell() {
    document.querySelectorAll('#bell-dot, [data-dot]').forEach(el => { el.hidden = unread === 0; });
  }
  NL.setUnread = n => { unread = n; updateBell(); };
  async function poll() {
    try {
      await API.status();
      if (NL.isStaffPage()) {
        if (NL.isStaff()) { const r = await API.call('staffNotifications'); NL.setUnread(r.unread); }
      } else if (await NL.Account.sync(120000), Store.pairs().length) {
        const r = await API.call('readerNotifications', { pairs: Store.pairs() });
        NL.setUnread(r.unread);
      } else NL.setUnread(0);
      window.dispatchEvent(new CustomEvent('nl:poll'));
    } catch (e) { /* желі уақытша жоқ болса, келесі жолы қайталаймыз */ }
  }
  setInterval(poll, (window.NL_CONFIG.POLL_SECONDS || 30) * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  /* ---------- PWA: орнату карточкасы ---------- */
  let deferredPrompt = null;
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const LATER_MS = 7 * 24 * 3600 * 1000;
  let installCard = null;

  const UA = navigator.userAgent;
  const isAndroid = () => /android/i.test(UA);
  /* Telegram, Instagram, WhatsApp т.б. ішіндегі браузер орнатуды қолдамайды */
  const isInApp = () => /FBAN|FBAV|Instagram|Telegram|WhatsApp|Line\/|MicroMessenger|; wv\)/i.test(UA);
  function canOfferInstall() { return !isStandalone() && !Store.get('installed', false) && (deferredPrompt || isIOS() || isAndroid()); }
  function drawInstallCard() {
    if (installCard) { installCard.remove(); installCard = null; }
    if (!canOfferInstall() || NL.isStaffPage()) return;
    if (Date.now() - Store.get('installLater', 0) < LATER_MS) return;
    installCard = h('div', { class: 'install-card', role: 'dialog', 'aria-label': t('pwa.title') },
      h('img', { src: 'icons/logo-192.png', alt: '', width: 48, height: 48, class: 'install-icon' }),
      h('div', { class: 'install-body' },
        h('p', null, t('pwa.text')),
        h('div', { class: 'row gap' },
          h('button', { class: 'btn primary sm', onclick: () => NL.install() }, t('pwa.install')),
          h('button', { class: 'btn soft sm', onclick: later }, t('pwa.later')))));
    document.body.appendChild(installCard);
    requestAnimationFrame(() => installCard && installCard.classList.add('show'));
  }
  function hideInstallCard() {
    if (!installCard) return;
    const c = installCard; installCard = null;
    c.classList.remove('show'); setTimeout(() => c.remove(), 250);
  }
  function later() { Store.set('installLater', Date.now()); hideInstallCard(); }
  function helpSheet(titleKey, steps, textKey) {
    NL.sheet(h('div', { class: 'stack center-text' },
      h('img', { src: 'icons/logo-192.png', alt: '', width: 64, height: 64, class: 'install-icon big' }),
      h('h3', { class: 'sheet-title' }, t(titleKey)),
      steps.length ? h('div', { class: 'ios-steps' }, ...steps.map(([ic, key]) =>
        h('div', { class: 'ios-step' }, h('span', { class: 'ios-share' }, icon(ic, 26)), h('span', null, t(key))))) : null,
      textKey ? h('p', { class: 'muted' }, t(textKey)) : null));
  }
  function iosHelp() {
    NL.sheet(h('div', { class: 'stack center-text' },
      h('img', { src: 'icons/logo-192.png', alt: '', width: 64, height: 64, class: 'install-icon big' }),
      h('h3', { class: 'sheet-title' }, t('pwa.iosTitle')),
      h('div', { class: 'ios-steps' },
        h('div', { class: 'ios-step' }, h('span', { class: 'ios-share' }, icon('share', 26)), h('span', null, t('pwa.iosStep1'))),
        h('div', { class: 'ios-step' }, h('span', { class: 'ios-share' }, icon('addSquare', 26)), h('span', null, t('pwa.iosStep2')))),
      h('p', { class: 'muted' }, t('pwa.iosText'))));
  }
  NL.canInstall = () => !isStandalone();
  NL.install = async () => {
    if (isStandalone()) { NL.toast(t('pwa.already')); return; }
    if (deferredPrompt) {
      const p = deferredPrompt; deferredPrompt = null;
      p.prompt();
      try { const r = await p.userChoice; if (r.outcome === 'accepted') { Store.set('installed', true); hideInstallCard(); } } catch (e) { /* - */ }
      return;
    }
    hideInstallCard();
    if (isInApp()) { helpSheet('pwa.inAppTitle', [['more', 'pwa.inAppStep1'], ['globe', 'pwa.inAppStep2']], null); return; }
    if (isIOS()) { iosHelp(); return; }
    if (isAndroid()) { helpSheet('pwa.androidTitle', [['more', 'pwa.androidStep1'], ['download', 'pwa.androidStep2']], null); return; }
    helpSheet('pwa.desktopTitle', [], 'pwa.desktopText');
  };
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; setTimeout(drawInstallCard, 1200); });
  window.addEventListener('appinstalled', () => { Store.set('installed', true); hideInstallCard(); });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) newVersion = true; });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* - */ }));
    /* Қосымша жабылмай, артта тұрса да жаңа нұсқаны тексереді */
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => { /* - */ });
    });
    navigator.serviceWorker.addEventListener('message', e => {
      const to = e.data && e.data.open;
      if (typeof to === 'string' && /^#\/(staff\/)?order\//.test(to)) NL.go(decodeURIComponent(to.slice(1)));
    });
  }

  /* ---------- Іске қосу ---------- */
  async function boot() {
    document.documentElement.lang = NL.getLang();
    setTimeout(hideSplash, 4000);
    /* Басты бет соңғы белгілі күймен бірден ашылады; қалғандарына сервер уақыты керек */
    if (!/^#?\/?$/.test(location.hash)) { try { await API.status(); } catch (e) { /* бет өзі қате көрсетеді */ } }
    await render();
    await poll();
    NL.Push.sync('reader'); NL.Push.sync('staff');
    if (isIOS() || isAndroid()) setTimeout(drawInstallCard, 2500);
  }
  NL.boot = boot;
})();
