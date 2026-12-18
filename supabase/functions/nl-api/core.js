// АВТОМАТТЫ ЖАСАЛҒАН ФАЙЛ. Өзгертпеңіз: shared/ ішін өзгертіп, scripts/build-core.mjs іске қосыңыз.
/*
 * Түнгі кітапхана — ортақ бизнес-логика.
 * Бұл файл өзгеріссіз екі жерде жұмыс істейді:
 *   1) Google Apps Script ішінде (Core.gs деп көшіріледі) — нақты сервер;
 *   2) браузердегі демо режимде (config.js ішінде API_URL бос болса).
 * Мұнда пайдаланушыға көрінетін бірде бір мәтін жоқ: тек кодтар мен кілттер.
 * Мәтіндер фронтендтегі js/dict.js сөздігінде.
 */

var NL_SCHEMA = {
  Settings: ['key', 'value'],
  Users: ['id', 'login', 'name', 'role', 'salt', 'hash', 'active', 'createdAt'],
  Sessions: ['token', 'userId', 'expiresAt'],
  Orders: ['id', 'ticket', 'lang', 'status', 'createdAt', 'updatedAt', 'workDate', 'readerName',
    'visitDate', 'visitTime', 'assignedTo', 'deferredCount', 'note'],
  Requests: ['orderId', 'n', 'title', 'author', 'year', 'language', 'subject', 'isbn', 'comment'],
  Offers: ['id', 'orderId', 'n', 'catalogId', 'kind', 'title', 'author', 'year', 'shelf', 'note',
    'selected', 'returned'],
  Catalog: ['id', 'title', 'author', 'year', 'isbn', 'language', 'subject', 'shelf', 'reservedBy'],
  Notifications: ['id', 'audience', 'orderId', 'key', 'params', 'createdAt', 'readBy'],
  Log: ['ts', 'time', 'actorType', 'actor', 'orderId', 'action', 'fromStatus', 'toStatus', 'details']
};

/* Әдепкі баптаулар. Нақты мәндер Settings парағында сақталады және әкімші панелінен өзгертіледі. */
var NL_DEFAULTS = {
  acceptStart: '09:00',
  acceptEnd: '16:00',
  nightStart: '19:00',
  nightEnd: '23:00',
  slotMinutes: '30',
  autoReturnDelayMin: '30',
  maxItems: '5',
  bookingDaysAhead: '7',
  weekendDays: '',
  holidays: '',
  closedTodayDate: '',
  warnBeforeCloseMin: '30',
  utcOffset: '5',
  orderPrefix: 'ТК',
  sessionHours: '12',
  catalogMode: 'local',
  catalogApiUrl: '',
  catalogApiKey: '',
  lastCloseDate: ''
};

var NL_EDITABLE = ['acceptStart', 'acceptEnd', 'nightStart', 'nightEnd', 'slotMinutes',
  'autoReturnDelayMin', 'maxItems', 'bookingDaysAhead', 'weekendDays', 'holidays',
  'warnBeforeCloseMin', 'orderPrefix', 'sessionHours', 'catalogMode', 'catalogApiUrl', 'catalogApiKey'];

var NL_STATUSES = ['new', 'processing', 'awaiting_choice', 'confirmed', 'ready', 'issued',
  'completed', 'returned_to_shelf', 'cancelled'];
var NL_ACTIVE = ['new', 'processing', 'awaiting_choice', 'confirmed', 'ready', 'issued'];

/* Кітапханашы қолмен жасай алатын мәртебе ауысулары: жаңа мәртебе -> рұқсат етілген бұрынғы мәртебелер */
var NL_TRANSITIONS = {
  processing: ['new'],
  ready: ['confirmed'],
  issued: ['ready', 'confirmed'],
  completed: ['issued'],
  returned_to_shelf: ['confirmed', 'ready'],
  cancelled: ['new', 'processing', 'awaiting_choice', 'confirmed', 'ready']
};

/* Оқырман жазып жіберетін әрекеттер мен кітапханашы әрекеттері құлыппен (lock) орындалады */
var NL_WRITE_ACTIONS = ['createOrder', 'readerSelect', 'readerConfirm', 'readerMarkRead', 'login', 'logout',
  'saveOffers', 'transition', 'markReturned', 'catalogImport', 'catalogImportSheet', 'staffMarkRead',
  'addUser', 'setUserActive', 'resetPassword', 'changeOwnPassword', 'saveSettings', 'setClosedToday', 'runTick'];

function NLError(code, params) {
  var e = new Error(code);
  e.code = code;
  e.params = params || {};
  return e;
}

/**
 * host: { now(), db, sha256(str), uuid(), lock(fn), importSheet(url)?, fetchJson(url, headers)?, autoTick? }
 * db:   { read(sheet), append(sheet,obj), appendMany(sheet,arr), update(sheet,key,val,patch),
 *         updateMany(sheet,key,patchesByKey), removeWhere(sheet,key,val), replaceAll(sheet,arr) }
 */
