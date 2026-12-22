/* Сервермен байланыс, сервер сағаты, жергілікті сақтау */
(function () {
  'use strict';

  /* ---------- Жергілікті сақтау ---------- */
  const Store = {
    get(k, d) { try { const v = localStorage.getItem('nl_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('nl_' + k, JSON.stringify(v)); } catch (e) { /* толы */ } },
    del(k) { try { localStorage.removeItem('nl_' + k); } catch (e) { /* - */ } },
    /* Оқырманның тапсырыстары: тек нөмір мен билет жұбы сақталады */
    pairs() { return this.get('pairs', []); },
    addPair(orderId, ticket) {
      const list = this.pairs().filter(p => p.orderId !== orderId);
      list.unshift({ orderId, ticket });
      this.set('pairs', list.slice(0, 30));
    },
    removePairs(ids) { this.set('pairs', this.pairs().filter(p => ids.indexOf(p.orderId) < 0)); },
    pairFor(orderId) { return this.pairs().find(p => p.orderId === orderId); }
  };

  /* ---------- Сервер сағаты: құрылғы уақытына сенбейміз ---------- */
  const Clock = {
    base: null, perf: 0, offsetH: 5,
    sync(serverNow, offsetH) { this.base = serverNow; this.perf = performance.now(); if (offsetH != null) this.offsetH = offsetH; },
    now() { return this.base == null ? null : this.base + (performance.now() - this.perf); }
  };

  class ApiError extends Error {
    constructor(code, params) { super(code); this.code = code; this.params = params || {}; }
  }

  /* ---------- API ---------- */
  const API = {
    token() { return Store.get('token', ''); },
    async call(action, data) {
      /* Тіркелген оқырманның белгісі тек керек әрекеттерге қосылады */
      const acc = Store.get('acc', '');
      if (acc && (action === 'createOrder' || action === 'readerPush' || /^acc[A-Z]/.test(action))) data = Object.assign({ acc }, data);
      let res;
      try {
        const r = await fetch(window.NL_CONFIG.API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action, data, token: this.token() })
        });
        res = await r.json();
      } catch (e) {
        throw new ApiError(navigator.onLine === false ? 'offline' : 'network');
      }
      if (!res || !res.ok) {
        const code = (res && res.error) || 'server_error';
        if (code === 'session_expired' || code === 'auth_required') {
          Store.del('token'); Store.del('user');
          window.dispatchEvent(new CustomEvent('nl:logout'));
        }
        if (code === 'acc_expired') Account.drop();
        if (res && res.detail) console.warn('server:', res.detail);
        throw new ApiError(code, res && res.params);
      }
      return res.data;
    },
    async status() {
      const s = await this.call('status');
      Clock.sync(s.serverNow, s.utcOffset);
      API.lastStatus = s;
      Store.set('status', { s, at: Date.now() });
      return s;
    }
  };
  /* Соңғы белгілі күй: басты бет серверді күтпей ашылады, жаңасы артынша келеді */
  const saved = Store.get('status', null);
  if (saved && saved.s && saved.s.accept && Date.now() >= saved.at) {
    Clock.sync(saved.s.serverNow + (Date.now() - saved.at), saved.s.utcOffset);
    API.lastStatus = saved.s;
  }

  /* ---------- Тіркелген оқырман ---------- */
  const Account = {
    me() { return Store.get('acc', '') ? Store.get('account', null) : null; },
    save(r) {
      if (r.acc) Store.set('acc', r.acc);
      const u = r.account || r, mine = u.pairs || [];
      Store.set('account', { id: u.id, name: u.name, phone: u.phone });
      Store.set('name', u.name);
      if (mine.length && !Store.get('ticket', '')) Store.set('ticket', mine[0].ticket);
      Store.set('pairs', mine.concat(Store.pairs().filter(p => !mine.some(m => m.orderId === p.orderId))).slice(0, 30));
    },
    drop() { ['acc', 'account', 'name', 'ticket', 'pairs', 'homeActive'].forEach(k => Store.del(k)); },
    /* Басқа құрылғыда жасалған тапсырыстар осында да көрінуі үшін */
    last: 0,
    async sync(maxAge) {
      if (!this.me() || Date.now() - this.last < maxAge) return;
      this.last = Date.now();
      try { this.save(await API.call('accSync')); } catch (e) { /* желі жоқ болса, сақталған тізім көрсетіледі */ }
    }
  };

  window.NL = Object.assign(window.NL || {}, { Account, Store, Clock, API, ApiError });
})();
