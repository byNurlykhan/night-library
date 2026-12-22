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
            NL.go('/staff');
          } catch (err) { NL.toastErr(err); btn.disabled = false; pass.value = ''; pass.focus(); }
        } }, field('login.login', login, null, true), field('login.password', pass, null, true), btn))
    };
  });

  function logout() {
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
      h('div', { class: 'row between muted small wrap' },
        h('span', null, icon('user', 14), ' ', o.readerName || t('staff.ticketN', { n: o.ticket })),
        h('span', null, NL.plural('order.items', o.count) + ' · ' + NL.fmtDateTime(o.updatedAt))),
      o.visitDate ? h('div', { class: 'muted small' }, icon('calendar', 14), ' ', NL.fmtDay(o.visitDate) + ' · ' + hmText(o.visitTime)) : null,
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
      side = h('div', { class: 'stack' },
        h('div', { class: 'card pad stack-s' },
          h('div', { class: 'row between' }, h('h3', { class: 'card-title' }, icon('lamp', 20), t('tonight.title')), h('a', { class: 'link-btn', href: '#/staff/tonight' }, t('common.all'))),
          tn.orders.length ? tn.orders.slice(0, 6).map(o => h('a', { class: 'tonight-mini press', href: '#/staff/order/' + encodeURIComponent(o.id) },
            h('b', { class: 'time' }, hmText(o.visitTime)), h('span', null, o.readerName), NL.statusBadge(o.status)))
            : h('p', { class: 'muted small' }, t('tonight.empty'))),
        h('div', { class: 'card list-card' },
          h('div', { class: 'row between pad-x' }, h('h3', { class: 'card-title' }, icon('bell', 20), t('notifs.title')), h('a', { class: 'link-btn', href: '#/staff/notifications' }, t('common.all'))),
          nf.items.length ? nf.items.slice(0, 5).map(n => NL.notifRow(n, true)) : h('p', { class: 'muted small pad-x' }, t('notifs.empty'))));
    } catch (e) { /* - */ }

    return page(t('staff.panel'), '/staff', h('div', { class: 'page wide stack' },
      userRow,
      acceptInfo,
      h('div', { class: 'count-grid' },
        countCard('count.fresh', d.counts.fresh, 'sparkle', 'blue', () => setFilter('new')),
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

      const actions = h('div', { class: 'card pad stack-s' }, h('h3', { class: 'card-title' }, t('staff.actions')), h('div', { class: 'row gap wrap' }, actionButtons()));

      const history = h('details', { class: 'card pad details' },
        h('summary', null, t('staff.history'), h('span', { class: 'muted' }, ' · ' + o.history.length)),
        h('div', { class: 'stack-s' }, o.history.map(l => h('div', { class: 'hist' },
          h('span', { class: 'muted small' }, NL.fmtDateTime(l.ts) + ' · ' + actorText(l)),
          h('span', null, t('action.' + l.action), l.toStatus && l.fromStatus !== l.toStatus ? h('span', { class: 'muted' }, ' → ' + t('status.' + l.toStatus)) : null)))));

      const right = editable ? builder() : selectedView();
      root.replaceChildren(h('div', { class: 'two-col order-cols' },
        h('div', { class: 'stack' }, info, actions, reqs, history),
        h('div', { class: 'stack' }, right)));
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
      if (o.status === 'ready' || o.status === 'confirmed') b.push(tr('issued', o.status === 'ready' ? 'primary' : 'soft', 'act.issued'));
      if (o.status === 'issued') b.push(tr('completed', 'primary', 'act.completed'));
      if (o.status === 'confirmed' || o.status === 'ready') b.push(tr('returned_to_shelf', 'soft', 'act.noShow', true));
      if (['new', 'processing', 'awaiting_choice', 'confirmed', 'ready'].indexOf(o.status) >= 0) b.push(tr('cancelled', 'ghost danger-text', 'act.cancel', true));
      if (!b.length) b.push(h('p', { class: 'muted small' }, t('staff.noActions')));
      return b;
    }

    /* Тізім құрастырушы: ішкі базадан іздеу, табылғанын, баламасын, табылмағанын белгілеу */
    let draft = o.offers.map(f => Object.assign({}, f));
    function builder() {
      const box = h('div', { class: 'stack' });
      o.requests.forEach(q => {
        const results = h('div', { class: 'stack-s' });
        const input = h('input', { type: 'search', value: q.title + (q.author ? ' ' + q.author : ''), placeholder: t('catalog.searchPh') });
        const run = async () => {
          results.replaceChildren(NL.spinner());
          try {
            const r = await API.call('catalogSearch', { q: input.value || q.isbn || q.title, limit: 8 });
            results.replaceChildren(...(r.items.length ? r.items.map(c => resultRow(c, q)) : [h('p', { class: 'muted small' }, t('catalog.nothing'))]));
          } catch (e) { results.replaceChildren(h('p', { class: 'muted small' }, NL.errText(e))); }
        };
        box.appendChild(h('div', { class: 'card pad stack-s' },
          h('div', { class: 'row between wrap' },
            h('b', null, q.n + '. ' + q.title, h('span', { class: 'muted' }, q.author ? ' · ' + q.author : '')),
            h('button', { class: 'chip tone-plain', onclick: () => addDraft({ n: q.n, kind: 'notfound', title: q.title, author: q.author, year: q.year, shelf: '', note: '' }) },
              icon('x', 14), t('offer.markNotFound'))),
          h('form', { class: 'search-pill', onsubmit: e => { e.preventDefault(); run(); } }, icon('search', 20), input,
            h('button', { class: 'circle-btn sm soft', type: 'submit', 'aria-label': t('common.search') }, icon('arrowRight', 18))),
          results));
        run();
      });
      const draftBox = h('div', { class: 'card pad stack-s' });
      function drawDraft() {
        draftBox.replaceChildren(
          h('div', { class: 'row between' }, h('h3', { class: 'card-title' }, t('offer.listTitle'), h('span', { class: 'muted' }, ' · ' + draft.length)),
            h('button', { class: 'chip tone-plain', onclick: manualSheet }, icon('plus', 14), t('offer.manual'))),
          o.status === 'awaiting_choice' ? h('p', { class: 'note' }, icon('info', 16), t('offer.resendNote')) : null,
          ...(draft.length ? draft.map((f, i) => h('div', { class: 'draft-row' },
            h('div', { class: 'draft-main' },
              h('div', { class: 'row gap-s wrap' }, h('span', { class: 'tag tag-' + f.kind }, t('offer.kind.' + f.kind)), h('span', { class: 'muted small' }, '№' + f.n),
                f.selected ? h('span', { class: 'tag tag-found' }, icon('check', 12), t('offer.readerPicked')) : null),
              h('b', null, f.title),
              h('span', { class: 'muted small' }, [f.author, f.year, f.shelf].filter(Boolean).join(' · ')),
              h('input', { class: 'input sm', value: f.note || '', placeholder: t('offer.notePh'), oninput: e => { f.note = e.target.value; } })),
            h('button', { class: 'circle-btn sm soft', 'aria-label': t('common.remove'), onclick: () => { draft.splice(i, 1); drawDraft(); } }, icon('trash', 16))))
            : [h('p', { class: 'muted small' }, t('offer.emptyDraft'))]),
          h('div', { class: 'row gap end wrap' },
            h('button', { class: 'btn soft', onclick: () => save(false) }, t('offer.saveDraft')),
            h('button', { class: 'btn primary', onclick: () => save(true) }, icon('arrowRight', 18), t('offer.send'))));
      }
      function addDraft(f) {
        if (f.catalogId && draft.some(x => x.catalogId === f.catalogId)) { NL.toast(t('offer.already')); return; }
        draft.push(f); drawDraft(); NL.toast(t('offer.added'));
      }
      function resultRow(c, q) {
        const busy = c.reservedBy && c.reservedBy !== o.id;
        return h('div', { class: 'result-row' },
          h('div', { class: 'draft-main' },
            h('b', null, c.title),
            h('span', { class: 'muted small' }, [c.author, c.year, c.shelf, c.isbn].filter(Boolean).join(' · ')),
            busy ? h('span', { class: 'tag tag-notfound' }, t('catalog.reserved', { id: c.reservedBy })) : null),
          h('div', { class: 'row gap-s' },
            h('button', { class: 'chip tone-green', onclick: () => addDraft({ n: q.n, kind: 'found', catalogId: c.id, title: c.title, author: c.author, year: c.year, shelf: c.shelf, note: '' }) }, icon('plus', 14), t('offer.kind.found')),
            h('button', { class: 'chip tone-lav', onclick: () => addDraft({ n: q.n, kind: 'alternative', catalogId: c.id, title: c.title, author: c.author, year: c.year, shelf: c.shelf, note: '' }) }, icon('shuffle', 14), t('offer.kind.alternative'))));
      }
      function manualSheet() {
        const f = { title: h('input', { class: 'input' }), author: h('input', { class: 'input' }), year: h('input', { class: 'input', inputmode: 'numeric' }),
          shelf: h('input', { class: 'input' }), note: h('input', { class: 'input' }),
          n: h('select', { class: 'input' }, o.requests.map(q => h('option', { value: q.n }, q.n + '. ' + q.title))),
          kind: h('select', { class: 'input' }, ['found', 'alternative', 'notfound'].map(k => h('option', { value: k }, t('offer.kind.' + k)))) };
        let close;
        close = NL.sheet(h('form', { class: 'stack', onsubmit: e => {
          e.preventDefault();
          if (!f.title.value.trim()) { f.title.focus(); return; }
          addDraft({ n: +f.n.value, kind: f.kind.value, title: f.title.value, author: f.author.value, year: f.year.value, shelf: f.shelf.value, note: f.note.value });
          close();
        } }, h('h3', { class: 'sheet-title' }, t('offer.manual')),
        field('offer.forRequest', f.n, null, true), field('offer.kind', f.kind, null, true),
        field('form.title', f.title, null, true), field('form.author', f.author), h('div', { class: 'grid2' }, field('form.year', f.year), field('offer.shelf', f.shelf)),
        field('offer.note', f.note), h('button', { class: 'btn primary', type: 'submit' }, t('common.add'))));
      }
      async function save(send) {
        if (send && !draft.length) { NL.toast(t('err.offers_empty'), 'error'); return; }
        if (send && !(await NL.confirmSheet(t('offer.sendAsk'), t('offer.sendAskText'), t('offer.send')))) return;
        try {
          o = await API.call('saveOffers', { orderId: o.id, offers: draft, send });
          draft = o.offers.map(f => Object.assign({}, f));
          NL.toast(send ? t('offer.sent') : t('offer.saved'), 'ok');
          draw();
        } catch (e) { NL.toastErr(e); }
      }
      drawDraft();
      return h('div', { class: 'stack' }, h('h3', { class: 'section-title' }, t('offer.builder')), box, draftBox);
    }

    function selectedView() {
      const sel = o.offers.filter(f => f.selected);
      const other = o.offers.filter(f => !f.selected);
      return h('div', { class: 'stack' },
        h('h3', { class: 'section-title' }, t('staff.selectedByReader'), h('span', { class: 'muted' }, ' · ' + sel.length)),
        sel.length ? h('div', { class: 'book-grid' }, sel.map(f => NL.bookCard(f, {
          compact: true, badge: f.reservedBy === o.id ? h('span', { class: 'tag tag-found' }, icon('lock', 12), t('staff.reservedHere')) : null
        }))) : NL.empty('staff.nothingSelected'),
        other.length ? h('details', { class: 'card pad details' }, h('summary', null, t('staff.notSelected'), h('span', { class: 'muted' }, ' · ' + other.length)),
          other.map(f => h('div', { class: 'req-row' }, h('b', null, f.title), h('span', { class: 'muted small' }, t('offer.kind.' + f.kind) + (f.shelf ? ' · ' + f.shelf : ''))))) : null);
    }

    draw();
    return page(o.id, '/staff', root);
  });

  function actorText(l) {
    if (l.actorType === 'reader') return t('log.reader', { n: l.actor });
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
              o.status !== 'issued' ? btn('issued', 'act.issued', 'primary') : btn('completed', 'act.completed', 'primary'))));
      }) : [NL.empty('tonight.empty', 'night')]));
    }
    draw(r.orders);
    return page(t('tonight.title'), '/staff/tonight', h('div', { class: 'page stack' },
      h('p', { class: 'muted lead' }, t('tonight.lead', { date: NL.fmtDay(r.date, true) })), list));
  });

  /* ---------- Сөреге қайтару ---------- */
  NL.route('/staff/returns', async () => {
    const g = guard(); if (g) return g;
    const r = await API.call('returnList');
    const box = h('div', { class: 'stack' });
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
    return page(t('returns.title'), '/staff/returns', h('div', { class: 'page stack' }, h('p', { class: 'muted lead' }, t('returns.lead')), box));
  });

  /* ---------- Қор базасы ---------- */
  NL.route('/staff/catalog', async () => {
    const g = guard(); if (g) return g;
    const st = await API.call('catalogStats');
    const aliases = window.NL_DICT.csvAliases;
    let mode = 'replace';
    const modeSeg = h('div', { class: 'segmented' });
    const drawMode = () => modeSeg.replaceChildren(...['replace', 'append'].map(m => h('button', { class: m === mode ? 'on' : '', type: 'button', onclick: () => { mode = m; drawMode(); } }, t('catalog.mode.' + m))));
    drawMode();

    const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', class: 'input' });
    const url = h('input', { class: 'input', placeholder: 'https://docs.google.com/spreadsheets/d/…' });
    const results = h('div', { class: 'book-grid' });
    const qIn = h('input', { type: 'search', placeholder: t('catalog.searchPh') });

    /* Үлкен қор бөлшектеп жіберіледі. Соңғы қадамға дейін қазіргі қор өзгермейді. */
    async function runImport(btn, source, getText) {
      const label = btn.textContent;
      btn.disabled = true;
      try {
        btn.textContent = t('catalog.reading');
        const rows = NL.parseCSV(await getText()), head = rows.shift(), total = rows.length, step = 1000;
        if (!total) throw new NL.ApiError('import_empty');
        const { importId, base } = await API.call('catalogImportStart', { mode });
        for (let i = 0; i < total; i += step) {
          btn.textContent = t('catalog.progress', { p: Math.floor(i / total * 100) });
          await API.call('catalogImportChunk', { importId, offset: base + i, table: [head].concat(rows.slice(i, i + step)), aliases });
        }
        btn.textContent = t('catalog.finishing');
        const r = await API.call('catalogImportFinish', { importId, mode, source });
        NL.toast(t('catalog.imported', { n: r.imported }), 'ok');
        NL.refresh();
      } catch (e) { NL.toastErr(e); btn.disabled = false; btn.textContent = label; }
    }
    return page(t('catalog.title'), '/staff/catalog', h('div', { class: 'page wide stack' },
      h('div', { class: 'count-grid' },
        h('div', { class: 'card count-card tone-blue' }, h('span', { class: 'count-ic' }, icon('library', 20)), h('b', { class: 'count-n' }, String(st.count)), h('span', { class: 'count-l' }, t('catalog.count'))),
        h('div', { class: 'card count-card tone-lav' }, h('span', { class: 'count-ic' }, icon('lock', 20)), h('b', { class: 'count-n' }, String(st.reserved)), h('span', { class: 'count-l' }, t('catalog.reservedCount')))),
      h('div', { class: 'two-col' },
        h('div', { class: 'stack' },
          h('div', { class: 'card pad stack' },
            h('h3', { class: 'card-title' }, icon('search', 20), t('catalog.searchTitle')),
            h('form', { class: 'search-pill', onsubmit: async e => {
              e.preventDefault();
              results.replaceChildren(NL.spinner());
              try {
                const r = await API.call('catalogSearch', { q: qIn.value, limit: 20 });
                results.replaceChildren(...(r.items.length ? r.items.map(c => NL.bookCard(c, { compact: true,
                  badge: c.reservedBy ? h('span', { class: 'tag tag-notfound' }, t('catalog.reserved', { id: c.reservedBy })) : h('span', { class: 'tag tag-found' }, t('catalog.free')) })) : [NL.empty('catalog.nothing')]));
              } catch (err) { results.replaceChildren(h('p', { class: 'muted' }, NL.errText(err))); }
            } }, icon('search', 20), qIn, h('button', { class: 'circle-btn sm soft', type: 'submit', 'aria-label': t('common.search') }, icon('arrowRight', 18))),
            h('p', { class: 'muted small' }, t('catalog.fuzzyHint'))),
          results),
        h('div', { class: 'stack' },
          h('div', { class: 'card pad stack' },
            h('h3', { class: 'card-title' }, icon('upload', 20), t('catalog.csvTitle')),
            h('p', { class: 'muted small' }, t('catalog.columns')),
            modeSeg, file,
            h('button', { class: 'btn primary', onclick: e => {
              const f = file.files[0];
              if (!f) { NL.toast(t('catalog.chooseFile'), 'error'); return; }
              runImport(e.currentTarget, 'csv', () => f.text());
            } }, t('catalog.upload'))),
          h('div', { class: 'card pad stack' },
            h('h3', { class: 'card-title' }, icon('grid', 20), t('catalog.sheetTitle')),
            h('p', { class: 'muted small' }, t('catalog.sheetHint')),
            url,
            h('button', { class: 'btn soft', onclick: e => {
              if (!url.value.trim()) { url.focus(); return; }
              runImport(e.currentTarget, 'sheets', async () => (await API.call('catalogSheet', { url: url.value.trim() })).csv);
            } }, t('catalog.sheetBtn'))),
          h('div', { class: 'card soft-card pad' }, h('p', { class: 'small' }, t('catalog.safeNote')))))));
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
        h('p', { class: 'muted small' }, icon('lock', 14), ' ', t('log.immutable'))),
      total, tableBox));
  });

  /* ---------- Хабарламалар (кітапханашы) ---------- */
  NL.route('/staff/notifications', async () => {
    const g = guard(); if (g) return g;
    const r = await API.call('staffNotifications');
    if (r.unread) API.call('staffMarkRead').then(() => NL.setUnread(0)).catch(() => { /* - */ });
    return page(t('notifs.title'), '/staff', h('div', { class: 'page stack' },
      r.items.length ? h('div', { class: 'card list-card' }, r.items.map(n => NL.notifRow(n, true))) : NL.empty('notifs.empty', 'night')));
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
        h('div', null, h('b', null, t('set.closedToday')), h('p', { class: 'muted small' }, t('set.closedTodayHint'))), closedSwitch),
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
        group('set.g.night', 'lamp', h('div', { class: 'grid2' }, fld('nightStart'), fld('nightEnd')), h('div', { class: 'grid2' }, fld('slotMinutes'), fld('bookingDaysAhead')), fld('autoReturnDelayMin', true)),
        group('set.g.days', 'calendar', h('span', { class: 'field-label' }, t('set.weekendDays')), weekend,
          field('set.holidays', F.holidays, 'set.holidaysHint'),
          h('div', { class: 'row gap' }, holidayPick, h('button', { type: 'button', class: 'btn soft sm', onclick: () => {
            if (holidayPick.value) F.holidays.value = (F.holidays.value.trim() ? F.holidays.value.trim() + '\n' : '') + holidayPick.value;
          } }, icon('plus', 16), t('common.add')))),
        group('set.g.system', 'sliders', fld('sessionHours'),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: async () => {
            try { const r = await API.call('runTick'); NL.toast(t('set.tickDone', r), 'ok'); } catch (e) { NL.toastErr(e); }
          } }, icon('rotate', 16), t('set.runTick')))),
      h('button', { class: 'btn primary wide', type: 'submit' }, t('common.save'))),
      backupBox));
  });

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
        h('p', { class: 'muted small' }, t('backup.hint')),
        h('p', late ? { class: 'warn-text' } : null, !d ? t('backup.unknown') : late ? t('backup.late') : d.lastAt ? t('backup.last', { time: NL.fmtDateTime(d.lastAt) }) : t('backup.none')),
        ...(d ? d.files.slice(0, 5).map(f => h('div', { class: 'row between' }, h('span', null, nameTime(f.name), h('span', { class: 'muted small' }, ' · ' + sizeText(f.bytes))),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => save(f.name) }, icon('download', 16), t('backup.download')))) : []),
        btn);
    }
    draw(first);
    return box;
  }
})();