function createCore(host) {
  var db = host.db;
  var S = {};

  /* ---------- Баптаулар ---------- */
  function loadSettings() {
    var o = {};
    Object.keys(NL_DEFAULTS).forEach(function (k) { o[k] = NL_DEFAULTS[k]; });
    db.read('Settings').forEach(function (r) { if (r.key) o[r.key] = String(r.value); });
    S = o;
    return o;
  }
  function setSetting(key, value) {
    var exists = db.read('Settings').some(function (r) { return r.key === key; });
    if (exists) db.update('Settings', 'key', key, { value: String(value) });
    else db.append('Settings', { key: key, value: String(value) });
    S[key] = String(value);
  }

  /* ---------- Уақыт (тек сервер уақыты, UTC+5) ---------- */
  function now() { return host.now(); }
  function off() { return Number(S.utcOffset || 5) * 3600000; }
  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
  function loc(ms) {
    var d = new Date(ms + off());
    return {
      date: d.toISOString().slice(0, 10),
      min: d.getUTCHours() * 60 + d.getUTCMinutes(),
      dow: d.getUTCDay(),
      stamp: d.toISOString().slice(0, 19).replace('T', ' ')
    };
  }
  function hm(s) { var p = String(s || '0:0').split(':'); return Number(p[0]) * 60 + Number(p[1] || 0); }
  function addDays(date, n) {
    var d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dowOf(date) { return new Date(date + 'T00:00:00Z').getUTCDay(); }
  function at(date, min) { return Date.parse(date + 'T00:00:00Z') + min * 60000 - off(); }
  function list(s) { return String(s || '').split(/[\s,;]+/).filter(Boolean); }
  function isWorkDay(date) {
    return list(S.weekendDays).indexOf(String(dowOf(date))) < 0 && list(S.holidays).indexOf(date) < 0;
  }
  function nextWorkDay(date) {
    for (var i = 1; i < 370; i++) { var d = addDays(date, i); if (isWorkDay(d)) return d; }
    return addDays(date, 1);
  }

  function acceptState(t) {
    var L = loc(t), st = hm(S.acceptStart), en = hm(S.acceptEnd);
    var work = isWorkDay(L.date), closedToday = S.closedTodayDate === L.date;
    var open = work && !closedToday && L.min >= st && L.min < en;
    var reason = '';
    if (!open) reason = !work ? 'holiday' : closedToday ? 'closedToday' : L.min < st ? 'before' : 'after';
    var opensAt = null, opensDate = null;
    if (!open) {
      for (var i = 0; i < 370; i++) {
        var dd = addDays(L.date, i);
        if (!isWorkDay(dd)) continue;
        if (dd === L.date && (closedToday || L.min >= st)) continue;
        opensAt = at(dd, st); opensDate = dd; break;
      }
    }
    return {
      open: open, reason: reason, today: L.date,
      closesAt: open ? at(L.date, en) : null,
      opensAt: opensAt, opensDate: opensDate,
      start: S.acceptStart, end: S.acceptEnd,
      warnMin: Number(S.warnBeforeCloseMin) || 30
    };
  }
  function requireOpen() { if (!acceptState(now()).open) throw NLError('accept_closed'); }

  function slots() {
    var a = hm(S.nightStart), b = hm(S.nightEnd), step = Math.max(5, Number(S.slotMinutes) || 30);
    if (b <= a) b += 1440;
    var out = [];
    for (var m = a; m < b; m += step) out.push(pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60));
    return out;
  }
  /* Келу уақытының нақты сәті (түн жарымнан асса, келесі күнге көшеді) */
  function slotEpoch(date, time) {
    var m = hm(time), d = date;
    if (m < hm(S.nightStart) && hm(S.nightEnd) <= hm(S.nightStart)) d = addDays(date, 1);
    return at(d, m);
  }
  function sessionEnd(visitDate) {
    var a = hm(S.nightStart), b = hm(S.nightEnd);
    return at(b <= a ? addDays(visitDate, 1) : visitDate, b);
  }
  function visitDates() {
    var L = loc(now()), out = [], ahead = Math.max(0, Number(S.bookingDaysAhead) || 7);
    for (var i = 0; i <= ahead; i++) {
      var d = addDays(L.date, i);
      if (!isWorkDay(d)) continue;
      if (i === 0 && now() >= slotEpoch(d, slots()[slots().length - 1] || S.nightEnd)) continue;
      out.push(d);
    }
    return out;
  }

  /* ---------- Көмекші функциялар ---------- */
  function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 500); }
  function need(c, code, p) { if (!c) throw NLError(code, p); }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function ticketOk(t) { return /^[0-9A-Za-zА-Яа-яЁёӘәІіҢңҒғҮүҰұҚқӨөҺһ\-]{3,24}$/.test(t); }
  function byId(sheet, id) {
    var rows = db.read(sheet);
    for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) return rows[i];
    return null;
  }
  function findOrder(idInput) {
    var dg = digits(idInput);
    if (dg.length < 5) return null;
    var rows = db.read('Orders');
    for (var i = 0; i < rows.length; i++) if (digits(rows[i].id) === dg) return rows[i];
    return null;
  }
  function parse(json, dflt) { try { return JSON.parse(json); } catch (e) { return dflt; } }

  function log(actorType, actor, orderId, action, from, to, details) {
    var t = now();
    db.append('Log', {
      ts: t, time: loc(t).stamp, actorType: actorType, actor: actor, orderId: orderId || '',
      action: action, fromStatus: from || '', toStatus: to || '',
      details: details == null ? '' : (typeof details === 'string' ? details : JSON.stringify(details))
    });
  }
  function notify(audience, orderId, key, params) {
    db.append('Notifications', {
      id: host.uuid(), audience: audience, orderId: orderId, key: key,
      params: JSON.stringify(params || {}), createdAt: now(), readBy: ''
    });
  }
  /* Мәртебе өзгеруінің жалғыз жолы: журналға жазады және оқырманға хабар жібереді */
  function setStatus(o, to, actorType, actor, action, details, notifKey) {
    var from = o.status;
    db.update('Orders', 'id', o.id, { status: to, updatedAt: now() });
    o.status = to;
    log(actorType, actor, o.id, action, from, to, details);
    notify('reader', o.id, notifKey || 'n_status', { orderId: o.id, from: from, to: to });
  }
  function release(orderId) {
    var patches = {};
    db.read('Catalog').forEach(function (c) { if (c.reservedBy === orderId) patches[c.id] = { reservedBy: '' }; });
    if (Object.keys(patches).length) db.updateMany('Catalog', 'id', patches);
  }

  function orderView(o, staff) {
    var reqs = db.read('Requests').filter(function (r) { return r.orderId === o.id; })
      .sort(function (a, b) { return a.n - b.n; });
    var offers = db.read('Offers').filter(function (r) { return r.orderId === o.id; })
      .sort(function (a, b) { return a.n - b.n; });
    var v = {
      id: o.id, status: o.status, createdAt: Number(o.createdAt), updatedAt: Number(o.updatedAt),
      workDate: o.workDate, visitDate: o.visitDate, visitTime: o.visitTime, readerName: o.readerName,
      deferredCount: Number(o.deferredCount || 0), lang: o.lang,
      requests: reqs.map(function (r) {
        return { n: Number(r.n), title: r.title, author: r.author, year: r.year, language: r.language,
          subject: r.subject, isbn: r.isbn, comment: r.comment };
      }),
      offers: offers.map(function (f) {
        var x = { id: f.id, n: Number(f.n), kind: f.kind, title: f.title, author: f.author, year: f.year,
          shelf: f.shelf, note: f.note, selected: f.selected === '1' || f.selected === 1 || f.selected === true };
        if (staff) { x.catalogId = f.catalogId; x.returned = String(f.returned) === '1'; }
        return x;
      })
    };
    if (staff) {
      v.ticket = o.ticket; v.assignedTo = o.assignedTo; v.note = o.note;
      v.history = db.read('Log').filter(function (l) { return l.orderId === o.id; }).map(logView)
        .sort(function (a, b) { return b.ts - a.ts; });
    }
    return v;
  }
  function logView(l) {
    return { ts: Number(l.ts), time: l.time, actorType: l.actorType, actor: l.actor, orderId: l.orderId,
      action: l.action, fromStatus: l.fromStatus, toStatus: l.toStatus, details: l.details };
  }
  function orderSummary(o, reqs) {
    var mine = reqs.filter(function (r) { return r.orderId === o.id; });
    return {
      id: o.id, status: o.status, ticket: o.ticket, readerName: o.readerName, createdAt: Number(o.createdAt),
      updatedAt: Number(o.updatedAt), workDate: o.workDate, visitDate: o.visitDate, visitTime: o.visitTime,
      deferredCount: Number(o.deferredCount || 0), assignedTo: o.assignedTo,
      count: mine.length, firstTitle: mine.length ? mine[0].title : '', firstAuthor: mine.length ? mine[0].author : ''
    };
  }

  /* ---------- Авторизация ---------- */
  function readerAuth(d) {
    var o = findOrder(d.orderId);
    var ticket = str(d.ticket, 24).toLowerCase();
    if (!o || String(o.ticket).toLowerCase() !== ticket || !ticket) throw NLError('order_not_found');
    return o;
  }
  function staffAuth(token, adminOnly) {
    need(token, 'auth_required');
    var s = null;
    db.read('Sessions').forEach(function (r) { if (r.token === token) s = r; });
    need(s && Number(s.expiresAt) > now(), 'session_expired');
    var u = byId('Users', s.userId);
    need(u && String(u.active) === '1', 'session_expired');
    if (adminOnly) need(u.role === 'admin', 'forbidden');
    return u;
  }
  function hashPass(salt, pass) { return host.sha256(salt + '|' + pass); }
  function userView(u) {
    return { id: u.id, login: u.login, name: u.name, role: u.role, active: String(u.active) === '1',
      createdAt: Number(u.createdAt) };
  }

  /* ---------- Ішкі база (каталог) ---------- */
  function catalogSearch(q, limit) {
    if (S.catalogMode === 'api' && S.catalogApiUrl && host.fetchJson && typeof NLCatalog !== 'undefined') {
      return NLCatalog.searchApi(host, S, q, limit);
    }
    return NLCatalog.searchLocal(db.read('Catalog'), q, limit);
  }

  /* ---------- Әрекеттер (API) ---------- */
  var H = {};

  /* Жалпыға ашық: қабылдау күйі және сервер уақыты */
  H.status = function () {
    return {
      serverNow: now(), utcOffset: Number(S.utcOffset || 5), accept: acceptState(now()),
      night: { start: S.nightStart, end: S.nightEnd, slots: slots(), dates: visitDates() },
      maxItems: Number(S.maxItems) || 5
    };
  };

  H.createOrder = function (d) {
    requireOpen();
    var ticket = str(d.ticket, 24);
    need(ticketOk(ticket), 'bad_ticket');
    var lang = ['kk', 'ru', 'en'].indexOf(d.lang) >= 0 ? d.lang : 'kk';
    var items = (d.items || []).map(function (it) {
      return { title: str(it.title, 300), author: str(it.author, 200), year: str(it.year, 10),
        language: str(it.language, 40), subject: str(it.subject, 200), isbn: str(it.isbn, 20),
        comment: str(it.comment, 1000) };
    }).filter(function (it) { return it.title; });
    need(items.length > 0, 'no_items');
    need(items.length <= (Number(S.maxItems) || 5), 'too_many_items', { max: Number(S.maxItems) || 5 });
    items.forEach(function (it) { need(it.author && it.language && it.subject, 'item_incomplete'); });
    items.forEach(function (it) { need(!it.year || /^\d{3,4}$/.test(it.year), 'bad_year'); });

    var t = now(), L = loc(t), year = L.date.slice(0, 4), key = 'seq_' + year;
    var seq = (Number(S[key]) || 0) + 1;
    setSetting(key, seq);
    var id = (S.orderPrefix || 'ТК') + '-' + year + '-' + pad(seq, 5);
    db.append('Orders', { id: id, ticket: ticket, lang: lang, status: 'new', createdAt: t, updatedAt: t,
      workDate: L.date, deferredCount: 0 });
    db.appendMany('Requests', items.map(function (it, i) {
      return { orderId: id, n: i + 1, title: it.title, author: it.author, year: it.year, language: it.language,
        subject: it.subject, isbn: it.isbn, comment: it.comment };
    }));
    log('reader', ticket, id, 'create', '', 'new', { items: items.length });
    notify('staff', id, 'n_new_request', { orderId: id, count: items.length });
    return { orderId: id };
  };

  H.readerOrders = function (d) {
    var out = [], invalid = [];
    (d.pairs || []).slice(0, 30).forEach(function (p) {
      try { out.push(orderView(readerAuth(p), false)); } catch (e) { invalid.push(p.orderId); }
    });
    return { orders: out, invalid: invalid };
  };

  function applySelection(o, ids) {
    var patches = {}, count = 0;
    db.read('Offers').forEach(function (f) {
      if (f.orderId !== o.id) return;
      var sel = ids.indexOf(f.id) >= 0 && f.kind !== 'notfound';
      if (sel) count++;
      patches[f.id] = { selected: sel ? '1' : '0' };
    });
    db.updateMany('Offers', 'id', patches);
    return count;
  }

  H.readerSelect = function (d) {
    var o = readerAuth(d);
    need(o.status === 'awaiting_choice', 'bad_status');
    requireOpen();
    var n = applySelection(o, d.selected || []);
    log('reader', o.ticket, o.id, 'select', o.status, o.status, { selected: n });
    notify('staff', o.id, 'n_reader_selected', { orderId: o.id, count: n });
    return orderView(o, false);
  };

  H.readerConfirm = function (d) {
    var o = readerAuth(d);
    need(o.status === 'awaiting_choice', 'bad_status');
    requireOpen();
    var name = str(d.name, 120);
    need(name.length >= 3, 'bad_name');
    var dates = visitDates();
    need(dates.indexOf(d.visitDate) >= 0, 'bad_date');
    need(slots().indexOf(d.visitTime) >= 0 && slotEpoch(d.visitDate, d.visitTime) > now(), 'bad_time');

    var ids = d.selected || [];
    var offers = db.read('Offers').filter(function (f) { return f.orderId === o.id; });
    var chosen = offers.filter(function (f) { return ids.indexOf(f.id) >= 0 && f.kind !== 'notfound'; });
    need(chosen.length > 0, 'nothing_selected');

    /* Бір әдебиетті екі оқырман бір уақытта брондай алмайды */
    var cat = {};
    db.read('Catalog').forEach(function (c) { cat[c.id] = c; });
    var conflicts = [], patches = {};
    chosen.forEach(function (f) {
      if (!f.catalogId || !cat[f.catalogId]) return;
      var c = cat[f.catalogId];
      if (c.reservedBy && c.reservedBy !== o.id) conflicts.push(f.title);
      else patches[c.id] = { reservedBy: o.id };
    });
    need(conflicts.length === 0, 'item_reserved', { titles: conflicts.join(', ') });
    if (Object.keys(patches).length) db.updateMany('Catalog', 'id', patches);

    applySelection(o, ids);
    db.update('Orders', 'id', o.id, { readerName: name, visitDate: d.visitDate, visitTime: d.visitTime });
    o.readerName = name; o.visitDate = d.visitDate; o.visitTime = d.visitTime;
    setStatus(o, 'confirmed', 'reader', o.ticket, 'confirm', { visit: d.visitDate + ' ' + d.visitTime, items: chosen.length });
    notify('staff', o.id, 'n_reader_confirmed', { orderId: o.id, date: d.visitDate, time: d.visitTime });
    return orderView(o, false);
  };

  H.readerNotifications = function (d) {
    var ids = {};
    (d.pairs || []).slice(0, 30).forEach(function (p) { try { ids[readerAuth(p).id] = 1; } catch (e) { /* өткізіп жібереміз */ } });
    var items = db.read('Notifications').filter(function (n) { return n.audience === 'reader' && ids[n.orderId]; })
      .map(function (n) {
        return { id: n.id, orderId: n.orderId, key: n.key, params: parse(n.params, {}), createdAt: Number(n.createdAt),
          read: n.readBy === 'r' };
      }).sort(function (a, b) { return b.createdAt - a.createdAt; }).slice(0, 100);
    return { items: items, unread: items.filter(function (n) { return !n.read; }).length };
  };

  H.readerMarkRead = function (d) {
    var ids = {};
    (d.pairs || []).slice(0, 30).forEach(function (p) { try { ids[readerAuth(p).id] = 1; } catch (e) { /* - */ } });
    var patches = {};
    db.read('Notifications').forEach(function (n) {
      if (n.audience === 'reader' && ids[n.orderId] && n.readBy !== 'r') patches[n.id] = { readBy: 'r' };
    });
    if (Object.keys(patches).length) db.updateMany('Notifications', 'id', patches);
    return { ok: true };
  };

  /* ----- Кітапханашы ----- */
  H.login = function (d) {
    var login = str(d.login, 40).toLowerCase();
    var u = null;
    db.read('Users').forEach(function (r) { if (String(r.login).toLowerCase() === login) u = r; });
    if (!u || String(u.active) !== '1' || hashPass(u.salt, String(d.password || '')) !== u.hash) {
      throw NLError('bad_login');
    }
    var token = host.uuid() + host.uuid().slice(0, 8);
    db.append('Sessions', { token: token, userId: u.id, expiresAt: now() + (Number(S.sessionHours) || 12) * 3600000 });
    log('staff', u.name, '', 'login', '', '', '');
    return { token: token, user: userView(u) };
  };
  H.logout = function (d, ctx) {
    db.removeWhere('Sessions', 'token', ctx.token);
    return { ok: true };
  };
  H.me = function (d, ctx) { return userView(staffAuth(ctx.token)); };

  H.dashboard = function (d, ctx) {
    staffAuth(ctx.token);
    var L = loc(now()), tn = tonightDate();
    var orders = db.read('Orders'), reqs = db.read('Requests');
    var horizon = now() - 120 * 86400000;
    var list = orders.filter(function (o) { return NL_ACTIVE.indexOf(o.status) >= 0 || Number(o.updatedAt) > horizon; })
      .map(function (o) { return orderSummary(o, reqs); })
      .sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    var toReturn = 0;
    var retOrders = {};
    orders.forEach(function (o) { if (o.status === 'returned_to_shelf') retOrders[o.id] = 1; });
    db.read('Offers').forEach(function (f) { if (retOrders[f.orderId] && String(f.selected) === '1' && String(f.returned) !== '1') toReturn++; });
    return {
      today: L.date,
      counts: {
        fresh: orders.filter(function (o) { return o.status === 'new'; }).length,
        awaiting: orders.filter(function (o) { return o.status === 'awaiting_choice'; }).length,
        tonight: orders.filter(function (o) { return o.visitDate === tn && ['confirmed', 'ready', 'issued'].indexOf(o.status) >= 0; }).length,
        toReturn: toReturn
      },
      orders: list,
      accept: acceptState(now()),
      closedToday: S.closedTodayDate === L.date
    };
  };

  H.getOrder = function (d, ctx) {
    staffAuth(ctx.token);
    var o = findOrder(d.orderId);
    need(o, 'order_not_found');
    var v = orderView(o, true);
    /* Бронь күйін көрсету үшін */
    var cat = {};
    db.read('Catalog').forEach(function (c) { cat[c.id] = c.reservedBy; });
    v.offers.forEach(function (f) { if (f.catalogId) f.reservedBy = cat[f.catalogId] || ''; });
    return v;
  };

  H.saveOffers = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var o = findOrder(d.orderId);
    need(o, 'order_not_found');
    need(['new', 'processing', 'awaiting_choice'].indexOf(o.status) >= 0, 'bad_status');
    var rows = (d.offers || []).slice(0, 60).map(function (f) {
      var kind = ['found', 'alternative', 'notfound'].indexOf(f.kind) >= 0 ? f.kind : 'found';
      return { id: host.uuid(), orderId: o.id, n: Number(f.n) || 0, catalogId: str(f.catalogId, 60), kind: kind,
        title: str(f.title, 300), author: str(f.author, 200), year: str(f.year, 10), shelf: str(f.shelf, 80),
        note: str(f.note, 500), selected: '0', returned: '0' };
    }).filter(function (f) { return f.title; });
    if (d.send) need(rows.length > 0, 'offers_empty');
    db.removeWhere('Offers', 'orderId', o.id);
    if (rows.length) db.appendMany('Offers', rows);
    if (o.status === 'new') {
      db.update('Orders', 'id', o.id, { assignedTo: u.name });
      setStatus(o, 'processing', 'staff', u.name, 'take', '');
    }
    if (d.send) {
      setStatus(o, 'awaiting_choice', 'staff', u.name, 'send_offers', { offers: rows.length });
    } else {
      log('staff', u.name, o.id, 'save_offers', o.status, o.status, { offers: rows.length });
    }
    return H.getOrder({ orderId: o.id }, ctx);
  };

  H.transition = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var o = findOrder(d.orderId);
    need(o, 'order_not_found');
    var allowed = NL_TRANSITIONS[d.to];
    need(allowed && allowed.indexOf(o.status) >= 0, 'bad_status');
    if (d.to === 'processing') db.update('Orders', 'id', o.id, { assignedTo: u.name });
    var note = str(d.note, 500);
    if (note) db.update('Orders', 'id', o.id, { note: note });
    setStatus(o, d.to, 'staff', u.name, 'set_' + d.to, note);
    if (d.to === 'completed' || d.to === 'cancelled') release(o.id);
    if (d.to === 'returned_to_shelf') notify('staff', o.id, 'n_return_needed', { orderId: o.id });
    return H.getOrder({ orderId: o.id }, ctx);
  };

  function tonightDate() {
    var L = loc(now());
    var a = hm(S.nightStart), b = hm(S.nightEnd);
    if (b <= a && L.min < b + (Number(S.autoReturnDelayMin) || 0)) return addDays(L.date, -1);
    return L.date;
  }
  H.tonight = function (d, ctx) {
    staffAuth(ctx.token);
    var date = tonightDate();
    var offers = db.read('Offers');
    var list = db.read('Orders').filter(function (o) {
      return o.visitDate === date && ['confirmed', 'ready', 'issued'].indexOf(o.status) >= 0;
    }).map(function (o) {
      return { id: o.id, status: o.status, ticket: o.ticket, readerName: o.readerName, visitDate: o.visitDate,
        visitTime: o.visitTime, at: slotEpoch(o.visitDate, o.visitTime),
        items: offers.filter(function (f) { return f.orderId === o.id && String(f.selected) === '1'; })
          .map(function (f) { return { title: f.title, author: f.author, shelf: f.shelf }; }) };
    }).sort(function (a, b) { return a.at - b.at; });
    return { date: date, orders: list };
  };

  H.returnList = function (d, ctx) {
    staffAuth(ctx.token);
    var offers = db.read('Offers');
    var groups = db.read('Orders').filter(function (o) { return o.status === 'returned_to_shelf'; }).map(function (o) {
      return { id: o.id, ticket: o.ticket, readerName: o.readerName, visitDate: o.visitDate,
        items: offers.filter(function (f) { return f.orderId === o.id && String(f.selected) === '1'; })
          .map(function (f) { return { offerId: f.id, title: f.title, author: f.author, shelf: f.shelf,
            returned: String(f.returned) === '1' }; }) };
    }).filter(function (g) { return g.items.some(function (i) { return !i.returned; }); });
    return { groups: groups };
  };

  H.markReturned = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var f = byId('Offers', d.offerId);
    need(f, 'not_found');
    var o = byId('Orders', f.orderId);
    need(o && o.status === 'returned_to_shelf', 'bad_status');
    db.update('Offers', 'id', f.id, { returned: '1' });
    if (f.catalogId) {
      var c = byId('Catalog', f.catalogId);
      if (c && c.reservedBy === o.id) db.update('Catalog', 'id', c.id, { reservedBy: '' });
    }
    log('staff', u.name, o.id, 'item_returned', o.status, o.status, { title: f.title, shelf: f.shelf });
    var left = db.read('Offers').filter(function (x) {
      return x.orderId === o.id && String(x.selected) === '1' && String(x.returned) !== '1';
    }).length;
    if (!left) log('staff', u.name, o.id, 'all_returned', o.status, o.status, '');
    return H.returnList({}, ctx);
  };

  H.catalogSearch = function (d, ctx) {
    staffAuth(ctx.token);
    return { items: catalogSearch(str(d.q, 200), Math.min(Number(d.limit) || 20, 50)), mode: S.catalogMode };
  };
  H.catalogStats = function (d, ctx) {
    staffAuth(ctx.token);
    var rows = db.read('Catalog');
    return { count: rows.length, reserved: rows.filter(function (r) { return r.reservedBy; }).length,
      mode: S.catalogMode, sample: rows.slice(0, 6) };
  };
  function importTable(table, aliases, mode, u, source) {
    need(table && table.length > 1, 'import_empty');
    var rows = NLCatalog.mapTable(table, aliases || {});
    need(rows.length > 0, 'import_no_columns');
    var old = {};
    db.read('Catalog').forEach(function (c) { old[c.id] = c; });
    var base = mode === 'append' ? db.read('Catalog').length : 0;
    var out = rows.map(function (r, i) {
      var id = str(r.id, 60) || ('B' + pad(base + i + 1, 6));
      return { id: id, title: str(r.title, 300), author: str(r.author, 200), year: str(r.year, 10),
        isbn: str(r.isbn, 20), language: str(r.language, 40), subject: str(r.subject, 200), shelf: str(r.shelf, 80),
        reservedBy: old[id] ? old[id].reservedBy : '' };
    }).filter(function (r) { return r.title; });
    need(out.length > 0, 'import_no_columns');
    if (mode === 'append') db.appendMany('Catalog', out);
    else db.replaceAll('Catalog', out);
    log('staff', u.name, '', 'catalog_import', '', '', { rows: out.length, mode: mode, source: source });
    return { imported: out.length };
  }
  H.catalogImport = function (d, ctx) {
    var u = staffAuth(ctx.token);
    return importTable(d.table, d.aliases, d.mode, u, 'csv');
  };
  H.catalogImportSheet = function (d, ctx) {
    var u = staffAuth(ctx.token);
    need(host.importSheet, 'not_supported');
    var table;
    try { table = host.importSheet(str(d.url, 500)); } catch (e) { throw NLError('sheet_access'); }
    return importTable(table, d.aliases, d.mode, u, 'sheets');
  };

  H.staffNotifications = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var items = db.read('Notifications').filter(function (n) { return n.audience === 'staff'; })
      .map(function (n) {
        return { id: n.id, orderId: n.orderId, key: n.key, params: parse(n.params, {}), createdAt: Number(n.createdAt),
          read: list(n.readBy).indexOf(u.id) >= 0 };
      }).sort(function (a, b) { return b.createdAt - a.createdAt; }).slice(0, 100);
    return { items: items, unread: items.filter(function (n) { return !n.read; }).length };
  };
  H.staffMarkRead = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var patches = {};
    db.read('Notifications').forEach(function (n) {
      if (n.audience === 'staff' && list(n.readBy).indexOf(u.id) < 0) {
        patches[n.id] = { readBy: list(n.readBy).concat([u.id]).join(',') };
      }
    });
    if (Object.keys(patches).length) db.updateMany('Notifications', 'id', patches);
    return { ok: true };
  };

  H.log = function (d, ctx) {
    staffAuth(ctx.token);
    var from = str(d.from, 10), to = str(d.to, 10), actor = str(d.actor, 120), st = str(d.status, 30), oid = digits(d.orderId);
    var rows = db.read('Log').filter(function (l) {
      var day = String(l.time).slice(0, 10);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (actor && l.actor !== actor) return false;
      if (st && l.fromStatus !== st && l.toStatus !== st) return false;
      if (oid && digits(l.orderId).indexOf(oid) < 0) return false;
      return true;
    }).map(logView).sort(function (a, b) { return b.ts - a.ts; });
    var total = rows.length;
    var actors = db.read('Users').map(function (u) { return u.name; });
    return { items: rows.slice(0, Math.min(Number(d.limit) || 2000, 20000)), total: total, actors: actors };
  };

  /* ----- Әкімші ----- */
  H.users = function (d, ctx) {
    staffAuth(ctx.token, true);
    return { users: db.read('Users').map(userView) };
  };
  H.addUser = function (d, ctx) {
    var a = staffAuth(ctx.token, true);
    var login = str(d.login, 32).toLowerCase(), name = str(d.name, 80);
    need(/^[a-z0-9._-]{3,32}$/.test(login), 'bad_login_format');
    need(name.length >= 2, 'bad_name');
    need(String(d.password || '').length >= 8, 'weak_password');
    need(!db.read('Users').some(function (u) { return String(u.login).toLowerCase() === login; }), 'login_taken');
    var salt = host.uuid();
    var u = { id: host.uuid().slice(0, 12), login: login, name: name, role: d.role === 'admin' ? 'admin' : 'librarian',
      salt: salt, hash: hashPass(salt, String(d.password)), active: '1', createdAt: now() };
    db.append('Users', u);
    log('staff', a.name, '', 'user_add', '', '', { login: login, role: u.role });
    return H.users(d, ctx);
  };
  H.setUserActive = function (d, ctx) {
    var a = staffAuth(ctx.token, true);
    need(d.id !== a.id, 'cannot_self');
    var u = byId('Users', d.id);
    need(u, 'not_found');
    db.update('Users', 'id', u.id, { active: d.active ? '1' : '0' });
    if (!d.active) db.removeWhere('Sessions', 'userId', u.id);
    log('staff', a.name, '', d.active ? 'user_enable' : 'user_disable', '', '', { login: u.login });
    return H.users(d, ctx);
  };
  H.resetPassword = function (d, ctx) {
    var a = staffAuth(ctx.token, true);
    var u = byId('Users', d.id);
    need(u, 'not_found');
    need(String(d.password || '').length >= 8, 'weak_password');
    var salt = host.uuid();
    db.update('Users', 'id', u.id, { salt: salt, hash: hashPass(salt, String(d.password)) });
    log('staff', a.name, '', 'user_password_reset', '', '', { login: u.login });
    return H.users(d, ctx);
  };
  H.changeOwnPassword = function (d, ctx) {
    var u = staffAuth(ctx.token);
    need(hashPass(u.salt, String(d.oldPassword || '')) === u.hash, 'bad_login');
    need(String(d.newPassword || '').length >= 8, 'weak_password');
    var salt = host.uuid();
    db.update('Users', 'id', u.id, { salt: salt, hash: hashPass(salt, String(d.newPassword)) });
    log('staff', u.name, '', 'password_change', '', '', '');
    return { ok: true };
  };
  H.getSettings = function (d, ctx) {
    staffAuth(ctx.token, true);
    var o = {};
    NL_EDITABLE.forEach(function (k) { o[k] = S[k]; });
    return { values: o, closedToday: S.closedTodayDate === loc(now()).date };
  };
  H.saveSettings = function (d, ctx) {
    var a = staffAuth(ctx.token, true);
    var v = d.values || {}, clean = {};
    var timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    NL_EDITABLE.forEach(function (k) { if (v[k] != null) clean[k] = str(v[k], 2000); });
    ['acceptStart', 'acceptEnd', 'nightStart', 'nightEnd'].forEach(function (k) {
      if (clean[k] != null) need(timeRe.test(clean[k]), 'bad_setting', { key: k });
    });
    need(hm(clean.acceptStart || S.acceptStart) < hm(clean.acceptEnd || S.acceptEnd), 'bad_setting', { key: 'acceptEnd' });
    ['slotMinutes', 'autoReturnDelayMin', 'maxItems', 'bookingDaysAhead', 'warnBeforeCloseMin', 'sessionHours'].forEach(function (k) {
      if (clean[k] != null) need(/^\d{1,4}$/.test(clean[k]), 'bad_setting', { key: k });
    });
    if (clean.maxItems != null) need(Number(clean.maxItems) >= 1 && Number(clean.maxItems) <= 30, 'bad_setting', { key: 'maxItems' });
    if (clean.slotMinutes != null) need(Number(clean.slotMinutes) >= 5, 'bad_setting', { key: 'slotMinutes' });
    if (clean.holidays != null) {
      clean.holidays = list(clean.holidays).join(',');
      list(clean.holidays).forEach(function (x) { need(/^\d{4}-\d{2}-\d{2}$/.test(x), 'bad_setting', { key: 'holidays' }); });
    }
    if (clean.weekendDays != null) {
      clean.weekendDays = list(clean.weekendDays).join(',');
      list(clean.weekendDays).forEach(function (x) { need(/^[0-6]$/.test(x), 'bad_setting', { key: 'weekendDays' }); });
    }
    if (clean.catalogMode != null) need(['local', 'api'].indexOf(clean.catalogMode) >= 0, 'bad_setting', { key: 'catalogMode' });
    var changed = {};
    Object.keys(clean).forEach(function (k) {
      if (String(S[k]) !== clean[k]) { changed[k] = k === 'catalogApiKey' ? '***' : clean[k]; setSetting(k, clean[k]); }
    });
    log('staff', a.name, '', 'settings_change', '', '', changed);
    return H.getSettings(d, ctx);
  };
  H.setClosedToday = function (d, ctx) {
    var a = staffAuth(ctx.token, true);
    var today = loc(now()).date;
    setSetting('closedTodayDate', d.on ? today : '');
    log('staff', a.name, '', d.on ? 'closed_today_on' : 'closed_today_off', '', '', today);
    return H.getSettings(d, ctx);
  };

  /* ---------- Автоматты әрекеттер (Apps Script уақыт триггері шақырады) ---------- */
  function tick() {
    var t = now(), L = loc(t), done = { cancelled: 0, deferred: 0, returned: 0 };
    var orders = db.read('Orders');

    /* 1. Қабылдау жабылғанда: расталмағанды тоқтату, өңделмегенді келесі жұмыс күніне ауыстыру */
    if (isWorkDay(L.date) && L.min >= hm(S.acceptEnd) && S.lastCloseDate !== L.date) {
      var nd = nextWorkDay(L.date);
      orders.forEach(function (o) {
        if (o.status === 'awaiting_choice') {
          setStatus(o, 'cancelled', 'system', 'system', 'auto_cancel', '', 'n_auto_cancel');
          release(o.id);
          done.cancelled++;
        } else if (o.status === 'new' || o.status === 'processing') {
          db.update('Orders', 'id', o.id, { workDate: nd, deferredCount: (Number(o.deferredCount) || 0) + 1 });
          log('system', 'system', o.id, 'defer', o.status, o.status, { to: nd });
          notify('reader', o.id, 'n_deferred', { orderId: o.id, date: nd });
          done.deferred++;
        }
      });
      setSetting('lastCloseDate', L.date);
    }

    /* 2. Түнгі сеанс біткен соң келмеген оқырманның тапсырысы сөреге қайтарылады */
    var delay = (Number(S.autoReturnDelayMin) || 0) * 60000;
    db.read('Orders').forEach(function (o) {
      if ((o.status === 'confirmed' || o.status === 'ready') && o.visitDate && t >= sessionEnd(o.visitDate) + delay) {
        setStatus(o, 'returned_to_shelf', 'system', 'system', 'auto_return', '', 'n_auto_return');
        notify('staff', o.id, 'n_return_needed', { orderId: o.id });
        done.returned++;
      }
    });

    /* 3. Ескі сессияларды тазалау */
    var expired = db.read('Sessions').filter(function (s) { return Number(s.expiresAt) < t; });
    expired.forEach(function (s) { db.removeWhere('Sessions', 'token', s.token); });
    return done;
  }
  H.runTick = function (d, ctx) { staffAuth(ctx.token, true); return tick(); };

  /* ---------- Бастапқы баптау ---------- */
  function ensureAdmin(login, password, name) {
    if (db.read('Users').length) return false;
    var salt = host.uuid();
    db.append('Users', { id: host.uuid().slice(0, 12), login: login, name: name, role: 'admin', salt: salt,
      hash: hashPass(salt, password), active: '1', createdAt: now() });
    return true;
  }

  function handle(req) {
    req = req || {};
    var action = String(req.action || '');
    var fn = H.hasOwnProperty(action) ? H[action] : null;
    try {
      if (!fn) throw NLError('unknown_action');
      var run = function () {
        loadSettings();
        if (host.autoTick) tick();
        return fn(req.data || {}, { token: req.token || '' });
      };
      var data = NL_WRITE_ACTIONS.indexOf(action) >= 0 || host.autoTick ? host.lock(run) : run();
      return { ok: true, data: data };
    } catch (e) {
      if (e && e.code) return { ok: false, error: e.code, params: e.params || {} };
      return { ok: false, error: 'server_error', params: {}, detail: String(e && e.message || e) };
    }
  }

  return {
    handle: handle,
    tick: function () { return host.lock(function () { loadSettings(); return tick(); }); },
    ensureAdmin: function (l, p, n) { loadSettings(); return ensureAdmin(l, p, n); },
    loadSettings: loadSettings
  };
}

