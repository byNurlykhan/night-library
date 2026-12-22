/* Оқырман экрандары */
(function () {
  'use strict';
  const NL = window.NL;
  const { h, t, icon, Store, API, Clock } = NL;

  /* ---------- Ортақ компоненттер ---------- */
  const hmText = s => String(s || '').replace(':', t('time.sep'));
  NL.hmText = hmText;
  const endText = () => hmText(((API.lastStatus || {}).accept || {}).end || '16:00');

  /* Қабылдау күйі тек сервер уақытымен есептеледі */
  function acceptNow() {
    const s = API.lastStatus;
    if (!s) return { open: false, a: null };
    const a = s.accept, now = Clock.now();
    return { open: a.open && now < a.closesAt, a, now, flipped: (a.open && now >= a.closesAt) || (!a.open && a.opensAt && now >= a.opensAt) };
  }
  NL.acceptNow = acceptNow;

  function watchAccept(onChange) {
    const st0 = acceptNow().open;
    NL.every(1000, async () => {
      const st = acceptNow();
      onChange && onChange(st);
      if (st.flipped) {
        try { await API.status(); } catch (e) { return; }
        if (acceptNow().open !== st0) NL.refresh();
      }
    });
  }

  function acceptPill() {
    const st = acceptNow();
    const el = h('span', { class: 'accept-pill ' + (st.open ? 'open' : 'closed') }, h('i', { class: 'dot' }),
      st.a ? (st.open ? t('accept.open', { end: hmText(st.a.end) }) : t('accept.closed')) : '…');
    return el;
  }

  function whenText(a) {
    if (!a.opensDate) return '';
    const today = a.today;
    const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    const time = hmText(a.start);
    if (a.opensDate === today) return t('closed.whenToday', { time });
    if (a.opensDate === tomorrow) return t('closed.whenTomorrow', { time });
    return t('closed.whenDate', { date: NL.fmtDay(a.opensDate, true), time });
  }

  function closedCard() {
    const st = acceptNow();
    const a = st.a || { start: '09:00', end: '16:00' };
    const timer = h('span', { class: 'countdown' }, '--:--:--');
    const tickTimer = () => { const s = acceptNow(); if (s.a && s.a.opensAt) timer.textContent = NL.fmtCountdown(s.a.opensAt - s.now); };
    tickTimer();
    NL.every(1000, tickTimer);
    return h('div', { class: 'card soft-card closed-card' },
      h('div', { class: 'closed-icon' }, icon('lamp', 26)),
      h('div', { class: 'stack-s' },
        h('h3', { class: 'card-title' }, t('closed.title')),
        a.reason === 'holiday' || a.reason === 'closedToday' ? h('p', { class: 'muted' }, t('closed.reason.' + a.reason)) : null,
        h('p', null, t('closed.text', { start: hmText(a.start), end: hmText(a.end) }) + ' ' + t('closed.next', { when: whenText(a) })),
        h('div', { class: 'countdown-wrap' }, h('span', { class: 'muted small' }, t('closed.countdown')), timer)));
  }
  NL.closedCard = closedCard;

  function warnBanner() {
    const box = h('div', { class: 'warn-banner', hidden: true }, icon('alert', 20), h('span'));
    const upd = () => {
      const st = acceptNow();
      const show = st.open && st.a && (st.a.closesAt - st.now) <= st.a.warnMin * 60000;
      box.hidden = !show;
      if (show) box.lastChild.textContent = t('accept.warn', { min: st.a.warnMin }) + ' · ' + NL.fmtCountdown(st.a.closesAt - st.now);
    };
    upd();
    NL.every(1000, upd);
    return box;
  }

  /* Әдебиет карточкасы */
  NL.bookCard = function (b, opts) {
    opts = opts || {};
    const hue = Math.abs([...String(b.title || '')].reduce((s, c) => s + c.charCodeAt(0), 0)) % 3;
    return h('div', { class: 'card book-card' + (opts.compact ? ' compact' : '') },
      h('div', { class: 'book-cover cover-' + hue }, icon('book', 30), b.shelf ? h('span', { class: 'cover-shelf' }, b.shelf) : null),
      h('div', { class: 'book-body' },
        opts.badge || null,
        h('h4', { class: 'book-title' }, b.title),
        h('div', { class: 'meta' },
          b.author ? h('span', null, icon('user', 16), b.author) : null,
          b.year ? h('span', null, icon('calendar', 16), b.year) : null,
          b.shelf ? h('span', null, icon('pin', 16), b.shelf) : null),
        b.note ? h('p', { class: 'muted' }, b.note) : null,
        NL.thumb(b.imageUrl),
        opts.actions ? h('div', { class: 'book-actions' }, opts.actions) : null));
  };

  /* Тізімде тапсырыс нөмірі бөлек жолда тұрады, сондықтан мәтіннің басынан алынады */
  NL.notifText = n => {
    const s = window.NL_NOTIF_TEXT(t, d => NL.fmtDay(d, true), Object.assign({}, n, { params: Object.assign({ end: endText() }, n.params) })).replace(n.orderId + ': ', '');
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  function field(labelKey, input, hintKey, required) {
    return h('label', { class: 'field' },
      h('span', { class: 'field-label' }, t(labelKey), required === true ? h('em', { class: 'req' }, ' *') : required === false ? h('em', { class: 'opt' }, ' · ' + t('form.optional')) : null),
      input, hintKey ? h('span', { class: 'field-hint' }, t(hintKey)) : null);
  }
  NL.field = field;

  async function loadMyOrders() {
    await NL.Account.sync(15000);
    const pairs = Store.pairs();
    if (!pairs.length) return [];
    const r = await API.call('readerOrders', { pairs });
    if (r.invalid && r.invalid.length) Store.removePairs(r.invalid);
    return r.orders;
  }
  const ACTIVE = ['new', 'processing', 'awaiting_choice', 'confirmed', 'ready', 'issued'];

  function orderCard(o) {
    const first = o.requests[0];
    return h('a', { class: 'card order-card press', href: '#/order/' + encodeURIComponent(o.id) },
      h('div', { class: 'row between' }, h('b', { class: 'order-id' }, o.id), NL.statusBadge(o.status)),
      first ? h('p', { class: 'order-first' }, first.title, first.author ? h('span', { class: 'muted' }, ' · ' + first.author) : null) : null,
      h('div', { class: 'meta' },
        h('span', null, icon('clock', 16), NL.fmtDateTime(o.createdAt)),
        h('span', null, icon('book', 16), NL.plural('order.items', o.requests.length))),
      o.status === 'awaiting_choice' ? h('div', { class: 'card-cta' }, t('order.chooseNow'), icon('arrowRight', 18)) : null);
  }

  /* ---------- Басты бет ----------
   * Соңғы белгілі дерекпен бірден ашылады, серверден жаңасы келгенде өзгеріс болса ғана қайта сызылады. */
  let homeAt = 0;
  const homeActive = () => { const mine = Store.pairs().map(p => p.orderId); return Store.get('homeActive', []).filter(o => mine.indexOf(o.id) >= 0); };
  const homeSig = () => { const s = API.lastStatus, a = (s || {}).accept || {}; return JSON.stringify([a.open, a.today, a.start, a.end, a.opensDate, (s || {}).maxItems, homeActive()]); };
  async function loadHome() {
    await Promise.all([
      API.status().catch(() => { /* соңғы белгілі күй */ }),
      loadMyOrders().then(list => Store.set('homeActive', list.filter(o => ACTIVE.indexOf(o.status) >= 0).map(o => ({ id: o.id, status: o.status })))).catch(() => { /* - */ })
    ]);
    homeAt = Date.now();
  }
  NL.route('/', async () => {
    if (Date.now() - homeAt > 10000) {
      const before = homeSig(), known = acceptNow();
      let shown = false;
      const load = loadHome().then(() => { if (shown && homeSig() !== before && /^#?\/?$/.test(location.hash)) NL.refresh(); });
      /* Сақталған күй ескірсе (мысалы, кешегі), серверді сәл күтеміз: қате «ашық/жабық» көрінбеуі керек */
      if (!known.a || known.flipped) await Promise.race([load, new Promise(r => setTimeout(r, 2500))]);
      shown = true;
    }
    const active = homeActive();
    const waiting = active.filter(o => o.status === 'awaiting_choice');
    const st = acceptNow();
    const pill = acceptPill();
    watchAccept(() => { /* пиль мен таймер өздері жаңарады */ });

    const banner = !active.length && NL.Account.me() ? null : h('a', { class: 'info-banner press', href: active.length ? (waiting.length === 1 ? '#/order/' + encodeURIComponent(waiting[0].id) : '#/orders') : '#/register' },
      h('span', { class: 'ib-icon' }, icon(active.length ? 'list' : 'user', 20)),
      h('span', { class: 'ib-text' }, active.length ? NL.plural('home.activeOrders', active.length) : t('acc.banner')),
      h('span', { class: 'ib-arrow' }, icon('arrowRight', 20)));

    const chips = h('div', { class: 'quick' },
      chip('#/new', 'plus', 'chip.new', 'blue'),
      chip('#/orders', 'list', 'chip.orders', 'lav'),
      chip('#/find', 'hash', 'chip.find', 'green'),
      chip('#/notifications', 'bell', 'chip.notifications', 'sky'));

    const main = st.open
      ? h('div', { class: 'card hero-card' },
        h('div', { class: 'hero-art', html: '<svg viewBox="0 0 120 90" width="120" height="90"><path d="M88 10l2.6 6.4 6.4 2.6-6.4 2.6L88 28l-2.6-6.4-6.4-2.6 6.4-2.6z" fill="#fff" opacity=".9"/><circle cx="104" cy="32" r="2.4" fill="#fff" opacity=".8"/><rect x="14" y="52" width="70" height="12" rx="4" fill="#fff" opacity=".95"/><rect x="20" y="40" width="58" height="12" rx="4" fill="#fff" opacity=".7"/><rect x="10" y="64" width="78" height="14" rx="5" fill="#fff"/></svg>' }),
        h('h3', { class: 'card-title' }, t('home.newTitle')),
        h('p', { class: 'muted' }, t('home.newText', { max: (API.lastStatus || {}).maxItems || 5 })),
        h('a', { class: 'btn primary', href: '#/new' }, icon('plus', 20), t('home.newBtn')))
      : closedCard();

    const steps = h('div', { class: 'card pad' },
      h('h3', { class: 'card-title' }, t('how.title')),
      h('ol', { class: 'steps' }, [1, 2, 3, 4].map(i => h('li', null, h('b', null, t('how.s' + i + 't')), h('span', { class: 'muted' }, t('how.s' + i))))));

    return {
      home: true, kind: 'reader', navKey: '/',
      node: h('div', { class: 'page stack' },
        h('div', { class: 'row' }, pill),
        h('h1', { class: 'greet' }, t('home.greet1'), h('br'), h('span', { class: 'greet-2' }, t('home.greet2'))),
        warnBanner(), banner, chips, main, steps)
    };
  });

  function chip(href, ic, key, tone) {
    return h('a', { class: 'chip tone-' + tone + ' press', href }, h('span', { class: 'chip-ic' }, icon(ic, 16)), t(key));
  }
  NL.chip = chip;

  /* ---------- Жаңа сұраныс ---------- */
  NL.route('/new', async () => {
    try { await API.status(); } catch (e) { /* - */ }
    const page = { title: t('new.title'), back: '/', kind: 'reader', navKey: '/' };
    watchAccept();
    if (!acceptNow().open) {
      page.node = h('div', { class: 'page stack' }, closedCard());
      return page;
    }
    const max = (API.lastStatus || {}).maxItems || 5;
    const ticket = h('input', { class: 'input', inputmode: 'text', autocomplete: 'off', value: Store.get('ticket', ''), placeholder: t('form.ticketPh'), maxLength: 24 });
    const list = h('div', { class: 'stack' });
    const items = [];
    const addBtn = h('button', { type: 'button', class: 'btn soft wide', onclick: () => addItem() }, icon('plus', 20), t('new.addMore'));
    const counter = h('span', { class: 'muted small' });

    function addItem() {
      if (items.length >= max) return;
      const f = {
        title: h('input', { class: 'input', maxLength: 300, placeholder: t('form.titlePh') }),
        author: h('input', { class: 'input', maxLength: 200, placeholder: t('form.authorPh') }),
        year: h('input', { class: 'input', inputmode: 'numeric', maxLength: 4, placeholder: '2020' }),
        language: h('select', { class: 'input' }, h('option', { value: '' }, t('form.choose')),
          ['kk', 'ru', 'en', 'other'].map(l => h('option', { value: l }, t('booklang.' + l)))),
        subject: h('input', { class: 'input', maxLength: 200, placeholder: t('form.subjectPh') }),
        isbn: h('input', { class: 'input', inputmode: 'numeric', maxLength: 20, placeholder: '978…' }),
        comment: h('textarea', { class: 'input', rows: 2, maxLength: 1000, placeholder: t('form.commentPh') })
      };
      const card = h('div', { class: 'card pad stack item-card' },
        h('div', { class: 'row between' }, h('b', { class: 'item-no' }),
          h('button', { type: 'button', class: 'circle-btn sm soft', 'aria-label': t('common.remove'), onclick: () => {
            const i = items.indexOf(f); items.splice(i, 1); card.remove(); renum();
          } }, icon('x', 18))),
        field('form.title', f.title, null, true),
        field('form.author', f.author, null, true),
        h('div', { class: 'grid2' }, field('form.year', f.year, null, false), field('form.language', f.language, null, true)),
        field('form.subject', f.subject, null, true),
        field('form.isbn', f.isbn, null, false),
        field('form.comment', f.comment, null, false));
      f.card = card;
      items.push(f);
      list.appendChild(card);
      renum();
      if (items.length > 1) f.title.focus();
    }
    function renum() {
      items.forEach((f, i) => {
        f.card.querySelector('.item-no').textContent = t('new.itemN', { n: i + 1 });
        f.card.querySelector('.circle-btn').hidden = items.length === 1;
      });
      addBtn.disabled = items.length >= max;
      counter.textContent = t('new.counter', { n: items.length, max });
    }
    addItem();

    const submit = h('button', { type: 'submit', class: 'btn primary wide' }, t('new.submit'));
    const form = h('form', { class: 'stack', novalidate: true, onsubmit: async e => {
      e.preventDefault();
      const tk = ticket.value.trim();
      if (!/^[0-9A-Za-zА-Яа-яЁёӘәІіҢңҒғҮүҰұҚқӨөҺһ-]{3,24}$/.test(tk)) { ticket.focus(); NL.toast(t('err.bad_ticket'), 'error'); return; }
      const data = items.map(f => ({ title: f.title.value, author: f.author.value, year: f.year.value.trim(), language: f.language.value,
        subject: f.subject.value, isbn: f.isbn.value, comment: f.comment.value }));
      for (const [i, d] of data.entries()) {
        const f = items[i];
        const miss = !d.title.trim() ? f.title : !d.author.trim() ? f.author : !d.language ? f.language : !d.subject.trim() ? f.subject : null;
        if (miss) { miss.focus(); miss.classList.add('invalid'); NL.toast(t('err.item_incomplete'), 'error'); return; }
        if (d.year && !/^\d{3,4}$/.test(d.year)) { f.year.focus(); NL.toast(t('err.bad_year'), 'error'); return; }
      }
      submit.disabled = true;
      try {
        const r = await API.call('createOrder', { ticket: tk, lang: NL.getLang(), items: data });
        Store.set('ticket', tk);
        Store.addPair(r.orderId, tk);
        NL.Push.sync('reader');
        NL.go('/created/' + encodeURIComponent(r.orderId));
      } catch (err) { NL.toastErr(err); submit.disabled = false; }
    } },
    h('div', { class: 'card pad stack' },
      field('form.ticket', ticket, 'form.ticketHint', true)),
    list,
    h('div', { class: 'row between' }, counter),
    addBtn,
    submit);

    page.node = h('div', { class: 'page stack' }, warnBanner(), h('p', { class: 'muted' }, t('new.lead')), form);
    return page;
  });

  /* ---------- Тапсырыс нөмірі берілген экран ---------- */
  NL.route('/created/:id', async id => {
    const copyBtn = h('button', { class: 'btn soft', onclick: async () => {
      try { await navigator.clipboard.writeText(id); } catch (e) {
        const ta = h('textarea', { value: id }); document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      copyBtn.replaceChildren(icon('check', 20), t('created.copied'));
      setTimeout(() => copyBtn.replaceChildren(icon('copy', 20), t('created.copy')), 2000);
    } }, icon('copy', 20), t('created.copy'));
    return {
      title: t('created.title'), back: '/', kind: 'reader', navKey: '/',
      node: h('div', { class: 'page stack' },
        h('div', { class: 'card pad stack center-text created' },
          h('div', { class: 'success-ring' }, icon('check', 34)),
          h('p', { class: 'muted' }, t('created.label')),
          h('div', { class: 'big-number', id: 'order-number' }, id.toUpperCase()),
          h('div', { class: 'row center' }, copyBtn),
          h('p', { class: 'muted' }, t('created.keep'))),
        NL.pushCard('reader'),
        h('div', { class: 'card pad stack' },
          h('h3', { class: 'card-title' }, t('created.nextTitle')),
          h('p', { class: 'muted' }, t('created.nextText'))),
        h('a', { class: 'btn primary wide', href: '#/order/' + encodeURIComponent(id) }, t('created.open')))
    };
  });

  /* ---------- Тапсырыстарым ---------- */
  NL.route('/orders', async () => {
    const orders = await loadMyOrders();
    const listBox = h('div', { class: 'stack' });
    let filter = Store.get('ordersFilter', 'all');
    const chips = h('div', { class: 'chips' });
    function draw() {
      chips.replaceChildren(...['all', 'active', 'done'].map(k => h('button', {
        class: 'chip tone-' + (k === filter ? 'blue on' : 'plain'), onclick: () => { filter = k; Store.set('ordersFilter', k); draw(); }
      }, t('orders.f.' + k))));
      const list = orders.filter(o => filter === 'all' || (filter === 'active') === (ACTIVE.indexOf(o.status) >= 0));
      listBox.replaceChildren(...(list.length ? list.map(orderCard) : [NL.empty(orders.length ? 'orders.emptyFilter' : 'orders.empty')]));
    }
    draw();
    return {
      title: t('orders.title'), back: '/', kind: 'reader', navKey: '/orders',
      node: h('div', { class: 'page stack' }, chips, listBox,
        h('a', { class: 'btn soft wide', href: '#/find' }, icon('hash', 20), t('orders.addExisting')))
    };
  });

  /* ---------- Тапсырысты нөмір мен билет арқылы табу ---------- */
  NL.route('/find', async () => {
    const idIn = h('input', { class: 'input', placeholder: t('form.orderPh'), autocomplete: 'off', maxLength: 30, value: NL.scanned || '' });
    NL.scanned = '';
    const tkIn = h('input', { class: 'input', placeholder: t('form.ticketPh'), value: Store.get('ticket', ''), autocomplete: 'off', maxLength: 24 });
    const btn = h('button', { type: 'submit', class: 'btn primary wide' }, t('find.submit'));
    return {
      title: t('find.title'), back: '/', kind: 'reader', navKey: '/orders',
      node: h('div', { class: 'page stack' },
        h('p', { class: 'muted' }, t('find.lead')),
        h('form', { class: 'card pad stack', onsubmit: async e => {
          e.preventDefault();
          btn.disabled = true;
          try {
            const r = await API.call('readerOrders', { pairs: [{ orderId: idIn.value, ticket: tkIn.value }] });
            if (!r.orders.length) throw new NL.ApiError('order_not_found');
            const o = r.orders[0];
            Store.addPair(o.id, tkIn.value.trim());
            NL.Push.sync('reader');
            Store.set('ticket', tkIn.value.trim());
            NL.go('/order/' + encodeURIComponent(o.id));
          } catch (err) { NL.toastErr(err); btn.disabled = false; }
        } }, field('form.orderNo', idIn, null, true), field('form.ticket', tkIn, null, true), btn))
    };
  });

  /* QR-код осында әкеледі: қызметкерге тапсырыс панелі, оқырманға өз тапсырысы ашылады */
  NL.route('/q/:n', async n => {
    if (NL.isStaff()) return { redirect: '/staff/order/' + n };
    const own = Store.pairs().find(p => p.orderId.replace(/\D/g, '') === n.replace(/\D/g, ''));
    if (own) return { redirect: '/order/' + encodeURIComponent(own.orderId) };
    NL.scanned = n;
    return { redirect: '/find' };
  });

  /* ---------- Тапсырыс беті (таңдау тізімі) ---------- */
  NL.route('/order/:id', async id => {
    const pair = Store.pairFor(id);
    if (!pair) return { redirect: '/find' };
    try { await API.status(); } catch (e) { /* - */ }
    const r = await API.call('readerOrders', { pairs: [pair] });
    if (!r.orders.length) { Store.removePairs([id]); return { redirect: '/find' }; }
    const o = r.orders[0];
    const nodes = [];

    nodes.push(h('div', { class: 'card pad stack-s' },
      h('div', { class: 'row between' }, h('span', { class: 'muted small' }, t('order.number')), NL.statusBadge(o.status)),
      h('div', { class: 'order-big' }, o.id),
      h('div', { class: 'meta' },
        h('span', null, icon('clock', 16), NL.fmtDateTime(o.createdAt)),
        h('span', null, icon('book', 16), NL.plural('order.items', o.requests.length))),
      o.deferredCount > 0 && ['new', 'processing'].indexOf(o.status) >= 0
        ? h('p', { class: 'note' }, icon('info', 16), t('order.deferredNote', { date: NL.fmtDay(o.workDate, true) })) : null));

    nodes.push(h('div', { class: 'card soft-card pad' }, h('p', null, t(o.overdue ? 'order.msg.overdue' : 'order.msg.' + o.status, { end: endText() }))));

    if (ACTIVE.indexOf(o.status) >= 0) nodes.push(NL.pushCard('reader'));
    if (o.status === 'awaiting_choice') nodes.push(choiceList(o, pair));
    if (['confirmed', 'ready', 'issued'].indexOf(o.status) >= 0) {
      const back = o.status === 'issued';
      nodes.push(h('div', { class: 'card pad stack' }, h('h3', { class: 'card-title' }, icon('qr', 20), t(back ? 'qr.backTitle' : 'qr.readerTitle')),
        NL.qrHolder(NL.orderUrl(o.id)), h('p', { class: 'muted' }, t(back ? 'qr.backText' : 'qr.readerText'))));
      /* Кітапханашы кодты оқып, белгілегенде бет өзі жаңарады */
      const mark = x => x.status + x.offers.filter(f => f.returned).length;
      const check = async () => {
        try { const n = await API.call('readerOrders', { pairs: [pair] }); if (n.orders[0] && mark(n.orders[0]) !== mark(o)) NL.refresh(); } catch (e) { /* - */ }
      };
      window.addEventListener('nl:poll', check);
      NL.onLeave(() => window.removeEventListener('nl:poll', check));
    }
    if (o.issuedAt) nodes.push(h('div', { class: 'card pad stack-s' }, h('h3', { class: 'card-title' }, icon(o.returnedAt ? 'check' : 'book', 20), t(o.returnedAt ? 'hand.doneTitle' : 'hand.readerTitle')), NL.handTimes(o)));

    if (['confirmed', 'ready', 'issued', 'completed'].indexOf(o.status) >= 0) {
      if (o.visitDate) {
        nodes.push(h('div', { class: 'card pad visit-card' },
          h('div', { class: 'visit-ic' }, icon('calendar', 22)),
          h('div', null, h('span', { class: 'muted small' }, t('order.visit')),
            h('b', null, NL.fmtDay(o.visitDate, true) + ' · ' + hmText(o.visitTime)))));
      }
      const sel = o.offers.filter(f => f.selected);
      if (sel.length) {
        nodes.push(h('h3', { class: 'section-title' }, t('order.selectedTitle')));
        nodes.push(h('div', { class: 'book-grid' }, sel.map(f => NL.bookCard(f, { badge: f.returned && o.status !== 'returned_to_shelf' ? h('span', { class: 'tag tag-found' }, icon('check', 12), t('hand.isBack')) : NL.statusBadge(o.status) }))));
      }
    }

    nodes.push(h('details', { class: 'card pad details' },
      h('summary', null, t('order.requested'), h('span', { class: 'muted' }, ' · ' + o.requests.length)),
      h('div', { class: 'stack-s' }, o.requests.map(q => h('div', { class: 'req-row' },
        h('b', null, q.title), h('span', { class: 'muted small' },
          [q.author, q.year, t('booklang.' + q.language), q.subject, q.isbn].filter(Boolean).join(' · ')),
        q.comment ? h('span', { class: 'small' }, q.comment) : null)))));

    return { title: t('order.title'), back: '/orders', kind: 'reader', navKey: '/orders', node: h('div', { class: 'page stack' }, ...nodes) };
  });

  function choiceList(o, pair) {
    const open = acceptNow().open;
    const boxes = [];
    const selectable = o.offers.filter(f => f.kind !== 'notfound');
    const rows = o.offers.map(f => {
      const dis = f.kind === 'notfound' || !open;
      const cb = h('input', { type: 'checkbox', class: 'check', checked: f.selected, disabled: dis, value: f.id });
      if (f.kind !== 'notfound') boxes.push(cb);
      return h('label', { class: 'choice' + (f.kind === 'notfound' ? ' off' : '') },
        cb,
        h('span', { class: 'choice-body' },
          h('span', { class: 'choice-title' }, f.title),
          h('span', { class: 'muted small' }, [f.author, f.year, f.shelf].filter(Boolean).join(' · ')),
          f.note ? h('span', { class: 'small' }, f.note) : null,
          NL.thumb(f.imageUrl)),
        f.kind !== 'found' ? h('span', { class: 'tag tag-' + f.kind }, t('offer.kind.' + f.kind)) : null);
    });
    const selected = () => boxes.filter(b => b.checked).map(b => b.value);
    const saveBtn = h('button', { class: 'btn soft', disabled: !open, onclick: async () => {
      try { await API.call('readerSelect', Object.assign({ selected: selected() }, pair)); NL.toast(t('choice.saved')); } catch (e) { NL.toastErr(e); }
    } }, t('choice.save'));
    const nextBtn = h('button', { class: 'btn primary', disabled: !open, onclick: async () => {
      const ids = selected();
      if (!ids.length) { NL.toast(t('err.nothing_selected'), 'error'); return; }
      try {
        await API.call('readerSelect', Object.assign({ selected: ids }, pair));
        Store.set('sel_' + o.id, ids);
        NL.go('/confirm/' + encodeURIComponent(o.id));
      } catch (e) { NL.toastErr(e); }
    } }, t('choice.next'), icon('arrowRight', 18));
    return h('div', { class: 'stack' },
      warnBanner(),
      h('div', { class: 'card pad stack' },
        h('div', { class: 'row between' }, h('h3', { class: 'card-title' }, t('choice.title')),
          selectable.length > 1 ? h('button', { class: 'link-btn', disabled: !open, onclick: () => { const all = boxes.every(b => b.checked); boxes.forEach(b => { b.checked = !all; }); } }, t('choice.all')) : null),
        h('p', { class: 'muted' }, t('choice.hint')),
        h('div', { class: 'choices' }, rows),
        open ? null : h('p', { class: 'note' }, icon('info', 16), t('choice.closed')),
        h('div', { class: 'row gap end wrap' }, saveBtn, nextBtn)));
  }

  /* ---------- Растау формасы ---------- */
  NL.route('/confirm/:id', async id => {
    const pair = Store.pairFor(id);
    if (!pair) return { redirect: '/find' };
    await API.status();
    const r = await API.call('readerOrders', { pairs: [pair] });
    const o = r.orders[0];
    if (!o) return { redirect: '/find' };
    if (o.status !== 'awaiting_choice') return { redirect: '/order/' + encodeURIComponent(id) };
    const page = { title: t('confirm.title'), back: '/order/' + encodeURIComponent(id), kind: 'reader', navKey: '/orders' };
    watchAccept();
    if (!acceptNow().open) { page.node = h('div', { class: 'page stack' }, closedCard()); return page; }

    const selIds = Store.get('sel_' + id, o.offers.filter(f => f.selected).map(f => f.id));
    const chosen = o.offers.filter(f => selIds.indexOf(f.id) >= 0 && f.kind !== 'notfound');
    if (!chosen.length) return { redirect: '/order/' + encodeURIComponent(id) };

    const night = API.lastStatus.night;
    const off = API.lastStatus.utcOffset;
    const hmMin = s => { const p = s.split(':'); return +p[0] * 60 + +p[1]; };
    const slotEpoch = (date, time) => {
      let d = date;
      if (hmMin(time) < hmMin(night.start) && hmMin(night.end) <= hmMin(night.start)) d = new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
      return Date.parse(d + 'T' + time + ':00Z') - off * 3600000;
    };

    const ticket = h('input', { class: 'input', value: pair.ticket, maxLength: 24, autocomplete: 'off' });
    const name = h('input', { class: 'input', value: Store.get('name', ''), maxLength: 120, autocomplete: 'name', placeholder: t('form.namePh') });
    const orderNo = h('input', { class: 'input', value: o.id, maxLength: 30, autocomplete: 'off' });
    const dateSel = h('select', { class: 'input' }, night.dates.map(d => h('option', { value: d }, NL.fmtDay(d, true))));
    const timeSel = h('select', { class: 'input' });
    function fillTimes() {
      const now = Clock.now();
      const opts = night.slots.filter(s => slotEpoch(dateSel.value, s) > now);
      timeSel.replaceChildren(...(opts.length ? opts.map(s => h('option', { value: s }, hmText(s))) : [h('option', { value: '' }, t('confirm.noSlots'))]));
    }
    dateSel.addEventListener('change', fillTimes);
    fillTimes();

    const submit = h('button', { type: 'submit', class: 'btn primary wide' }, t('confirm.submit'));
    page.node = h('div', { class: 'page stack' },
      warnBanner(),
      h('p', { class: 'muted' }, t('confirm.lead', { start: hmText(night.start), end: hmText(night.end) })),
      h('div', { class: 'card pad stack-s' },
        h('h3', { class: 'card-title' }, NL.plural('confirm.chosen', chosen.length)),
        chosen.map(f => h('div', { class: 'mini-book' }, icon('book', 18), h('span', null, h('b', null, f.title), h('span', { class: 'muted small' }, ' · ' + (f.author || ''))))),
        h('a', { class: 'link-btn', href: '#/order/' + encodeURIComponent(o.id) }, t('confirm.change'))),
      h('form', { class: 'card pad stack', novalidate: true, onsubmit: async e => {
        e.preventDefault();
        if (name.value.trim().length < 3) { name.focus(); NL.toast(t('err.bad_name'), 'error'); return; }
        if (!timeSel.value) { NL.toast(t('err.bad_time'), 'error'); return; }
        submit.disabled = true;
        try {
          await API.call('readerConfirm', { orderId: orderNo.value, ticket: ticket.value, name: name.value, visitDate: dateSel.value,
            visitTime: timeSel.value, selected: chosen.map(f => f.id) });
          Store.set('name', name.value.trim());
          Store.del('sel_' + o.id);
          NL.toast(t('confirm.done'), 'ok');
          NL.go('/order/' + encodeURIComponent(o.id));
        } catch (err) { NL.toastErr(err); submit.disabled = false; }
      } },
      field('form.ticket', ticket, null, true),
      field('form.fullName', name, null, true),
      field('form.visitDate', dateSel, null, true), field('form.visitTime', timeSel, null, true),
      field('form.orderNo', orderNo, null, true),
      submit));
    return page;
  });

  /* ---------- Хабарламалар ---------- */
  NL.route('/notifications', async () => {
    const pairs = Store.pairs();
    const r = pairs.length ? await API.call('readerNotifications', { pairs }) : { items: [] };
    if (r.items.some(n => !n.read)) {
      API.call('readerMarkRead', { pairs }).then(() => NL.setUnread(0)).catch(() => { /* - */ });
    }
    return {
      title: t('notifs.title'), back: '/', kind: 'reader', navKey: '/notifications',
      node: h('div', { class: 'page' }, notifList(r.items, false, ids => API.call('readerHide', { pairs, ids })))
    };
  });
  /* Тізімнен өшірілген хабарлама экраннан ғана кетеді, жазбасы серверде қалады */
  function notifList(items, staff, hide) {
    const box = h('div', { class: 'stack' });
    function draw() {
      if (!items.length) { box.replaceChildren(NL.empty('notifs.empty', 'night')); return; }
      box.replaceChildren(
        h('div', { class: 'row between' }, h('span', { class: 'muted' }, NL.plural('notifs.count', items.length)),
          h('button', { class: 'link-btn', onclick: async () => {
            if (!await NL.confirmSheet(t('notifs.clearAsk'), t('notifs.clearText'), t('notifs.clearBtn'))) return;
            try { await hide(); items = []; NL.setUnread(0); draw(); NL.toast(t('notifs.cleared'), 'ok'); } catch (e) { NL.toastErr(e); }
          } }, t('notifs.clear'))),
        h('div', { class: 'card list-card' }, items.map(n => h('div', { class: 'notif-row' }, notifRow(n, staff),
          h('button', { class: 'icon-btn', 'aria-label': t('notifs.remove'), title: t('notifs.remove'), onclick: async e => {
            e.currentTarget.disabled = true;
            try { await hide([n.id]); items = items.filter(x => x !== n); } catch (err) { NL.toastErr(err); }
            draw();
          } }, icon('x', 18))))));
    }
    draw();
    return box;
  }
  NL.notifList = notifList;
  function notifRow(n, staff) {
    return h('a', { class: 'notif' + (n.read ? '' : ' unread') + ' press', href: (staff === true ? '#/staff/order/' : '#/order/') + encodeURIComponent(n.orderId) },
      h('span', { class: 'notif-ic' }, icon('bell', 18)),
      h('span', { class: 'notif-body' },
        h('span', null, NL.notifText(n)),
        h('span', { class: 'muted small' }, n.orderId + ' · ' + NL.fmtDateTime(n.createdAt))),
      n.read ? null : h('i', { class: 'red-dot static' }));
  }
  NL.notifRow = notifRow;

  /* ---------- Тіркелу: тек телефон мен аты-жөні ---------- */
  const phoneText = p => String(p || '').replace(/^\+7(\d{3})(\d{3})(\d\d)(\d\d)$/, '+7\u00a0$1\u00a0$2\u00a0$3\u00a0$4');
  NL.phoneText = phoneText;
  const phoneInput = () => h('input', { class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxLength: 24, placeholder: t('acc.phonePh') });
  function accForm(action, okKey, btnKey, fields, value) {
    const btn = h('button', { type: 'submit', class: 'btn primary wide' }, t(btnKey));
    return h('form', { class: 'card pad stack', novalidate: true, onsubmit: async e => {
      e.preventDefault();
      btn.disabled = true;
      try {
        NL.Account.save(await API.call(action, Object.assign({ pairs: Store.pairs() }, value())));
        NL.Push.sync('reader');
        NL.toast(t(okKey), 'ok');
        NL.go('/profile');
      } catch (err) { NL.toastErr(err); btn.disabled = false; }
    } }, fields, btn);
  }
  NL.route('/register', async () => {
    if (NL.Account.me()) return { redirect: '/profile' };
    const phone = phoneInput(), name = h('input', { class: 'input', value: Store.get('name', ''), maxLength: 120, autocomplete: 'name', placeholder: t('form.namePh') });
    return { title: t('acc.new'), back: '/profile', kind: 'reader', navKey: '/profile', node: h('div', { class: 'page stack' },
      h('p', { class: 'muted' }, t('acc.lead')),
      accForm('accRegister', 'acc.done', 'acc.submit', [field('acc.phone', phone, null, true), field('form.fullName', name, null, true), h('p', { class: 'muted' }, t('acc.privacy'))],
        () => ({ phone: phone.value, name: name.value })),
      h('a', { class: 'btn soft wide', href: '#/login' }, t('acc.haveOne'))) };
  });
  NL.route('/login', async () => {
    if (NL.Account.me()) return { redirect: '/profile' };
    const phone = phoneInput(), code = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, placeholder: '000000' });
    return { title: t('acc.login'), back: '/register', kind: 'reader', navKey: '/profile', node: h('div', { class: 'page stack' },
      h('p', { class: 'muted' }, t('acc.loginLead')),
      accForm('accLogin', 'acc.welcome', 'acc.loginBtn', [field('acc.phone', phone, null, true), field('acc.code', code, 'acc.codeHint', true)],
        () => ({ phone: phone.value, code: code.value }))) };
  });
  NL.codeSheet = (r, textKey) => NL.sheet(h('div', { class: 'stack' }, h('h3', { class: 'sheet-title' }, t('acc.codeTitle')),
    h('div', { class: 'big-number' }, r.code.slice(0, 3) + ' ' + r.code.slice(3)), h('p', { class: 'muted' }, t(textKey, { min: r.minutes }))));
  function accountCard() {
    const me = NL.Account.me();
    if (!me) {
      return h('div', { class: 'card pad stack' }, h('h3', { class: 'card-title' }, icon('user', 20), t('acc.new')),
        h('p', { class: 'muted' }, t('acc.lead')),
        h('a', { class: 'btn primary wide', href: '#/register' }, t('acc.submit')),
        h('a', { class: 'btn soft wide', href: '#/login' }, t('acc.haveOne')));
    }
    const leave = () => { NL.Push.off('reader', true); NL.Account.drop(); NL.setUnread(0); NL.refresh(); };
    const row = (ic, key, fn) => h('button', { class: 'list-row press', onclick: fn }, icon(ic, 20), h('span', null, t(key)), icon('chevron', 18));
    return h('div', { class: 'card list-card' },
      h('div', { class: 'list-row' }, h('span', { class: 'avatar' }, me.name.slice(0, 1)),
        h('div', { class: 'grow' }, h('b', null, me.name), h('div', { class: 'muted small' }, phoneText(me.phone)))),
      row('edit', 'acc.edit', () => {
        const name = h('input', { class: 'input', value: me.name, maxLength: 120, autocomplete: 'name' });
        const close = NL.sheet(h('form', { class: 'stack', onsubmit: async e => {
          e.preventDefault();
          try { NL.Account.save(await API.call('accSave', { name: name.value })); close(); NL.refresh(); } catch (err) { NL.toastErr(err); }
        } }, h('h3', { class: 'sheet-title' }, t('acc.edit')), field('form.fullName', name, null, true), h('button', { type: 'submit', class: 'btn primary wide' }, t('common.save'))));
      }),
      row('phone', 'acc.other', async () => { try { NL.codeSheet(await API.call('accCode'), 'acc.codeText'); } catch (e) { NL.toastErr(e); if (e.code === 'acc_expired') NL.refresh(); } }),
      row('logout', 'acc.logout', async () => {
        if (!await NL.confirmSheet(t('acc.logoutAsk'), t('acc.logoutText'), t('acc.logoutBtn'))) return;
        try { await API.call('accLogout'); } catch (e) { NL.toastErr(e); return; }
        leave();
      }),
      row('trash', 'acc.delete', async () => {
        if (!await NL.confirmSheet(t('acc.deleteAsk'), t('acc.deleteText'), t('acc.deleteBtn'), true)) return;
        try { await API.call('accDelete'); } catch (e) { NL.toastErr(e); return; }
        leave(); NL.toast(t('acc.deleted'), 'ok');
      }));
  }

  /* ---------- Профиль ---------- */
  NL.route('/profile', async () => {
    const th = Store.get('theme', 'auto');
    const seg = (items, cur, on) => h('div', { class: 'segmented' }, items.map(([v, label, ic]) => h('button', {
      class: v === cur ? 'on' : '', onclick: () => { on(v); NL.refresh(); }
    }, ic ? icon(ic, 18) : null, label)));
    const nodes = [
      accountCard(),
      h('div', { class: 'card pad stack' },
        h('h3', { class: 'card-title' }, icon('globe', 20), t('profile.language')),
        seg([['kk', t('lang.full.kk')], ['ru', t('lang.full.ru')], ['en', t('lang.full.en')]], NL.getLang(), NL.setLang)),
      h('div', { class: 'card pad stack' },
        h('h3', { class: 'card-title' }, icon('moon', 20), t('profile.theme')),
        seg([['auto', t('theme.auto'), 'monitor'], ['light', t('theme.light'), 'sun'], ['dark', t('theme.dark'), 'moon']], th, NL.setTheme)),
      NL.pushCard('reader', true),
      h('div', { class: 'card pad stack' },
        h('h3', { class: 'card-title' }, icon('phone', 20), t('profile.install')),
        h('p', { class: 'muted' }, t('profile.installText')),
        h('button', { class: 'btn primary', onclick: () => NL.install() }, icon('download', 20), t('profile.installBtn'))),
      h('div', { class: 'card list-card' },
        h('a', { class: 'list-row press', href: '#/orders' }, icon('list', 20), h('span', null, t('profile.myOrders')), h('span', { class: 'muted' }, String(Store.pairs().length)), icon('chevron', 18)),
        h('a', { class: 'list-row press', href: '#/find' }, icon('hash', 20), h('span', null, t('chip.find')), h('span'), icon('chevron', 18)),
        h('a', { class: 'list-row press', href: '#/staff/login' }, icon('key', 20), h('span', null, t('profile.staff')), h('span'), icon('chevron', 18)))
    ];
    if (Store.pairs().length && !NL.Account.me()) {
      nodes.push(h('button', { class: 'btn ghost', onclick: async () => {
        if (await NL.confirmSheet(t('profile.forgetTitle'), t('profile.forgetText'), t('profile.forgetBtn'), true)) {
          NL.Push.off('reader', true); Store.set('pairs', []); NL.setUnread(0); NL.refresh();
        }
      } }, t('profile.forget')));
    }
    return { title: t('profile.title'), back: '/', kind: 'reader', navKey: '/profile', node: h('div', { class: 'page stack' }, ...nodes) };
  });
})();
