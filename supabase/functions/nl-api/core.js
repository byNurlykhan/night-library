// АВТОМАТТЫ ЖАСАЛҒАН ФАЙЛ. Өзгертпеңіз: shared/ ішін өзгертіп, scripts/build-core.mjs іске қосыңыз.
/*
 * Түнгі кітапхана — бизнес-логиканың түпнұсқасы.
 * scripts/build-core.mjs оны supabase/functions/nl-api/core.js файлына жинайды.
 * Мұнда пайдаланушыға көрінетін бірде бір мәтін жоқ: тек кодтар мен кілттер.
 * Мәтіндер фронтендтегі js/dict.js сөздігінде.
 *
 * host.db толық кестелерді емес, handler.js осы әрекетке жүктеген жолдарды ғана көреді.
 * Жаңа әрекет қоссаңыз, оған керек жолдарды handler.js ішіндегі plan() функциясына қосыңыз.
 */

var NL_SCHEMA = {
  Settings: ['key', 'value'],
  Users: ['id', 'login', 'name', 'role', 'salt', 'hash', 'active', 'createdAt'],
  Sessions: ['token', 'userId', 'expiresAt'],
  Orders: ['id', 'ticket', 'lang', 'status', 'createdAt', 'updatedAt', 'workDate', 'readerName',
    'visitDate', 'visitTime', 'assignedTo', 'deferredCount', 'note', 'issuedAt', 'returnedAt', 'overdueAt', 'remindedAt', 'readerId'],
  Requests: ['orderId', 'n', 'title', 'author', 'year', 'language', 'subject', 'isbn', 'comment'],
  Offers: ['id', 'orderId', 'n', 'catalogId', 'kind', 'title', 'author', 'year', 'shelf', 'note',
    'selected', 'returned', 'image'],
  Notifications: ['id', 'audience', 'orderId', 'key', 'params', 'createdAt', 'readBy', 'hiddenBy'],
  /* Тіркелген оқырман: тек телефоны мен аты-жөні. Код пен токен хэштелген күйде сақталады */
  Readers: ['id', 'phone', 'name', 'createdAt', 'code', 'codeUntil', 'codeBy'],
  ReaderSessions: ['token', 'readerId', 'expiresAt'],
  Log: ['ts', 'time', 'actorType', 'actor', 'orderId', 'action', 'fromStatus', 'toStatus', 'details']
};

/* Әдепкі баптаулар. Нақты мәндер nl_settings кестесінде сақталады және әкімші панелінен өзгертіледі. */
var NL_DEFAULTS = {
  acceptStart: '09:00',
  acceptEnd: '16:00',
  nightStart: '19:00',
  nightEnd: '23:00',
  slotMinutes: '30',
  autoReturnDelayMin: '30',
  returnRemindAt: '23:20',
  maxItems: '5',
  bookingDaysAhead: '7',
  weekendDays: '',
  holidays: '',
  closedTodayDate: '',
  warnBeforeCloseMin: '30',
  utcOffset: '5',
  orderPrefix: 'ТК',
  sessionHours: '12',
  lastCloseDate: '',
  lastBackupAt: '',
  lastBackupError: ''
};

var NL_EDITABLE = ['acceptStart', 'acceptEnd', 'nightStart', 'nightEnd', 'slotMinutes',
  'autoReturnDelayMin', 'returnRemindAt', 'maxItems', 'bookingDaysAhead', 'weekendDays', 'holidays',
  'warnBeforeCloseMin', 'orderPrefix', 'sessionHours'];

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

/* Осы әрекеттер ортақ құлыппен (lock) кезекпен орындалады.
   login мұнда жоқ: құпиясөзді тексеру баяу, ол басқалардың жұмысын тоқтатып тұрмауы керек. */
var NL_WRITE_ACTIONS = ['createOrder', 'readerSelect', 'readerConfirm', 'readerMarkRead', 'readerHide', 'logout', 'accRegister', 'accDelete',
  'saveOffers', 'transition', 'returnItems', 'markReturned', 'staffMarkRead', 'staffHide',
  'addUser', 'setUserActive', 'resetPassword', 'changeOwnPassword', 'saveSettings', 'setClosedToday', 'runTick'];

