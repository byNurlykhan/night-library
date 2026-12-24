/* Кітапханашы мен әкімші экрандары */
(function () {
  'use strict';
  const NL = window.NL;
  const { h, t, icon, Store, API } = NL;
  const field = (...a) => NL.field(...a);
  const hmText = s => NL.hmText(s);

  function guard(adminOnly) {
    if (!NL.isStaff()) return { redirect: '/staff/login' };
    const u = NL.user();
    if (adminOnly && (!u || u.role !== 'admin')) return { redirect: '/staff' };
    return null;
  }
  const isAdmin = () => (NL.user() || {}).role === 'admin';
  const page = (title, navKey, node, extra) => Object.assign({ title, kind: 'staff', navKey, back: '/staff', node }, extra || {});

  /* ---------- Кіру ---------- */
  NL.route('/staff/login', async () => {
    if (NL.isStaff()) return { redirect: '/staff' };
    const login = h('input', { class: 'input', autocomplete: 'username', autocapitalize: 'off', spellcheck: false, maxLength: 40 });
    const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', maxLength: 100 });
    const btn = h('button', { type: 'submit', class: 'btn primary wide' }, t('login.submit'));
    return {
      title: t('login.title'), kind: 'staff', back: '/', nav: false,
      node: h('div', { class: 'page narrow stack' },
        h('div', { class: 'center-text stack-s login-head' },
          h('div', { class: 'login-mark' }, icon('lock', 28)),
          h('h2', { class: 'h2' }, t('login.heading')),
          h('p', { class: 'muted' }, t('login.lead'))),
        h('form', { class: 'card pad stack', onsubmit: async e => {
          e.preventDefault();
          btn.disabled = true;
          try {
            const r = await API.call('login', { login: login.value, password: pass.value });
            Store.set('token', r.token); Store.set('user', r.user);
            NL.Push.sync('staff');
            NL.go('/staff');
          } catch (err) { NL.toastErr(err); btn.disabled = false; pass.value = ''; pass.focus(); }
        } }, field('login.login', login, null, true), field('login.password', pass, null, true), btn))
    };
  });

  function logout() {
    /* Ортақ компьютерде шыққан қызметкердің хабарлары қалмауы керек */
    NL.Push.off('staff', true);
    API.call('logout').catch(() => { /* - */ });
    Store.del('token'); Store.del('user');
    NL.go('/staff/login');
  }

  function accountSheet() {
    const u = NL.user();
    const oldP = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
    const newP = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
    let close;
    close = NL.sheet(h('div', { class: 'stack' },
      h('div', { class: 'row gap' }, h('span', { class: 'avatar' }, (u.name || '?').slice(0, 1)),
        h('div', null, h('b', null, u.name), h('div', { class: 'muted small' }, u.login + ' · ' + t('role.' + u.role)))),
      h('form', { class: 'stack', onsubmit: async e => {
        e.preventDefault();
        try { await API.call('changeOwnPassword', { oldPassword: oldP.value, newPassword: newP.value }); NL.toast(t('account.changed'), 'ok'); close(); } catch (err) { NL.toastErr(err); }
      } },
      h('h3', { class: 'sheet-title' }, t('account.password')),
      field('account.old', oldP, null, true), field('account.new', newP, 'account.newHint', true),
      h('button', { class: 'btn primary', type: 'submit' }, t('common.save'))),
      h('button', { class: 'btn ghost', onclick: () => { close(); logout(); } }, icon('logout', 20), t('account.logout'))));
  }

  /* ---------- Басқару тақтасы ---------- */
  function orderCard(o) {
    return h('a', { class: 'card order-card press', href: '#/staff/order/' + encodeURIComponent(o.id) },
      h('div', { class: 'row between' }, h('b', { class: 'order-id' }, o.id), NL.statusBadge(o.status)),
      h('p', { class: 'order-first' }, o.firstTitle, o.firstAuthor ? h('span', { class: 'muted' }, ' · ' + o.firstAuthor) : null),
      h('div', { class: 'meta' },
        h('span', null, icon('user', 16), o.readerName || t('staff.ticketN', { n: o.ticket })),
        h('span', null, icon('book', 16), NL.plural('order.items', o.count)),
        o.visitDate ? h('span', null, icon('calendar', 16), NL.fmtDay(o.visitDate) + ' · ' + hmText(o.visitTime)) : h('span', null, icon('clock', 16), NL.fmtDateTime(o.updatedAt))),
      o.deferredCount ? h('span', { class: 'tag tag-alternative' }, t('staff.deferred', { n: o.deferredCount })) : null);
  }

  NL.route('/staff', async () => {
    const g = guard(); if (g) return g;
    const d = await API.call('dashboard');
    const u = NL.user();
    let status = Store.get('staffFilter', '');
    let q = '';
    const listBox = h('div', { class: 'stack' });
    const chipsRow = h('div', { class: 'chips', hidden: !status });

    function drawList() {
      const qq = q.trim().toLowerCase();
      const list = d.orders.filter(o => (!status || o.status === status) &&
        (!qq || [o.id, o.ticket, o.readerName, o.firstTitle, o.firstAuthor].join(' ').toLowerCase().indexOf(qq) >= 0));
      listBox.replaceChildren(...(list.length ? list.map(orderCard) : [NL.empty('staff.emptyList')]));
      chipsRow.replaceChildren(...[''].concat(NL_STATUSES_CLIENT).map(s => h('button', {
        class: 'chip ' + (s === status ? 'tone-blue on' : 'tone-plain'), onclick: () => { status = s; Store.set('staffFilter', s); drawList(); }
      }, s ? t('status.' + s) : t('orders.f.all'))));
    }
    const countCard = (key, n, ic, tone, onClick) => h('button', { class: 'card count-card press tone-' + tone, onclick: onClick },
      h('span', { class: 'count-ic' }, icon(ic, 20)), h('b', { class: 'count-n' }, String(n)), h('span', { class: 'count-l' }, t(key)));
    const setFilter = s => { status = s; Store.set('staffFilter', s); chipsRow.hidden = false; drawList(); };

    const search = h('div', { class: 'search-pill' }, icon('search', 20),
      h('input', { type: 'search', placeholder: t('staff.searchPh'), oninput: e => { q = e.target.value; drawList(); } }),
      h('button', { class: 'circle-btn sm soft', 'aria-label': t('staff.filter'), onclick: () => { chipsRow.hidden = !chipsRow.hidden; } }, icon('filter', 18)));

    drawList();

    const userRow = h('div', { class: 'row between user-row' },
      h('button', { class: 'user-chip press', onclick: accountSheet }, h('span', { class: 'avatar' }, (u.name || '?').slice(0, 1)),
        h('span', null, h('b', null, u.name), h('small', { class: 'muted' }, t('role.' + u.role)))),
      h('div', { class: 'row gap-s' },
        h('a', { class: 'circle-btn', href: '#/staff/readers', title: t('readers.title'), 'aria-label': t('readers.title') }, icon('phone', 20)),
        isAdmin() ? h('a', { class: 'circle-btn', href: '#/staff/users', title: t('nav.users'), 'aria-label': t('nav.users') }, icon('users', 20)) : null,
        isAdmin() ? h('a', { class: 'circle-btn', href: '#/staff/settings', title: t('nav.settings'), 'aria-label': t('nav.settings') }, icon('sliders', 20)) : null,
        h('button', { class: 'circle-btn', onclick: logout, title: t('account.logout'), 'aria-label': t('account.logout') }, icon('logout', 20))));

    const acceptInfo = h('div', { class: 'row gap wrap' },
      h('span', { class: 'accept-pill ' + (d.accept.open ? 'open' : 'closed') }, h('i', { class: 'dot' }),
        d.accept.open ? t('accept.open', { end: hmText(d.accept.end) }) : t('accept.closed')),
      d.closedToday ? h('span', { class: 'tag tag-notfound' }, t('set.closedToday')) : null);

    /* Оң баған (кең экранда): бүгінгі түн мен соңғы хабарлар */
    let side = h('div', { class: 'stack' });
    try {
      const [tn, nf] = await Promise.all([API.call('tonight'), API.call('staffNotifications')]);
      NL.setUnread(nf.unread);
      side = h('div', { class: 'stack' }, NL.pushCard('staff'),
        h('div', { class: 'card pad stack-s' },
          h('div', { class: 'row between' }, h('h3', { class: 'card-title' }, icon('lamp', 20), t('tonight.title')), h('a', { class: 'link-btn', href: '#/staff/tonight' }, t('common.all'))),
          tn.orders.length ? tn.orders.slice(0, 6).map(o => h('a', { class: 'tonight-mini press', href: '#/staff/order/' + encodeURIComponent(o.id) },
            h('b', { class: 'time' }, hmText(o.visitTime)), h('span', null, o.readerName), NL.statusBadge(o.status)))
            : h('p', { class: 'muted' }, t('tonight.empty'))),
        h('div', { class: 'card list-card' },
          h('div', { class: 'row between pad-x' }, h('h3', { class: 'card-title' }, icon('bell', 20), t('notifs.title')), h('a', { class: 'link-btn', href: '#/staff/notifications' }, t('common.all'))),
          nf.items.length ? nf.items.slice(0, 5).map(n => NL.notifRow(n, true)) : h('p', { class: 'muted pad-x' }, t('notifs.empty'))));
    } catch (e) { /* - */ }

    return page(t('staff.panel'), '/staff', h('div', { class: 'page wide stack' },
      userRow,
      acceptInfo,
      d.counts.overdue ? h('a', { class: 'warn-banner press', href: '#/staff/returns' }, icon('alert', 20), h('span', { class: 'grow' }, t('hand.overdueBanner', { n: d.counts.overdue })), icon('arrowRight', 18)) : null,
      h('div', { class: 'count-grid' },
        countCard('count.fresh', d.counts.fresh, 'plus', 'blue', () => setFilter('new')),
        countCard('count.awaiting', d.counts.awaiting, 'clock', 'lav', () => setFilter('awaiting_choice')),
        countCard('count.tonight', d.counts.tonight, 'lamp', 'green', () => NL.go('/staff/tonight')),
        countCard('count.toReturn', d.counts.toReturn, 'rotate', 'sky', () => NL.go('/staff/returns'))),
      h('div', { class: 'two-col' },
        h('div', { class: 'stack' }, search, chipsRow, listBox),
        h('aside', { class: 'side' }, side))), { home: true, back: null });
  });
  const NL_STATUSES_CLIENT = ['new', 'processing', 'awaiting_choice', 'confirmed', 'ready', 'issued', 'completed', 'returned_to_shelf', 'cancelled'];

  /* ---------- Тапсырыс беті ---------- */
  NL.route('/staff/order/:id', async id => {
    const g = guard(); if (g) return g;
    let o = await API.call('getOrder', { orderId: id });
    const root = h('div', { class: 'page wide' });

    function draw() {
      const editable = ['new', 'processing', 'awaiting_choice'].indexOf(o.status) >= 0;
      const info = h('div', { class: 'card pad stack-s' },
        h('div', { class: 'row between' }, h('div', { class: 'order-big' }, o.id), NL.statusBadge(o.status)),
        h('div', { class: 'kv' },
          kv('staff.ticket', o.ticket), kv('staff.reader', o.readerName || '—'),
          o.phone ? kv('staff.phone', h('a', { class: 'link', href: 'tel:' + o.phone }, NL.phoneText(o.phone))) : null,
          kv('staff.created', NL.fmtDateTime(o.createdAt)), kv('staff.workDate', o.workDate ? NL.fmtDay(o.workDate) : '—'),
          o.visitDate ? kv('order.visit', NL.fmtDay(o.visitDate, true) + ' · ' + hmText(o.visitTime)) : null,
          o.assignedTo ? kv('staff.assigned', o.assignedTo) : null,
          o.deferredCount ? kv('staff.deferredTimes', String(o.deferredCount)) : null,
          o.note ? kv('staff.note', o.note) : null,
          kv('staff.readerLang', t('lang.full.' + (o.lang || 'kk')))));

      const reqs = h('div', { class: 'card pad stack-s' },
        h('h3', { class: 'card-title' }, t('order.requested')),
        o.requests.map(q => h('div', { class: 'req-row' },
          h('b', null, q.n + '. ' + q.title),
          h('span', { class: 'muted small' }, [q.author, q.year, t('booklang.' + q.language), q.subject, q.isbn ? 'ISBN ' + q.isbn : ''].filter(Boolean).join(' · ')),
          q.comment ? h('span', { class: 'small' }, '“' + q.comment + '”') : null)));

      const actions = o.status === 'issued' ? null : h('div', { class: 'card pad stack-s' }, h('h3', { class: 'card-title' }, t('staff.actions')), h('div', { class: 'row gap wrap' }, actionButtons()));

      const history = h('details', { class: 'card pad details' },
        h('summary', null, t('staff.history'), h('span', { class: 'muted' }, ' · ' + o.history.length)),
        h('div', { class: 'stack-s' }, o.history.map(l => h('div', { class: 'hist' },
          h('span', { class: 'muted small' }, NL.fmtDateTime(l.ts) + ' · ' + actorText(l)),
          h('span', null, t('action.' + l.action), l.toStatus && l.fromStatus !== l.toStatus ? h('span', { class: 'muted' }, ' → ' + t('status.' + l.toStatus)) : null)))));

      const right = editable ? builder() : selectedView();
      root.replaceChildren(h('div', { class: 'two-col order-cols' },
        h('div', { class: 'stack' }, handover(), info, actions, reqs, history),
        h('div', { class: 'stack' }, right)));
    }

    /* Беру және қайтару: QR оқылған сәтте беттің ең жоғарғы жағында тұрады */
    function handover() {
      const books = o.offers.filter(f => f.selected), left = books.filter(f => !f.returned);
      const give = o.status === 'ready' || o.status === 'confirmed';
      if (!books.length || !(give || o.status === 'issued' || (o.status === 'completed' && o.returnedAt))) return null;
      const send = async (action, data, okKey) => {
        try { o = await API.call(action, Object.assign({ orderId: o.id }, data)); NL.toast(t(okKey), 'ok'); draw(); } catch (e) { NL.toastErr(e); }
      };
      const row = f => h('div', { class: 'return-row' + (f.returned ? ' done' : '') },
        h('div', { class: 'draft-main' }, h('b', null, f.title), h('span', { class: 'muted small' }, bookLine(f))),
        o.status === 'issued' && !f.returned && left.length > 1
          ? h('button', { class: 'btn sm soft', onclick: () => send('returnItems', { offerIds: [f.id] }, 'hand.itemBack') }, icon('check', 16), t('hand.back')) : null,
        f.returned ? h('span', { class: 'tag tag-found' }, icon('check', 12), t('hand.isBack')) : null);
      const titleKey = give ? 'hand.giveTitle' : o.status === 'issued' ? 'hand.backTitle' : 'hand.doneTitle';
      return h('div', { class: 'card pad stack-s' },
        h('div', { class: 'row between wrap gap-s' }, h('h3', { class: 'card-title' }, icon(give ? 'book' : o.status === 'issued' ? 'rotate' : 'check', 20), t(titleKey)),
          o.overdue ? h('span', { class: 'tag tag-late' }, icon('alert', 12), t('hand.overdue')) : null),
        h('p', null, h('b', null, o.readerName || '—'), h('span', { class: 'muted' }, ' · ' + t('staff.ticketN', { n: o.ticket }))),
        give ? h('p', { class: 'muted' }, t('hand.giveHint')) : NL.handTimes(o),
        h('div', null, books.map(row)),
        give ? h('button', { class: 'btn primary wide', onclick: () => send('transition', { to: 'issued' }, 'hand.given') }, icon('check', 20), t('hand.give', { n: books.length })) : null,
        o.status === 'issued' ? h('button', { class: 'btn primary wide', onclick: async () => {
          if (!await NL.confirmSheet(t(left.length > 1 ? 'hand.allAsk' : 'hand.oneAsk', { n: left.length }), t('hand.allAskText'), t('hand.yes'))) return;
          send('returnItems', {}, 'hand.allBack');
        } }, icon('check', 20), t(left.length > 1 ? 'hand.all' : 'hand.last', { n: left.length })) : null,
        o.status === 'completed' ? h('a', { class: 'btn soft wide', href: '#/staff/scan' }, icon('qr', 20), t('hand.next')) : null);
    }

    function kv(k, v) { return h('div', { class: 'kv-row' }, h('span', { class: 'muted' }, t(k)), h('span', null, v)); }

    function actionButtons() {
      const b = [];
      const tr = (to, cls, key, ask) => h('button', { class: 'btn ' + cls, onclick: async () => {
        let note = '';
        if (ask) {
          const ok = await NL.confirmSheet(t(key + 'Ask'), t(key + 'AskText'), t(key), to === 'cancelled');
          if (!ok) return;
        }
        try { o = await API.call('transition', { orderId: o.id, to, note }); NL.toast(t('staff.updated'), 'ok'); draw(); } catch (e) { NL.toastErr(e); }
      } }, t(key));
      if (o.status === 'new') b.push(tr('processing', 'primary', 'act.take'));
      if (o.status === 'confirmed') b.push(tr('ready', 'primary', 'act.ready'));
      if (o.status === 'confirmed' || o.status === 'ready') b.push(tr('returned_to_shelf', 'soft', 'act.noShow', true));
      if (['new', 'processing', 'awaiting_choice', 'confirmed', 'ready'].indexOf(o.status) >= 0) b.push(tr('cancelled', 'ghost danger-text', 'act.cancel', true));
      if (o.status === 'confirmed' || o.status === 'ready') b.push(h('button', { class: 'btn soft', onclick: printSlip }, icon('printer', 18), t('qr.slip')));
      if (!b.length) b.push(h('p', { class: 'muted' }, t('staff.noActions')));
      return b;
    }

    /* Бронь парағы: кітаптың арасына салынады. Билет нөмірі мен аты-жөні жазылмайды */
    async function printSlip() {
      try {
        const code = await NL.qr(NL.orderUrl(o.id));
        NL.print(h('div', { class: 'slip' }, code, h('div', null,
          h('h2', null, o.id), h('p', null, t('order.visit') + ': ' + NL.fmtDay(o.visitDate, true) + ' · ' + hmText(o.visitTime)),
          h('ol', null, o.offers.filter(f => f.selected).map(f => h('li', null, f.title, f.author ? ' · ' + f.author : '', f.shelf ? h('b', null, ' · ' + f.shelf) : null))))));
      } catch (e) { NL.toastErr(e); }
    }

    const heldTag = f => (f.heldBy ? h('a', { class: 'tag tag-notfound', href: '#/staff/order/' + encodeURIComponent(f.heldBy.id) },
      icon('alert', 12), t(f.heldBy.exact ? 'offer.heldExact' : 'offer.heldShelf', { id: f.heldBy.id })) : null);
    const bookLine = f => [f.author, f.year, f.shelf, f.catalogId ? t('offer.invN', { n: f.catalogId }) : ''].filter(Boolean).join(' · ');

    /* Тізім құрастырушы: кітапханашы әдебиетті кітапхананың өз каталогынан іздеп, мәліметін жазады не скринін қосады */
    let draft = o.offers.map(f => Object.assign({}, f));
    function builder() {
      const box = h('div', { class: 'stack' });
      const draftBox = h('div', { class: 'card pad stack-s' });
      function drawAsk() {
        box.replaceChildren(...o.requests.map(q => {
          const mine = draft.filter(f => f.n === q.n);
          const text = [q.title, q.author].filter(Boolean).join(' ');
          return h('div', { class: 'card pad stack-s' },
            h('div', { class: 'row between' }, h('b', null, q.n + '. ' + q.title, h('span', { class: 'muted' }, q.author ? ' · ' + q.author : '')),
              mine.length ? h('span', { class: 'tag tag-found' }, icon('check', 12), t('offer.answered', { n: mine.length })) : null),
            h('div', { class: 'row gap-s wrap' },
              h('button', { class: 'chip tone-green', onclick: () => offerSheet({ n: q.n, kind: 'found', title: q.title, author: q.author, year: q.year }) }, icon('check', 14), t('offer.kind.found')),
              h('button', { class: 'chip tone-lav', onclick: () => offerSheet({ n: q.n, kind: 'alternative' }) }, icon('shuffle', 14), t('offer.kind.alternative')),
              h('button', { class: 'chip tone-plain', onclick: () => { draft = draft.filter(f => f.n !== q.n || f.kind !== 'notfound'); addDraft({ n: q.n, kind: 'notfound', title: q.title, author: q.author, year: q.year }); } }, icon('x', 14), t('offer.markNotFound')),
              h('button', { class: 'chip tone-plain', onclick: async () => { try { await navigator.clipboard.writeText(text); NL.toast(t('offer.copied')); } catch (e) { NL.toast(text); } } }, icon('copy', 14), t('offer.copy'))));
        }));
      }
      function drawDraft() {
        drawAsk();
        draftBox.replaceChildren(
          h('h3', { class: 'card-title' }, t('offer.listTitle'), h('span', { class: 'muted' }, ' · ' + draft.length)),
          ...(o.status === 'awaiting_choice' ? [h('p', { class: 'note' }, icon('info', 16), t('offer.resendNote'))] : []),
          ...(draft.length ? draft.map((f, i) => h('div', { class: 'draft-row' },
            NL.thumb(f.imageUrl),
            h('div', { class: 'draft-main' },
              h('div', { class: 'row gap-s wrap' }, h('span', { class: 'tag tag-' + f.kind }, t('offer.kind.' + f.kind)), h('span', { class: 'muted small' }, '№' + f.n),
                f.selected ? h('span', { class: 'tag tag-found' }, icon('check', 12), t('offer.readerPicked')) : null, heldTag(f)),
              h('b', null, f.title),
              h('span', { class: 'muted small' }, bookLine(f)),
              f.note ? h('span', { class: 'small' }, f.note) : null),
            f.kind !== 'notfound' ? h('button', { class: 'circle-btn sm soft', 'aria-label': t('common.edit'), onclick: () => offerSheet(f, i) }, icon('edit', 16)) : null,
            h('button', { class: 'circle-btn sm soft', 'aria-label': t('common.remove'), onclick: () => { draft.splice(i, 1); drawDraft(); } }, icon('trash', 16))))
            : [h('p', { class: 'muted' }, t('offer.emptyDraft'))]),
          h('div', { class: 'row gap end wrap' },
            h('button', { class: 'btn soft', onclick: () => save(false) }, t('offer.saveDraft')),
            h('button', { class: 'btn primary', onclick: () => save(true) }, icon('arrowRight', 18), t('offer.send'))));
      }
      function addDraft(f, i) {
        if (i == null) draft.push(f); else draft[i] = f;
        drawDraft(); NL.toast(t(i == null ? 'offer.added' : 'offer.changed'));
      }

      function offerSheet(cur, index) {
        const val = (k, attrs) => h('input', Object.assign({ class: 'input', value: cur[k] || '' }, attrs || {}));
        const f = { title: val('title', { maxLength: 300 }), author: val('author', { maxLength: 200 }), year: val('year', { inputmode: 'numeric', maxLength: 10 }),
          shelf: val('shelf', { maxLength: 80 }), catalogId: val('catalogId', { maxLength: 60 }), note: val('note', { maxLength: 500 }) };
        let shot = cur.imageUrl || '', fresh = false;
        const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (file.files[0]) take(file.files[0]); file.value = ''; } });
        const shotBox = h('div', { class: 'shot-box' });
        async function take(blob) {
          try { shot = await NL.toJpeg(blob); fresh = true; drawShot(); } catch (e) { NL.toastErr(e); }
        }
        function drawShot() {
          shotBox.replaceChildren(shot ? h('img', { src: shot, alt: t('offer.image') }) : h('p', { class: 'muted' }, t('offer.imageHint')),
            h('div', { class: 'row gap-s wrap' },
              h('button', { type: 'button', class: 'btn soft sm', onclick: () => file.click() }, icon('image', 16), t(shot ? 'offer.imageReplace' : 'offer.imageAdd')),
              shot ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { shot = ''; fresh = false; drawShot(); } }, icon('trash', 16), t('common.remove')) : null));
        }
        drawShot();
        const onPaste = e => {
          const it = [...((e.clipboardData || {}).items || [])].find(x => x.type.indexOf('image/') === 0);
          if (it) { e.preventDefault(); take(it.getAsFile()); }
        };
        document.addEventListener('paste', onPaste);
        const btn = h('button', { class: 'btn primary', type: 'submit' }, t(index == null ? 'common.add' : 'common.save'));
        const close = NL.sheet(h('form', { class: 'stack', onsubmit: async e => {
          e.preventDefault();
          const ask = o.requests.find(q => q.n === cur.n) || {};
          if (!f.title.value.trim() && !shot) { f.title.focus(); NL.toast(t('offer.needOne'), 'error'); return; }
          btn.disabled = true;
          try {
            let image = shot ? cur.image || '' : '', imageUrl = shot;
            if (fresh) { const r = await API.call('offerImage', { orderId: o.id, jpeg: shot.split(',')[1] }); image = r.image; }
            const next = { n: cur.n, kind: cur.kind, image, imageUrl };
            for (const k in f) next[k] = f[k].value.trim();
            if (!next.title) next.title = ask.title || '';
            addDraft(next, index); close();
          } catch (err) { NL.toastErr(err); btn.disabled = false; }
        } },
        h('h3', { class: 'sheet-title' }, t('offer.kind.' + cur.kind) + ' · №' + cur.n),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('offer.image')), shotBox, file, h('span', { class: 'field-hint' }, t('offer.imageSafe'))),
        field('form.title', f.title), field('form.author', f.author),
        h('div', { class: 'grid2' }, field('form.year', f.year), field('offer.shelf', f.shelf)),
        field('offer.inv', f.catalogId, 'offer.invHint'), field('offer.note', f.note), btn), { onClose: () => document.removeEventListener('paste', onPaste) });
      }

      async function save(send) {
        if (send && !draft.length) { NL.toast(t('err.offers_empty'), 'error'); return; }
        if (send && !(await NL.confirmSheet(t('offer.sendAsk'), t('offer.sendAskText'), t('offer.send')))) return;
        try {
          o = await API.call('saveOffers', { orderId: o.id, offers: draft.map(f => Object.assign({}, f, { imageUrl: undefined })), send });
          draft = o.offers.map(f => Object.assign({}, f));
          NL.toast(send ? t('offer.sent') : t('offer.saved'), 'ok');
          draw();
        } catch (e) { NL.toastErr(e); }
      }
      drawDraft();
      return h('div', { class: 'stack' }, h('h3', { class: 'section-title' }, t('offer.builder')), h('p', { class: 'muted' }, t('offer.builderHint')), box, draftBox);
    }

    function selectedView() {
      const sel = o.offers.filter(f => f.selected);
      const other = o.offers.filter(f => !f.selected);
      return h('div', { class: 'stack' },
        h('h3', { class: 'section-title' }, t('staff.selectedByReader'), h('span', { class: 'muted' }, ' · ' + sel.length)),
        sel.length ? h('div', { class: 'book-grid' }, sel.map(f => NL.bookCard(f, {
          compact: true, badge: heldTag(f) || (f.catalogId ? h('span', { class: 'tag tag-found' }, t('offer.invN', { n: f.catalogId })) : null)
        }))) : NL.empty('staff.nothingSelected'),
        other.length ? h('details', { class: 'card pad details' }, h('summary', null, t('staff.notSelected'), h('span', { class: 'muted' }, ' · ' + other.length)),
          other.map(f => h('div', { class: 'req-row' }, h('b', null, f.title), h('span', { class: 'muted small' }, t('offer.kind.' + f.kind) + (f.shelf ? ' · ' + f.shelf : ''))))) : null);
    }

    draw();
    return page(o.id, '/staff', root);
  });

  function actorText(l) {
    if (l.actorType === 'reader') return t('log.reader', { n: l.actor });
    if (l.actorType === 'account') return t('log.account');
    if (l.actorType === 'system') return t('log.system');
    return l.actor;
  }

  /* ---------- Бүгінгі түн ---------- */
  NL.route('/staff/tonight', async () => {
    const g = guard(); if (g) return g;
    const r = await API.call('tonight');
    const list = h('div', { class: 'stack' });
    function draw(orders) {
      list.replaceChildren(...(orders.length ? orders.map(o => {
        const btn = (to, key, cls) => h('button', { class: 'btn sm ' + cls, onclick: async () => {
          try { await API.call('transition', { orderId: o.id, to }); const n = await API.call('tonight'); draw(n.orders); NL.toast(t('staff.updated'), 'ok'); } catch (e) { NL.toastErr(e); }
        } }, t(key));
        return h('div', { class: 'card pad tonight-card' },
          h('div', { class: 'tonight-time' }, h('b', null, hmText(o.visitTime))),
          h('div', { class: 'stack-s grow' },
            h('div', { class: 'row between wrap' }, h('b', null, o.readerName), NL.statusBadge(o.status)),
            h('a', { class: 'muted small', href: '#/staff/order/' + encodeURIComponent(o.id) }, o.id + ' · ' + t('staff.ticketN', { n: o.ticket })),
            h('ul', { class: 'mini-list' }, o.items.map(i => h('li', null, h('span', null, i.title), i.shelf ? h('span', { class: 'shelf' }, i.shelf) : null))),
            h('div', { class: 'row gap wrap' },
              o.status === 'confirmed' ? btn('ready', 'act.ready', 'soft') : null,
              o.status !== 'issued' ? btn('issued', 'act.issued', 'primary')
                : h('a', { class: 'btn sm primary', href: '#/staff/order/' + encodeURIComponent(o.id) }, icon('rotate', 16), t('hand.accept')))));
      }) : [NL.empty('tonight.empty', 'night')]));
    }
    draw(r.orders);
    return page(t('tonight.title'), '/staff/tonight', h('div', { class: 'page stack' },
      h('p', { class: 'muted' }, t('tonight.lead', { date: NL.fmtDay(r.date, true) })), list));
  });

  /* ---------- Сөреге қайтару ---------- */
  NL.route('/staff/returns', async () => {
    const g = guard(); if (g) return g;
    const r = await API.call('returnList');
    const box = h('div', { class: 'stack' });
    const out = r.out.map(o => h('a', { class: 'card pad stack-s press', href: '#/staff/order/' + encodeURIComponent(o.id) },
      h('div', { class: 'row between wrap gap-s' }, h('b', null, o.readerName || o.id),
        o.overdue ? h('span', { class: 'tag tag-late' }, icon('alert', 12), t('hand.overdue')) : NL.statusBadge('issued')),
      h('div', { class: 'muted small' }, [o.id, t('staff.ticketN', { n: o.ticket }), NL.fmtDay(o.visitDate), o.phone ? NL.phoneText(o.phone) : ''].filter(Boolean).join(' · ')),
      h('ul', { class: 'mini-list' }, o.items.map(i => h('li', null, h('span', null, i.title), i.shelf ? h('span', { class: 'shelf' }, i.shelf) : null)))));
    function draw(groups) {
      box.replaceChildren(...(groups.length ? groups.map(gr => h('div', { class: 'card pad stack-s' },
        h('div', { class: 'row between wrap' }, h('a', { href: '#/staff/order/' + encodeURIComponent(gr.id) }, h('b', null, gr.id)),
          h('span', { class: 'muted small' }, (gr.readerName || '') + (gr.visitDate ? ' · ' + NL.fmtDay(gr.visitDate) : ''))),
        gr.items.map(i => h('div', { class: 'return-row' + (i.returned ? ' done' : '') },
          h('div', { class: 'draft-main' }, h('b', null, i.title), h('span', { class: 'muted small' }, [i.author, i.shelf].filter(Boolean).join(' · '))),
          i.returned ? h('span', { class: 'tag tag-found' }, icon('check', 12), t('returns.done'))
            : h('button', { class: 'btn sm primary', onclick: async () => {
              try { const n = await API.call('markReturned', { offerId: i.offerId }); draw(n.groups); NL.toast(t('returns.marked'), 'ok'); } catch (e) { NL.toastErr(e); }
            } }, icon('check', 16), t('returns.mark')))))) : [NL.empty('returns.empty')]));
    }
    draw(r.groups);
    return page(t('returns.title'), '/staff/returns', h('div', { class: 'page stack' },
      h('h3', { class: 'section-title' }, t('returns.outTitle'), h('span', { class: 'muted' }, ' · ' + out.length)),
      h('p', { class: 'muted' }, t('returns.outLead')),
      out.length ? out : h('div', { class: 'card pad' }, h('p', { class: 'muted' }, t('returns.outEmpty'))),
      h('h3', { class: 'section-title' }, t('returns.shelfTitle'), h('span', { class: 'muted' }, ' · ' + r.groups.length)),
      h('p', { class: 'muted' }, t('returns.lead')), box));
  });

  /* ---------- QR сканер ---------- */
  NL.route('/staff/scan', async () => {
    const g = guard(); if (g) return g;
    const video = h('video', { class: 'scan-video', muted: true, playsInline: true, hidden: true });
    video.setAttribute('playsinline', '');
    const hint = h('p', { class: 'muted' }, t('scan.hint'));
    const btn = h('button', { class: 'btn primary wide', onclick: () => start() }, icon('camera', 20), t('scan.start'));
    let last = '';
    function open(n) { if (navigator.vibrate) navigator.vibrate(60); NL.go('/staff/order/' + n); }
    async function start() {
      btn.disabled = true;
      try {
        if (!navigator.mediaDevices) throw new Error('no camera');
        await NL.scan(video, text => {
          const n = NL.orderFromCode(text);
          if (n) open(n);
          else if (text !== last) { last = text; NL.toast(t('scan.other'), 'error'); }
        });
        video.hidden = false; btn.hidden = true;
        hint.textContent = t('scan.aim');
        Store.set('scanOk', true);
      } catch (e) {
        console.warn(e); Store.del('scanOk'); btn.disabled = false;
        hint.textContent = t(e && e.name === 'NotAllowedError' ? 'scan.denied' : 'scan.noCamera');
      }
    }
    /* Қол сканері де осы өріске жазады */
    const input = h('input', { class: 'input', placeholder: t('form.orderPh'), autocomplete: 'off', maxLength: 200 });
    if (Store.get('scanOk', false)) start();
    return page(t('scan.title'), '/staff/scan', h('div', { class: 'page stack' },
      h('div', { class: 'card pad stack' }, video, hint, btn),
      h('form', { class: 'card pad stack', onsubmit: e => {
        e.preventDefault();
        const n = NL.orderFromCode(input.value, true);
        if (n) open(n); else { NL.toast(t('scan.badNumber'), 'error'); input.select(); }
      } }, field('scan.manual', input, 'scan.manualHint'), h('button', { class: 'btn soft', type: 'submit' }, t('scan.open')))));
  });

  /* ---------- Журнал ---------- */
  NL.route('/staff/log', async () => {
    const g = guard(); if (g) return g;
    const f = Store.get('logFilter', { from: '', to: '', actor: '', status: '', orderId: '' });
    let data = await API.call('log', f);
    const from = h('input', { class: 'input', type: 'date', value: f.from });
    const to = h('input', { class: 'input', type: 'date', value: f.to });
    const actor = h('select', { class: 'input' }, h('option', { value: '' }, t('log.allStaff')), data.actors.map(a => h('option', { value: a, selected: a === f.actor }, a)));
    const status = h('select', { class: 'input' }, h('option', { value: '' }, t('log.allStatus')), NL_STATUSES_CLIENT.map(s => h('option', { value: s, selected: s === f.status }, t('status.' + s))));
    const orderId = h('input', { class: 'input', value: f.orderId, placeholder: t('form.orderPh') });
    const tableBox = h('div');
    const total = h('span', { class: 'muted small' });

    const header = () => [t('log.col.time'), t('log.col.actor'), t('log.col.order'), t('log.col.action'), t('log.col.from'), t('log.col.to'), t('log.col.details')];
    const rowOf = l => [l.time, actorText(l), l.orderId, t('action.' + l.action), l.fromStatus ? t('status.' + l.fromStatus) : '', l.toStatus ? t('status.' + l.toStatus) : '', l.details];
    function draw() {
      total.textContent = t('log.total', { n: data.total });
      tableBox.replaceChildren(data.items.length ? h('div', { class: 'card table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, header().map(c => h('th', null, c)))),
        h('tbody', null, data.items.slice(0, 500).map(l => h('tr', null, rowOf(l).map((c, i) => h('td', { 'data-label': header()[i] }, i === 4 || i === 5 ? (c ? h('span', { class: 'badge st-' + (i === 4 ? l.fromStatus : l.toStatus) }, c) : '') : c))))))) : NL.empty('log.empty'));
    }
    draw();
    const apply = async () => {
      const nf = { from: from.value, to: to.value, actor: actor.value, status: status.value, orderId: orderId.value };
      Store.set('logFilter', nf);
      try { data = await API.call('log', nf); draw(); } catch (e) { NL.toastErr(e); }
    };
    const stamp = () => NL.localToday();
    return page(t('log.title'), '/staff/log', h('div', { class: 'page wide stack' },
      h('div', { class: 'card pad stack' },
        h('div', { class: 'filter-grid' },
          field('log.from', from), field('log.to', to), field('log.actor', actor), field('log.status', status), field('form.orderNo', orderId)),
        h('div', { class: 'row gap wrap between' },
          h('button', { class: 'btn primary', onclick: apply }, icon('filter', 18), t('log.apply')),
          h('div', { class: 'row gap-s' },
            h('button', { class: 'btn soft', onclick: () => NL.download('journal-' + stamp() + '.csv', new Blob([NL.toCSV([header()].concat(data.items.map(rowOf)))], { type: 'text/csv;charset=utf-8' })) }, icon('download', 18), 'CSV'),
            h('button', { class: 'btn soft', onclick: () => NL.download('journal-' + stamp() + '.xlsx', NL.toXLSX([header()].concat(data.items.map(rowOf)), t('log.title'))) }, icon('download', 18), 'Excel'))),
        h('p', { class: 'muted' }, icon('lock', 14), ' ', t('log.immutable'))),
      total, tableBox));
  });

  /* ---------- Хабарламалар (кітапханашы) ---------- */
  NL.route('/staff/notifications', async () => {
    const g = guard(); if (g) return g;
    const r = await API.call('staffNotifications');
    if (r.unread) API.call('staffMarkRead').then(() => NL.setUnread(0)).catch(() => { /* - */ });
    return page(t('notifs.title'), '/staff', h('div', { class: 'page stack' }, NL.pushCard('staff', true),
      NL.notifList(r.items, true, ids => API.call('staffHide', { ids }))));
  });

  /* ---------- Тіркелген оқырмандар: іздеу және кіру кодын беру ---------- */
  NL.route('/staff/readers', async () => {
    const g = guard(); if (g) return g;
    const box = h('div', { class: 'stack' });
    const q = h('input', { type: 'search', placeholder: t('readers.ph'), 'aria-label': t('readers.ph'), maxLength: 60 });
    const give = u => h('button', { class: 'btn soft sm', onclick: async () => {
      if (!await NL.confirmSheet(t('readers.codeAsk'), t('readers.codeAskText', { name: u.name }), t('readers.code'))) return;
      try { NL.codeSheet(await API.call('staffReaderCode', { id: u.id }), 'readers.codeText'); } catch (e) { NL.toastErr(e); }
    } }, icon('key', 16), t('readers.code'));
    return page(t('readers.title'), '/staff', h('div', { class: 'page stack' },
      h('p', { class: 'muted' }, t('readers.lead')),
      h('form', { class: 'search-pill', onsubmit: async e => {
        e.preventDefault();
        try {
          const list = (await API.call('staffReaders', { q: q.value })).readers;
          box.replaceChildren(...(list.length ? list.map(u => h('div', { class: 'card pad user-card' }, h('span', { class: 'avatar' }, u.name.slice(0, 1)),
            h('div', { class: 'grow' }, h('b', null, u.name), h('div', { class: 'muted small' }, h('a', { href: 'tel:' + u.phone }, NL.phoneText(u.phone)))), give(u))) : [NL.empty('readers.none')]));
        } catch (err) { NL.toastErr(err); }
      } }, icon('search', 20), q, h('button', { type: 'submit', class: 'circle-btn sm soft', 'aria-label': t('readers.title') }, icon('arrowRight', 18))), box));
  });

  /* ---------- Пайдаланушылар (әкімші) ---------- */
  NL.route('/staff/users', async () => {
    const g = guard(true); if (g) return g;
    let users = (await API.call('users')).users;
    const box = h('div', { class: 'stack' });
    const me = NL.user();
    function draw() {
      box.replaceChildren(...users.map(u => h('div', { class: 'card pad user-card' + (u.active ? '' : ' inactive') },
        h('span', { class: 'avatar' }, u.name.slice(0, 1)),
        h('div', { class: 'grow' }, h('b', null, u.name), h('div', { class: 'muted small' }, u.login + ' · ' + t('role.' + u.role) + (u.active ? '' : ' · ' + t('users.disabled')))),
        h('button', { class: 'circle-btn sm soft', title: t('users.reset'), 'aria-label': t('users.reset'), onclick: () => resetSheet(u) }, icon('key', 16)),
        u.id !== me.id ? switchEl(u.active, async on => {
          try { users = (await API.call('setUserActive', { id: u.id, active: on })).users; draw(); } catch (e) { NL.toastErr(e); }
        }, t('users.active')) : null)));
    }
    function resetSheet(u) {
      const p = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
      let close;
      close = NL.sheet(h('form', { class: 'stack', onsubmit: async e => {
        e.preventDefault();
        try { users = (await API.call('resetPassword', { id: u.id, password: p.value })).users; draw(); close(); NL.toast(t('users.resetDone'), 'ok'); } catch (err) { NL.toastErr(err); }
      } }, h('h3', { class: 'sheet-title' }, t('users.reset') + ': ' + u.name), field('account.new', p, 'account.newHint', true), h('button', { class: 'btn primary', type: 'submit' }, t('common.save'))));
    }
    const f = { login: h('input', { class: 'input', autocapitalize: 'off', spellcheck: false }), name: h('input', { class: 'input' }),
      password: h('input', { class: 'input', type: 'password', autocomplete: 'new-password' }),
      role: h('select', { class: 'input' }, h('option', { value: 'librarian' }, t('role.librarian')), h('option', { value: 'admin' }, t('role.admin'))) };
    draw();
    return page(t('nav.users'), '/staff', h('div', { class: 'page wide' }, h('div', { class: 'two-col' },
      h('div', { class: 'stack' }, h('h3', { class: 'section-title' }, t('users.list')), box),
      h('form', { class: 'card pad stack', onsubmit: async e => {
        e.preventDefault();
        try {
          users = (await API.call('addUser', { login: f.login.value, name: f.name.value, password: f.password.value, role: f.role.value })).users;
          draw(); NL.toast(t('users.added'), 'ok');
          f.login.value = f.name.value = f.password.value = '';
        } catch (err) { NL.toastErr(err); }
      } }, h('h3', { class: 'card-title' }, icon('plus', 20), t('users.add')),
      field('users.name', f.name, null, true), field('login.login', f.login, 'users.loginHint', true),
      field('login.password', f.password, 'account.newHint', true), field('users.role', f.role, null, true),
      h('button', { class: 'btn primary', type: 'submit' }, t('users.addBtn'))))));
  });

  function switchEl(on, onChange, label) {
    const input = h('input', { type: 'checkbox', checked: on, role: 'switch', 'aria-label': label, onchange: e => onChange(e.target.checked) });
    return h('label', { class: 'switch' }, input, h('span', { class: 'slider' }));
  }

  /* ---------- Баптаулар (әкімші) ---------- */
  NL.route('/staff/settings', async () => {
    const g = guard(true); if (g) return g;
    let s = await API.call('getSettings');
    const backupBox = backupCard(await API.call('backupList').catch(() => null));
    const v = s.values;
    const inp = (k, type, attrs) => h('input', Object.assign({ class: 'input', type: type || 'text', value: v[k] || '', name: k }, attrs || {}));
    const F = {
      acceptStart: inp('acceptStart', 'time'), acceptEnd: inp('acceptEnd', 'time'),
      nightStart: inp('nightStart', 'time'), nightEnd: inp('nightEnd', 'time'),
      returnRemindAt: inp('returnRemindAt', 'time'),
      slotMinutes: inp('slotMinutes', 'number', { min: 5, max: 240 }), autoReturnDelayMin: inp('autoReturnDelayMin', 'number', { min: 0, max: 1440 }),
      maxItems: inp('maxItems', 'number', { min: 1, max: 30 }), bookingDaysAhead: inp('bookingDaysAhead', 'number', { min: 0, max: 60 }),
      warnBeforeCloseMin: inp('warnBeforeCloseMin', 'number', { min: 1, max: 240 }), sessionHours: inp('sessionHours', 'number', { min: 1, max: 72 }),
      orderPrefix: inp('orderPrefix', 'text', { maxLength: 6 }),
      holidays: h('textarea', { class: 'input', rows: 3, value: String(v.holidays || '').split(',').filter(Boolean).join('\n'), placeholder: '2027-01-01\n2027-03-22' })
    };
    const wk = String(v.weekendDays || '').split(',').filter(Boolean);
    const days = [1, 2, 3, 4, 5, 6, 0];
    const dayBoxes = days.map(d => h('input', { type: 'checkbox', value: String(d), checked: wk.indexOf(String(d)) >= 0 }));
    const weekend = h('div', { class: 'day-chips' }, days.map((d, i) => h('label', { class: 'day-chip' }, dayBoxes[i], h('span', null, t('day.' + d)))));
    const holidayPick = h('input', { class: 'input', type: 'date' });

    const closedSwitch = switchEl(s.closedToday, async on => {
      try { s = await API.call('setClosedToday', { on }); NL.toast(on ? t('set.closedTodayOn') : t('set.closedTodayOff'), 'ok'); } catch (e) { NL.toastErr(e); }
    }, t('set.closedToday'));

    const group = (titleKey, ic, ...kids) => h('div', { class: 'card pad stack' }, h('h3', { class: 'card-title' }, icon(ic, 20), t(titleKey)), ...kids);
    const fld = (k, hint) => field('set.' + k, F[k], hint ? 'set.' + k + 'Hint' : null);

    return page(t('nav.settings'), '/staff', h('div', { class: 'page wide stack' },
      h('div', { class: 'card pad row between closed-today' },
        h('div', null, h('b', null, t('set.closedToday')), h('p', { class: 'muted' }, t('set.closedTodayHint'))), closedSwitch),
      h('form', { class: 'stack', onsubmit: async e => {
        e.preventDefault();
        const values = {};
        Object.keys(F).forEach(k => { values[k] = F[k].value; });
        values.holidays = F.holidays.value.split(/[\s,;]+/).filter(Boolean).join(',');
        values.weekendDays = dayBoxes.filter(b => b.checked).map(b => b.value).join(',');
        try { s = await API.call('saveSettings', { values }); await API.status(); NL.toast(t('set.saved'), 'ok'); } catch (err) { NL.toastErr(err); }
      } },
      h('div', { class: 'settings-grid' },
        group('set.g.accept', 'clock', h('div', { class: 'grid2' }, fld('acceptStart'), fld('acceptEnd')), fld('warnBeforeCloseMin', true), fld('maxItems'), fld('orderPrefix', true)),
        group('set.g.night', 'lamp', h('div', { class: 'grid2' }, fld('nightStart'), fld('nightEnd')), h('div', { class: 'grid2' }, fld('slotMinutes'), fld('bookingDaysAhead')), fld('returnRemindAt', true), fld('autoReturnDelayMin', true)),
        group('set.g.days', 'calendar', h('span', { class: 'field-label' }, t('set.weekendDays')), weekend,
          field('set.holidays', F.holidays, 'set.holidaysHint'),
          h('div', { class: 'row gap wrap' }, holidayPick, h('button', { type: 'button', class: 'btn soft sm', onclick: () => {
            if (holidayPick.value) F.holidays.value = (F.holidays.value.trim() ? F.holidays.value.trim() + '\n' : '') + holidayPick.value;
          } }, icon('plus', 16), t('common.add')))),
        group('set.g.system', 'sliders', fld('sessionHours'),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: async () => {
            try { const r = await API.call('runTick'); NL.toast(t('set.tickDone', r), 'ok'); } catch (e) { NL.toastErr(e); }
          } }, icon('rotate', 16), t('set.runTick')))),
      h('button', { class: 'btn primary wide', type: 'submit' }, t('common.save'))),
      posterCard(), backupBox));
  });

  /* Кітапхана қабырғасына ілетін QR-код */
  function posterCard() {
    return h('div', { class: 'card pad stack' }, h('h3', { class: 'card-title' }, icon('qr', 20), t('qr.posterTitle')),
      h('p', { class: 'muted' }, t('qr.posterHint')), NL.qrHolder(NL.siteUrl()),
      h('div', null, h('button', { type: 'button', class: 'btn soft', onclick: async () => {
        try {
          const code = await NL.qr(NL.siteUrl());
          NL.print(h('div', { class: 'poster' }, h('h1', null, t('app.name')), h('p', null, t('app.org') + ' · ' + t('app.tag')), code, h('h2', null, t('qr.posterText')), h('p', null, NL.siteUrl().replace(/^https?:\/\//, ''))));
        } catch (e) { NL.toastErr(e); }
      } }, icon('printer', 18), t('qr.print'))));
  }

  /* ---------- Сақтық көшірме ---------- */
  function backupCard(first) {
    const box = h('div', { class: 'card pad stack' });
    const sizeText = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
    const nameTime = n => { const m = n.match(/^nl-(\d{4})-(\d\d)-(\d\d)-(\d\d)-(\d\d)/); return m ? NL.fmtDateTime(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 5, +m[5])) : n; };
    async function save(name) {
      try { const r = await API.call('backupLink', { name }); location.assign(r.url); } catch (e) { NL.toastErr(e); }
    }
    function draw(d) {
      const now = NL.Clock.now() || 0;
      const late = d && (d.failedAt > d.lastAt || (d.lastAt && now - d.lastAt > 36 * 3600000));
      const btn = h('button', { type: 'button', class: 'btn soft', onclick: async () => {
        btn.disabled = true;
        try { await API.call('backupNow'); NL.toast(t('backup.done'), 'ok'); } catch (e) { NL.toastErr(e); }
        draw(await API.call('backupList').catch(() => d));
      } }, icon('archive', 18), t('backup.now'));
      box.replaceChildren(
        h('h3', { class: 'card-title' }, icon('archive', 20), t('backup.title')),
        h('p', { class: 'muted' }, t('backup.hint')),
        h('p', late ? { class: 'warn-text' } : null, !d ? t('backup.unknown') : late ? t('backup.late') : d.lastAt ? t('backup.last', { time: NL.fmtDateTime(d.lastAt) }) : t('backup.none')),
        ...(d ? d.files.slice(0, 5).map(f => h('div', { class: 'row between' }, h('span', null, nameTime(f.name), h('span', { class: 'muted small' }, ' · ' + sizeText(f.bytes))),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => save(f.name) }, icon('download', 16), t('backup.download')))) : []),
        btn);
    }
    draw(first);
    return box;
  }
})();