/*
 * Түнгі кітапхана — ішкі база (каталог) модулі.
 * Apps Script-те Catalog.gs деп көшіріледі, демо режимде браузерде жүреді.
 *
 * Екі көз бар:
 *   searchLocal — Catalog парағының ішінде жуық (қате терілсе де табатын) іздеу;
 *   searchApi   — кітапхананың электрондық каталогының API-і (кейін қосу үшін дайын адаптер).
 * Режимді әкімші баптауда ауыстырады: catalogMode = local | api.
 */
var NLCatalog = (function () {
  /* Қазақ әріптерін орыс/латын баламасына жақындатамыз, сонда «Әуезов» пен «Ауэзов» бір-біріне жақын болады */
  var MAP = { 'ә': 'а', 'і': 'и', 'ң': 'н', 'ғ': 'г', 'ү': 'у', 'ұ': 'у', 'қ': 'к', 'ө': 'о', 'һ': 'х',
    'ё': 'е', 'э': 'е', 'й': 'и', 'ы': 'и', 'ъ': '', 'ь': '' };

  function normalize(s) {
    s = String(s || '').toLowerCase();
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      out += MAP.hasOwnProperty(ch) ? MAP[ch] : ch;
    }
    return out.replace(/[^0-9a-zа-я]+/g, ' ').trim();
  }
  function tokens(s) { return normalize(s).split(' ').filter(function (t) { return t.length > 0; }); }

  /* Шектелген Левенштейн қашықтығы */
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var best = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (cur[j] < best) best = cur[j];
      }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  function tokenScore(q, words) {
    var best = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (w === q) return 1;
      if (w.indexOf(q) === 0 && q.length >= 2) best = Math.max(best, 0.9);
      else if (q.length >= 3 && w.indexOf(q) > 0) best = Math.max(best, 0.7);
      else if (q.length >= 4) {
        var max = q.length <= 5 ? 1 : 2;
        var cmp = w.length > q.length + 2 ? w.slice(0, q.length + 1) : w;
        var d = lev(q, cmp, max);
        if (d <= max) best = Math.max(best, 0.75 - d * 0.15);
      }
    }
    return best;
  }

  function searchLocal(rows, q, limit) {
    var qt = tokens(q), qd = String(q || '').replace(/[^0-9xX]/g, '');
    if (!qt.length) return [];
    var res = [];
    rows.forEach(function (r) {
      var isbn = String(r.isbn || '').replace(/[^0-9xX]/g, '');
      var score = 0;
      if (qd.length >= 8 && isbn && isbn.indexOf(qd) >= 0) score = 10;
      else {
        var words = tokens(r.title + ' ' + r.author);
        var sum = 0, hit = 0;
        qt.forEach(function (t) { var s = tokenScore(t, words); sum += s; if (s > 0) hit++; });
        if (hit === 0 || hit < Math.ceil(qt.length * 0.6)) return;
        score = sum / qt.length;
        if (normalize(r.title).indexOf(normalize(q)) >= 0) score += 0.5;
      }
      res.push({ score: score, item: r });
    });
    res.sort(function (a, b) { return b.score - a.score; });
    return res.slice(0, limit || 20).map(function (x) {
      var r = x.item;
      return { id: r.id, title: r.title, author: r.author, year: r.year, isbn: r.isbn, language: r.language,
        subject: r.subject, shelf: r.shelf, reservedBy: r.reservedBy || '', score: Math.round(x.score * 100) / 100 };
    });
  }

  /*
   * Электрондық каталог API адаптері.
   * catalogApiUrl ішінде {q} орнына іздеу сөзі қойылады, мысалы:
   *   https://catalog.example.kz/api/search?query={q}&limit={limit}
   * Жауап массив не { items: [...] } болуы керек. Әр жазбада: id, title, author, year, isbn, shelf.
   * Басқа пішім болса, тек осы функциядағы mapItem бөлігін өзгерту жеткілікті.
   */
  function searchApi(host, S, q, limit) {
    var url = String(S.catalogApiUrl).replace('{q}', encodeURIComponent(q)).replace('{limit}', String(limit || 20));
    var headers = S.catalogApiKey ? { Authorization: 'Bearer ' + S.catalogApiKey } : {};
    var data = host.fetchJson(url, headers);
    var arr = Array.isArray(data) ? data : (data && (data.items || data.results || data.records)) || [];
    return arr.slice(0, limit || 20).map(function mapItem(r) {
      return { id: String(r.id || r.inventory || r.barcode || ''), title: r.title || r.name || '',
        author: r.author || r.authors || '', year: String(r.year || r.date || ''), isbn: r.isbn || '',
        language: r.language || '', subject: r.subject || '', shelf: r.shelf || r.location || r.cipher || '',
        reservedBy: '' };
    });
  }

  /* CSV не Sheets кестесін ішкі пішімге келтіру. aliases сөздіктен келеді: { title: ['атауы','название',...] } */
  function mapTable(table, aliases) {
    var head = (table[0] || []).map(function (h) { return normalize(h); });
    var fields = ['id', 'title', 'author', 'year', 'isbn', 'language', 'subject', 'shelf'];
    var idx = {};
    fields.forEach(function (f) {
      var names = [f].concat(aliases[f] || []).map(normalize);
      for (var i = 0; i < head.length; i++) if (names.indexOf(head[i]) >= 0) { idx[f] = i; break; }
    });
    if (idx.title == null) return [];
    return table.slice(1).map(function (row) {
      var o = {};
      fields.forEach(function (f) { o[f] = idx[f] == null ? '' : String(row[idx[f]] == null ? '' : row[idx[f]]).trim(); });
      return o;
    }).filter(function (o) { return o.title; });
  }

  return { normalize: normalize, searchLocal: searchLocal, searchApi: searchApi, mapTable: mapTable };
})();

export { createCore, NL_SCHEMA, NL_WRITE_ACTIONS, NL_DEFAULTS, NLCatalog };
