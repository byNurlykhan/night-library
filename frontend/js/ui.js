/* UI құралдары: тіл, элемент құрастыру, белгішелер, пішімдеу, хабар терезелері, экспорт */
(function () {
  'use strict';
  const { Store, Clock } = window.NL;

  /* ---------- Тіл ---------- */
  const LANGS = ['kk', 'ru', 'en'];
  let lang = Store.get('lang', 'kk');
  if (LANGS.indexOf(lang) < 0) lang = 'kk';

  function t(key, params) {
    const d = window.NL_DICT;
    let s = (d[lang] && d[lang][key]);
    if (s == null) s = d.kk[key];
    if (s == null) { console.warn('i18n missing:', key); return key; }
    if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] == null ? '' : params[k]));
    return s;
  }
  function plural(key, n) {
    /* Орыс тіліндегі көпше түрлер: key_one / key_few / key_many */
    if (lang === 'ru') {
      const m10 = n % 10, m100 = n % 100;
      const f = m10 === 1 && m100 !== 11 ? 'one' : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? 'few' : 'many';
      return t(key + '_' + f, { n });
    }
    if (lang === 'en') return t(key + (n === 1 ? '_one' : '_many'), { n });
    return t(key + '_many', { n });
  }
  function setLang(l) {
    if (LANGS.indexOf(l) < 0) return;
    lang = l; Store.set('lang', l);
    document.documentElement.lang = l;
    window.dispatchEvent(new CustomEvent('nl:lang'));
  }
  const getLang = () => lang;
  const locale = () => ({ kk: 'kk-KZ', ru: 'ru-RU', en: 'en-GB' })[lang];

  /* ---------- Элемент құрастыру ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'html') el.innerHTML = v; /* тек ішкі SVG үшін */
        else if (k in el && k !== 'list' && k !== 'form') { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    append(el, kids);
    return el;
  }
  function append(el, kids) {
    kids.forEach(k => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) append(el, k);
      else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
    });
  }

  /* ---------- Белгішелер (Lucide стилі, жіңішке сызық) ---------- */
  const P = {
    more: '<circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/>',
    qr: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M14 14h3v3M21 14v.01M21 18v3h-3M14 21v-1M12 3v5M12 12H8M3 12h1M21 11h-5"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.2"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.6-3.6a2 2 0 0 0-2.8 0L5.5 20.5"/>',
    printer: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 9V3h12v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    list: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    filter: '<path d="M3 6h18M7 12h10M10 18h4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    book: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    lamp: '<path d="m14 5-3 3 2 7 8-8-7-2Z"/><path d="m14 5-3 3-3-3 3-3Z"/><path d="M9.5 6.5 4 12l3 6"/><path d="M3 22v-2a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2H3Z"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    rotate: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8M10 9H8"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
    share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13"/>',
    library: '<path d="m16 6 4 14M12 6v14M8 8v12M4 4v16"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
    archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
    phone: '<rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M12 18h.01"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
    addSquare: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
    trash: '<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>'
  };
  function icon(name, size) {
    const s = size || 20;
    const span = document.createElement('span');
    span.className = 'ic';
    span.innerHTML = `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
    return span;
  }

  /* ---------- Пішімдеу: күн мен уақыт тілге сай, әрқашан Алматы уақытымен ---------- */
  /* Ай мен апта күндерінің атаулары сөздіктен алынады: кейбір браузерлерде қазақ тілі Intl ішінде жоқ */
  function shifted(ms) { return new Date(ms + (Clock.offsetH || 5) * 3600000); }
  function hhmm(d) { return String(d.getUTCHours()).padStart(2, '0') + t('time.sep') + String(d.getUTCMinutes()).padStart(2, '0'); }
  function fmtDateTime(ms) {
    const d = shifted(ms);
    return t('fmt.dateTime', { d: d.getUTCDate(), mon: t('mon.short.' + (d.getUTCMonth() + 1)), time: hhmm(d) });
  }
  const fmtTime = ms => hhmm(shifted(ms));
  function fmtDay(dateStr, long) {
    const d = new Date(Date.parse(dateStr + 'T12:00:00Z'));
    const p = { d: d.getUTCDate(), wd: t('wd.' + d.getUTCDay()), mon: t((long ? 'mon.long.' : 'mon.short.') + (d.getUTCMonth() + 1)) };
    return t(long ? 'fmt.dayLong' : 'fmt.day', p);
  }
  function fmtCountdown(ms) {
    ms = Math.max(0, ms);
    const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60;
    return [hh, mm, ss].map(v => String(v).padStart(2, '0')).join(':');
  }
  function localToday() {
    const n = Clock.now() || Date.now();
    return new Date(n + (Clock.offsetH || 5) * 3600000).toISOString().slice(0, 10);
  }

  /* ---------- Мәртебе белгісі ---------- */
  /* Әр мәртебенің өз түсі бар: styles.css ішіндегі .st-<мәртебе> класы */
  const STATUS_TONE = {};
  function statusBadge(st) {
    return h('span', { class: 'badge st-' + st }, h('i', { class: 'dot' }), t('status.' + st));
  }

  /* ---------- Хабар (toast) ---------- */
  let toastTimer;
  function toast(msg, kind) {
    let el = document.getElementById('toast');
    el.className = 'toast show ' + (kind || '');
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
  }
  function errText(e) {
    const code = (e && e.code) || 'server_error';
    const d = window.NL_DICT[lang] || window.NL_DICT.kk;
    const key = 'err.' + code;
    if (d[key] == null && window.NL_DICT.kk[key] == null) return t('err.server_error');
    const p = Object.assign({}, e.params || {});
    if (p.key) p.key = t('set.' + p.key);
    return t(key, p);
  }
  const toastErr = e => toast(errText(e), 'error');

  /* ---------- Төменнен шығатын парақ (sheet) ---------- */
  function sheet(content, opts) {
    opts = opts || {};
    const back = h('div', { class: 'sheet-back' });
    const box = h('div', { class: 'sheet' + (opts.class ? ' ' + opts.class : ''), role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'sheet-grip' }), content);
    back.appendChild(box);
    document.body.appendChild(back);
    requestAnimationFrame(() => back.classList.add('show'));
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      window.removeEventListener('hashchange', close);
      back.classList.remove('show'); setTimeout(() => back.remove(), 250); if (opts.onClose) opts.onClose(); };
    /* «Артқа» басылса, терезе басқа беттің үстінде қалмауы керек */
    window.addEventListener('hashchange', close);
    back.addEventListener('click', e => { if (e.target === back && !opts.sticky) close(); });
    return close;
  }
  function confirmSheet(title, text, okLabel, danger) {
    return new Promise(resolve => {
      let close;
      const done = v => { resolve(v); close(); };
      close = sheet(h('div', { class: 'stack' },
        h('h3', { class: 'sheet-title' }, title),
        text ? h('p', { class: 'muted' }, text) : null,
        h('div', { class: 'row gap end' },
          h('button', { class: 'btn ghost', onclick: () => done(false) }, t('common.cancel')),
          h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => done(true) }, okLabel))
      ), { onClose: () => resolve(false) });
    });
  }

  /* ---------- Бос күй: жұмсақ иллюстрация мен бір сөйлем ---------- */
  function empty(textKey, art) {
    const svg = art === 'night'
      ? '<svg viewBox="0 0 160 120" width="160" height="120"><circle cx="80" cy="58" r="46" fill="var(--blob)" opacity=".5"/><path d="M78 50c-9-6-21-7.6-32-6v42c11-1.6 23 0 32 6z" fill="var(--soft-blue)"/><path d="M82 50c9-6 21-7.6 32-6v42c-11-1.6-23 0-32 6z" fill="var(--soft-lav)"/><path d="M112 18l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="var(--accent)" opacity=".5"/><circle cx="38" cy="30" r="2.5" fill="var(--accent)" opacity=".4"/><circle cx="130" cy="60" r="2" fill="var(--accent)" opacity=".35"/></svg>'
      : '<svg viewBox="0 0 160 120" width="160" height="120"><ellipse cx="80" cy="104" rx="56" ry="8" fill="var(--soft-blue)"/><rect x="40" y="58" width="80" height="16" rx="5" fill="var(--soft-lav)"/><rect x="48" y="42" width="66" height="16" rx="5" fill="var(--soft-blue)"/><rect x="44" y="74" width="74" height="22" rx="6" fill="var(--soft-green)"/><path d="M98 20c10 4 14 14 8 22-10-2-16-12-8-22z" fill="var(--accent)" opacity=".35"/></svg>';
    return h('div', { class: 'empty' }, h('div', { class: 'empty-art', html: svg }), h('p', null, t(textKey)));
  }
  function spinner() { return h('div', { class: 'loading' }, h('span', { class: 'spin' })); }

  /* ---------- Экспорт: CSV және Excel (.xlsx) ---------- */
  function download(name, blob) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function toCSV(rows) {
    const esc = v => { v = String(v == null ? '' : v); return /[",;\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return '\ufeff' + rows.map(r => r.map(esc).join(',')).join('\r\n');
  }
  function crc32(bytes) {
    let c, crc = -1;
    for (let i = 0; i < bytes.length; i++) {
      c = (crc ^ bytes[i]) & 0xff;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
      crc = (crc >>> 8) ^ c;
    }
    return (crc ^ -1) >>> 0;
  }
  function zip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
    files.forEach(f => {
      const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
      const head = [].concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
      parts.push(new Uint8Array(head), name, data);
      central.push(new Uint8Array([].concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset))), name);
      offset += head.length + name.length + data.length;
    });
    const csize = central.reduce((s, p) => s + p.length, 0);
    const end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(csize), u32(offset), u16(0)));
    return new Blob(parts.concat(central, [end]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  function toXLSX(rows, sheetName) {
    const x = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const col = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${x(v)}</t></is></c>`).join('') + '</row>').join('') +
      '</sheetData></worksheet>';
    return zip([
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${x(sheetName || 'Log').slice(0, 31)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml }
    ]);
  }

  window.NL = Object.assign(window.NL, {
    t, plural, setLang, getLang, h, icon, fmtDateTime, fmtTime, fmtDay, fmtCountdown, localToday,
    statusBadge, toast, toastErr, errText, sheet, confirmSheet, empty, spinner,
    download, toCSV, toXLSX, STATUS_TONE
  });
})();
