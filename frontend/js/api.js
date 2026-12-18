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
        if (res && res.detail) console.warn('server:', res.detail);
        throw new ApiError(code, res && res.params);
      }
      return res.data;
    },
    async status() {
      const s = await this.call('status');
      Clock.sync(s.serverNow, s.utcOffset);
      API.lastStatus = s;
      return s;
    }
  };

  window.NL = Object.assign(window.NL || {}, { Store, Clock, API, ApiError });
})();
