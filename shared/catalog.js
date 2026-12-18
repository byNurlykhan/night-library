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