/* Телефонды бір пішімге келтіреді: 8 701…, 701…, +7 701… → +7701…. Қате болса, бос мәтін */
function NLPhone(v) {
  var raw = String(v == null ? '' : v).trim(), g = raw.replace(/\D/g, '');
  if (raw.charAt(0) !== '+' && g.length === 10) g = '7' + g;
  if (raw.charAt(0) !== '+' && g.length === 11 && g.charAt(0) === '8') g = '7' + g.slice(1);
  return /^7\d{10}$/.test(g) || (raw.charAt(0) === '+' && /^[1-689]\d{8,14}$/.test(g)) ? '+' + g : '';
}

function NLError(code, params) {
  var e = new Error(code);
  e.code = code;
  e.params = params || {};
  return e;
}

/**
 * host: { now(), db, sha256(str), kdf(salt, pass, iterations), uuid(), lock(fn), logTotal? }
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
      params: JSON.stringify(params || {}), createdAt: now(), readBy: '', hiddenBy: ''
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
  /* Қор платформада жоқ. Бір дананы екі адамға бермеу үшін басқа тапсырыстарда ұсталып тұрған
     әдебиетпен салыстырамыз: инвентарлық нөмірі бірдей болса, дәл сол дана (exact), шифры ғана бірдей
     болса, басқа дана болуы мүмкін, сондықтан кітапханашыға ескерту ғана шығады. */
  function code(v) { return String(v || '').toLowerCase().replace(/\s+/g, ''); }
  function heldBy(f, orderId) {
    var inv = code(f.catalogId), shelf = code(f.shelf), hit = null, on = {};
    if (!inv && !shelf) return null;
    db.read('Orders').forEach(function (o) {
      if (['confirmed', 'ready', 'issued', 'returned_to_shelf'].indexOf(o.status) >= 0) on[o.id] = 1;
    });
    db.read('Offers').forEach(function (x) {
      if (x.orderId === orderId || !on[x.orderId] || String(x.selected) !== '1' || String(x.returned) === '1') return;
      if (inv && code(x.catalogId) === inv) hit = { id: x.orderId, exact: true };
      else if (!hit && shelf && code(x.shelf) === shelf && !(inv && code(x.catalogId))) hit = { id: x.orderId, exact: false };
    });
    return hit;
  }

  function phoneOf(o) {
    var u = o.readerId ? byId('Readers', o.readerId) : null;
    return u ? u.phone : '';
  }
  /* Оқырманның қолындағы, әлі қайтпаған әдебиет */
  function notBack(o) {
    return db.read('Offers').filter(function (f) {
      return f.orderId === o.id && String(f.selected) === '1' && String(f.returned) !== '1';
    });
  }
  function isOverdue(o) {
    return o.status === 'issued' && !!o.visitDate && now() >= sessionEnd(o.visitDate) + (Number(S.autoReturnDelayMin) || 0) * 60000;
  }

  function orderView(o, staff) {
    var reqs = db.read('Requests').filter(function (r) { return r.orderId === o.id; })
      .sort(function (a, b) { return a.n - b.n; });
    var offers = db.read('Offers').filter(function (r) { return r.orderId === o.id; })
      .sort(function (a, b) { return a.n - b.n || String(a.title).localeCompare(String(b.title)) || (a.id < b.id ? -1 : 1); });
    var v = {
      id: o.id, status: o.status, createdAt: Number(o.createdAt), updatedAt: Number(o.updatedAt),
      workDate: o.workDate, visitDate: o.visitDate, visitTime: o.visitTime, readerName: o.readerName,
      deferredCount: Number(o.deferredCount || 0), lang: o.lang,
      issuedAt: Number(o.issuedAt) || 0, returnedAt: Number(o.returnedAt) || 0, overdue: isOverdue(o),
      requests: reqs.map(function (r) {
        return { n: Number(r.n), title: r.title, author: r.author, year: r.year, language: r.language,
          subject: r.subject, isbn: r.isbn, comment: r.comment };
      }),
      offers: offers.map(function (f) {
        var x = { id: f.id, n: Number(f.n), kind: f.kind, title: f.title, author: f.author, year: f.year,
          shelf: f.shelf, note: f.note, image: f.image || '', selected: f.selected === '1' || f.selected === 1 || f.selected === true,
          returned: String(f.returned) === '1' };
        if (staff) x.catalogId = f.catalogId;
        return x;
      })
    };
    if (staff) {
      v.ticket = o.ticket; v.phone = phoneOf(o); v.assignedTo = o.assignedTo; v.note = o.note;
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
  /* Құпиясөз PBKDF2 арқылы баяу хэштеледі: база ұрланса да, құпиясөзді теріп табу қиын.
     Ескі SHA-256 хэштер кіру сәтінде өзі жаңартылады. */
  var KDF_ITER = 600000;
  function hashPass(salt, pass) { return 'pbkdf2$' + KDF_ITER + '$' + host.kdf(salt, pass, KDF_ITER); }
  function same(a, b) {
    if (a.length !== b.length) return false;
    var x = 0;
    for (var i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return x === 0;
  }
  function passOk(u, pass) {
    var hash = String(u.hash || ''), p = hash.split('$');
    if (!hash) return false;
    if (p[0] === 'pbkdf2') return same(host.kdf(u.salt, pass, Number(p[1])), p[2]);
    return same(host.sha256(u.salt + '|' + pass), hash);
  }
  function userView(u) {
    return { id: u.id, login: u.login, name: u.name, role: u.role, active: String(u.active) === '1',
      createdAt: Number(u.createdAt) };
  }

  /* ---------- Әрекеттер (API) ---------- */
  var H = {};

  /* Жалпыға ашық: қабылдау күйі және сервер уақыты */
  H.status = function () {
    return {
      serverNow: now(), utcOffset: Number(S.utcOffset || 5), accept: acceptState(now()),
      night: { start: S.nightStart, end: S.nightEnd, slots: slots(), dates: visitDates() },
      maxItems: Number(S.maxItems) || 5, pushKey: S.vapidPublic || ''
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

    var acc = account(d);
    var t = now(), L = loc(t), year = L.date.slice(0, 4), key = 'seq_' + year;
    var seq = (Number(S[key]) || 0) + 1;
    setSetting(key, seq);
    var id = (S.orderPrefix || 'ТК') + '-' + year + '-' + pad(seq, 5);
    db.append('Orders', { id: id, ticket: ticket, lang: lang, status: 'new', createdAt: t, updatedAt: t,
      workDate: L.date, deferredCount: 0, readerId: acc ? acc.id : '' });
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
    var conflicts = chosen.filter(function (f) { var x = heldBy(f, o.id); return x && x.exact; })
      .map(function (f) { return f.title; });
    need(conflicts.length === 0, 'item_reserved', { titles: conflicts.join(', ') });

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
    var items = db.read('Notifications').filter(function (n) { return n.audience === 'reader' && ids[n.orderId] && !n.hiddenBy; })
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

  /* Хабарламаны тізімнен алып тастау. Жазбаның өзі базада қалады: hiddenBy белгісі ғана қойылады.
     ids берілмесе, тізім толық тазаланады. */
  function wantedIds(d) {
    if (!Array.isArray(d.ids)) return function () { return true; };
    var on = {};
    d.ids.slice(0, 300).forEach(function (x) { on[String(x)] = 1; });
    return function (id) { return on[id] === 1; };
  }
  H.readerHide = function (d) {
    var ids = {}, want = wantedIds(d), patches = {};
    (d.pairs || []).slice(0, 30).forEach(function (p) { try { ids[readerAuth(p).id] = 1; } catch (e) { /* - */ } });
    db.read('Notifications').forEach(function (n) {
      if (n.audience === 'reader' && ids[n.orderId] && !n.hiddenBy && want(n.id)) patches[n.id] = { readBy: 'r', hiddenBy: 'r' };
    });
    db.updateMany('Notifications', 'id', patches);
    return { hidden: Object.keys(patches).length };
  };

  /* ----- Тіркелген оқырман -----
     Тек телефон мен аты-жөні сұралады. Телефон СМС арқылы тексерілмейді, сондықтан нөмірді білу жеткіліксіз:
     басқа құрылғыдан бір реттік кодпен ғана кіреді. Кодты оқырманның өз құрылғысы не кітапханашы береді. */
  var ACC_DAYS = 365, CODE_MIN = 15;
  function phone(v) { var p = NLPhone(v); need(p, 'bad_phone'); return p; }
  function byPhone(p) { return db.read('Readers').filter(function (u) { return u.phone === p; })[0] || null; }
  function account(d) {
    if (!d.acc) return null;
    var hash = host.sha256(String(d.acc));
    var s = db.read('ReaderSessions').filter(function (x) { return x.token === hash && Number(x.expiresAt) > now(); })[0];
    return s ? byId('Readers', s.readerId) : null;
  }
  function needAccount(d) { var u = account(d); need(u, 'acc_expired'); return u; }
  function accLog(u, action, details) { log('account', u.id, '', action, '', '', details || ''); }
  function openAccount(u) {
    var token = host.uuid() + host.uuid();
    db.append('ReaderSessions', { token: host.sha256(token), readerId: u.id, expiresAt: now() + ACC_DAYS * 86400000 });
    return token;
  }
  function accView(u) {
    var mine = db.read('Orders').filter(function (o) { return o.readerId === u.id; })
      .sort(function (a, b) { return Number(b.createdAt) - Number(a.createdAt); }).slice(0, 30);
    return { id: u.id, phone: u.phone, name: u.name, createdAt: Number(u.createdAt),
      pairs: mine.map(function (o) { return { orderId: o.id, ticket: o.ticket }; }) };
  }
  /* Осы құрылғыдағы бұрынғы тапсырыстар тіркелгіге қосылады (билеті дәл келсе және басқа біреудікі болмаса) */
  function adopt(u, pairs) {
    (Array.isArray(pairs) ? pairs : []).slice(0, 30).forEach(function (p) {
      try { var o = readerAuth(p || {}); if (!o.readerId) db.update('Orders', 'id', o.id, { readerId: u.id }); } catch (e) { /* - */ }
    });
  }
  function newCode(u, by) {
    var c = String(parseInt(host.uuid().slice(0, 12), 16) % 1000000);
    while (c.length < 6) c = '0' + c;
    db.update('Readers', 'id', u.id, { code: host.sha256(u.id + '|' + c), codeUntil: now() + CODE_MIN * 60000, codeBy: by });
    return { code: c, minutes: CODE_MIN };
  }
  function accName(v) {
    var name = str(v, 120).replace(/\s+/g, ' ');
    need(name.length >= 3 && !/\d/.test(name), 'bad_name');
    return name;
  }

  H.accRegister = function (d) {
    var p = phone(d.phone), name = accName(d.name);
    need(!byPhone(p), 'phone_taken');
    var u = { id: host.uuid().slice(0, 12), phone: p, name: name, createdAt: now() };
    db.append('Readers', u);
    accLog(u, 'acc_register');
    adopt(u, d.pairs);
    return { acc: openAccount(u), account: accView(u) };
  };
  H.accLogin = function (d) {
    var p = phone(d.phone), u = byPhone(p), c = digits(d.code);
    need(u && u.code && Number(u.codeUntil) > now() && same(host.sha256(u.id + '|' + c), u.code), 'bad_code');
    /* Кодты кітапханашы берсе (телефон жоғалған, нөмірді бөтен адам тіркеген), бұрынғы құрылғылар шығарылады */
    if (u.codeBy === 'staff') db.removeWhere('ReaderSessions', 'readerId', u.id);
    db.update('Readers', 'id', u.id, { code: '', codeUntil: '', codeBy: '' });
    accLog(u, 'acc_login');
    adopt(u, d.pairs);
    return { acc: openAccount(u), account: accView(u) };
  };
  H.accSync = function (d) {
    var u = needAccount(d), hash = host.sha256(String(d.acc)), until = now() + ACC_DAYS * 86400000;
    db.read('ReaderSessions').forEach(function (s) {
      if (s.token === hash && Number(s.expiresAt) < until - 30 * 86400000) db.update('ReaderSessions', 'token', hash, { expiresAt: until });
    });
    return accView(u);
  };
  H.accSave = function (d) {
    var u = needAccount(d), name = accName(d.name);
    if (name !== u.name) { db.update('Readers', 'id', u.id, { name: name }); accLog(u, 'acc_rename'); }
    return accView(byId('Readers', u.id));
  };
  H.accCode = function (d) { var u = needAccount(d); accLog(u, 'acc_code'); return newCode(u, 'self'); };
  H.accLogout = function (d) {
    if (d.acc) db.removeWhere('ReaderSessions', 'token', host.sha256(String(d.acc)));
    return { ok: true };
  };
  /* Тіркелгіні жою: телефоны мен аты-жөні өшеді, тапсырыстар кітапхана есебінде қалады */
  H.accDelete = function (d) {
    var u = needAccount(d), mine = db.read('Orders').filter(function (o) { return o.readerId === u.id; });
    need(!mine.some(function (o) { return o.status === 'issued'; }), 'acc_has_books');
    mine.forEach(function (o) { db.update('Orders', 'id', o.id, { readerId: '' }); });
    db.removeWhere('ReaderSessions', 'readerId', u.id);
    db.removeWhere('Readers', 'id', u.id);
    accLog(u, 'acc_delete');
    return { ok: true };
  };

  /* ----- Кітапханашы ----- */
  /* Барлық телефонды тізіп шығуға болмайды: нөмірдің не аттың бөлігі керек */
  H.staffReaders = function (d, ctx) {
    staffAuth(ctx.token);
    var q = str(d.q, 60), g = digits(q);
    need(g.length >= 4 || q.replace(/[\d\s+()-]/g, '').length >= 3, 'query_short');
    return { readers: db.read('Readers').slice(0, 20).map(function (u) {
      return { id: u.id, phone: u.phone, name: u.name, createdAt: Number(u.createdAt) };
    }) };
  };
  H.staffReaderCode = function (d, ctx) {
    var s = staffAuth(ctx.token), u = byId('Readers', d.id);
    need(u, 'not_found');
    log('staff', s.name, '', 'acc_code', '', '', { reader: u.id });
    return newCode(u, 'staff');
  };

  H.login = function (d) {
    var login = str(d.login, 40).toLowerCase();
    var u = null;
    db.read('Users').forEach(function (r) { if (String(r.login).toLowerCase() === login) u = r; });
    var pass = String(d.password || '').slice(0, 200);
    if (!u || String(u.active) !== '1') {
      hashPass('-', pass); /* жауап уақыты бойынша логиннің бар-жоғын білуге болмасын */
      throw NLError('bad_login');
    }
    if (!passOk(u, pass)) throw NLError('bad_login');
    if (String(u.hash).indexOf('pbkdf2$') !== 0) {
      var salt = host.uuid();
      db.update('Users', 'id', u.id, { salt: salt, hash: hashPass(salt, pass) });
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
        toReturn: toReturn,
        overdue: orders.filter(isOverdue).length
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
    v.offers.forEach(function (f) { f.heldBy = heldBy(f, o.id); });
    return v;
  };

  H.saveOffers = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var o = findOrder(d.orderId);
    need(o, 'order_not_found');
    need(['new', 'processing', 'awaiting_choice'].indexOf(o.status) >= 0, 'bad_status');
    var asked = {};
    db.read('Requests').forEach(function (r) { if (r.orderId === o.id) asked[Number(r.n)] = r; });
    var imageRe = new RegExp('^' + digits(o.id) + '/[0-9a-f]{32}\\.jpg$');
    var rows = (d.offers || []).slice(0, 60).map(function (f) {
      f = f || {};
      var image = imageRe.test(String(f.image || '')) ? String(f.image) : '';
      /* Тек скрин жіберілсе, атауы оқырманның сұранысынан алынады */
      var title = str(f.title, 300) || (image && asked[Number(f.n)] ? asked[Number(f.n)].title : '');
      var kind = ['found', 'alternative', 'notfound'].indexOf(f.kind) >= 0 ? f.kind : 'found';
      return { id: host.uuid(), orderId: o.id, n: Number(f.n) || 0, catalogId: str(f.catalogId, 60), kind: kind,
        title: title, author: str(f.author, 200), year: str(f.year, 10), shelf: str(f.shelf, 80),
        note: str(f.note, 500), selected: '0', returned: '0', image: image };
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
    /* Аяқтау — оқырман қолындағының бәрін қайтарды деген сөз */
    if (d.to === 'completed') return H.returnItems({ orderId: o.id }, ctx);
    if (d.to === 'processing') db.update('Orders', 'id', o.id, { assignedTo: u.name });
    if (d.to === 'issued') db.update('Orders', 'id', o.id, { issuedAt: now() });
    var note = str(d.note, 500);
    if (note) db.update('Orders', 'id', o.id, { note: note });
    setStatus(o, d.to, 'staff', u.name, 'set_' + d.to, note);
    if (d.to === 'returned_to_shelf') notify('staff', o.id, 'n_return_needed', { orderId: o.id });
    return H.getOrder({ orderId: o.id }, ctx);
  };

  /* Оқырман әдебиетті қайтарды. offerIds берілмесе, қолындағының бәрі қайтарылған болып белгіленеді.
     Соңғысы қайтқанда тапсырыс өзі аяқталады, оқырманға растау хабары барады. */
  H.returnItems = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var o = findOrder(d.orderId);
    need(o, 'order_not_found');
    need(o.status === 'issued', 'bad_status');
    var only = Array.isArray(d.offerIds) ? d.offerIds.map(String) : null;
    var back = notBack(o).filter(function (f) { return !only || only.indexOf(String(f.id)) >= 0; });
    need(!only || back.length, 'not_found');
    back.forEach(function (f) {
      db.update('Offers', 'id', f.id, { returned: '1' });
      log('staff', u.name, o.id, 'item_given_back', o.status, o.status, [f.title, f.shelf].filter(Boolean).join(' · '));
    });
    if (!notBack(o).length) {
      db.update('Orders', 'id', o.id, { returnedAt: now() });
      setStatus(o, 'completed', 'staff', u.name, 'set_completed', '');
    }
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
    /* Оқырманның қолында жүргендер: уақыты өткендері жоғарыда */
    var out = db.read('Orders').filter(function (o) { return o.status === 'issued'; }).map(function (o) {
      return { id: o.id, ticket: o.ticket, readerName: o.readerName, phone: phoneOf(o), visitDate: o.visitDate, issuedAt: Number(o.issuedAt) || 0,
        overdue: isOverdue(o), items: notBack(o).map(function (f) { return { title: f.title, author: f.author, shelf: f.shelf }; }) };
    }).sort(function (a, b) { return (b.overdue - a.overdue) || (a.visitDate < b.visitDate ? -1 : a.visitDate > b.visitDate ? 1 : 0); });
    return { groups: groups, out: out };
  };

  H.markReturned = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var f = byId('Offers', d.offerId);
    need(f, 'not_found');
    var o = byId('Orders', f.orderId);
    need(o && o.status === 'returned_to_shelf', 'bad_status');
    db.update('Offers', 'id', f.id, { returned: '1' });
    log('staff', u.name, o.id, 'item_returned', o.status, o.status, { title: f.title, shelf: f.shelf });
    var left = db.read('Offers').filter(function (x) {
      return x.orderId === o.id && String(x.selected) === '1' && String(x.returned) !== '1';
    }).length;
    if (!left) log('staff', u.name, o.id, 'all_returned', o.status, o.status, '');
    return H.returnList({}, ctx);
  };

  H.staffNotifications = function (d, ctx) {
    var u = staffAuth(ctx.token);
    var items = db.read('Notifications').filter(function (n) { return n.audience === 'staff' && list(n.hiddenBy).indexOf(u.id) < 0; })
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

  H.staffHide = function (d, ctx) {
    var u = staffAuth(ctx.token), want = wantedIds(d), patches = {};
    db.read('Notifications').forEach(function (n) {
      if (n.audience === 'staff' && want(n.id) && list(n.hiddenBy).indexOf(u.id) < 0) {
        patches[n.id] = { hiddenBy: list(n.hiddenBy).concat([u.id]).join(',') };
      }
    });
    db.updateMany('Notifications', 'id', patches);
    return { hidden: Object.keys(patches).length };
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
    var total = host.logTotal == null ? rows.length : host.logTotal;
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
    need(String(d.password || '').length >= 8 && String(d.password).length <= 200, 'weak_password');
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
    need(String(d.password || '').length >= 8 && String(d.password).length <= 200, 'weak_password');
    var salt = host.uuid();
    db.update('Users', 'id', u.id, { salt: salt, hash: hashPass(salt, String(d.password)) });
    log('staff', a.name, '', 'user_password_reset', '', '', { login: u.login });
    return H.users(d, ctx);
  };
  H.changeOwnPassword = function (d, ctx) {
    var u = staffAuth(ctx.token);
    need(passOk(u, String(d.oldPassword || '').slice(0, 200)), 'bad_login');
    need(String(d.newPassword || '').length >= 8 && String(d.newPassword).length <= 200, 'weak_password');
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
    ['acceptStart', 'acceptEnd', 'nightStart', 'nightEnd', 'returnRemindAt'].forEach(function (k) {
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
    var changed = {};
    Object.keys(clean).forEach(function (k) {
      if (String(S[k]) !== clean[k]) { changed[k] = clean[k]; setSetting(k, clean[k]); }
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

  /* ---------- Автоматты әрекеттер (pg_cron 5 минут сайын шақырады) ---------- */
  function tick() {
    var t = now(), L = loc(t), done = { cancelled: 0, deferred: 0, returned: 0, reminded: 0, overdue: 0 };
    var orders = db.read('Orders');

    /* 1. Қабылдау жабылғанда: расталмағанды тоқтату, өңделмегенді келесі жұмыс күніне ауыстыру */
    if (isWorkDay(L.date) && L.min >= hm(S.acceptEnd) && S.lastCloseDate !== L.date) {
      var nd = nextWorkDay(L.date);
      orders.forEach(function (o) {
        if (o.status === 'awaiting_choice') {
          setStatus(o, 'cancelled', 'system', 'system', 'auto_cancel', '', 'n_auto_cancel');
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
      /* Әдебиет әлі қолында болса, белгіленген уақытта (23:20) бір рет еске саламыз. Сервер ұзақ тоқтап қалса,
         кешіккен еске салу жіберілмейді: оның орнына кешігу туралы ескерту барады. */
      if (o.status === 'issued' && o.visitDate && !o.remindedAt && t >= slotEpoch(o.visitDate, S.returnRemindAt)) {
        db.update('Orders', 'id', o.id, { remindedAt: t });
        if (t < slotEpoch(o.visitDate, S.returnRemindAt) + 30 * 60000 && !o.overdueAt) {
          log('system', 'system', o.id, 'return_reminder', o.status, o.status, '');
          notify('reader', o.id, 'n_return_soon', { orderId: o.id });
          done.reminded++;
        }
      }
      /* Берілген әдебиет сеанс біткенше қайтпаса, қызметкер мен оқырманға бір рет ескертіледі */
      if (isOverdue(o) && !o.overdueAt) {
        db.update('Orders', 'id', o.id, { overdueAt: t });
        log('system', 'system', o.id, 'overdue', o.status, o.status, '');
        notify('reader', o.id, 'n_not_returned', { orderId: o.id });
        notify('staff', o.id, 'n_reader_overdue', { orderId: o.id });
        done.overdue++;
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
        return fn(req.data || {}, { token: req.token || '' });
      };
      var data = NL_WRITE_ACTIONS.indexOf(action) >= 0 ? host.lock(run) : run();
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
    loadSettings: loadSettings,
    /* handler.js ішіндегі SQL-мен орындалатын әрекеттерге (көшірме, сурет, push) керек бөліктер */
    staff: function (token, adminOnly) { loadSettings(); return staffAuth(token, adminOnly); },
    log: log,
    setSetting: setSetting
  };
}

export { createCore, NL_SCHEMA, NL_WRITE_ACTIONS, NL_DEFAULTS, NLPhone };
