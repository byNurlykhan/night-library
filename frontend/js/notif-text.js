/* Хабарлама кілтін мәтінге айналдыру. Сайт та, sw.js (push-хабарлама) та осы файлды қолданады.
 * t(кілт, мәндер) мен fmtDay(күн) сырттан беріледі; мәтіннің өзі dict.js сөздігінде. */
window.NL_NOTIF_TEXT = function (t, fmtDay, n) {
  const p = Object.assign({ id: n.orderId }, n.params || {});
  const time = s => String(s || '').replace(':', t('time.sep'));
  if (p.date) p.date = fmtDay(p.date);
  if (p.time) p.time = time(p.time);
  if (p.end) p.end = time(p.end);
  const keys = { n_deferred: 'deferred', n_auto_cancel: 'autoCancel', n_auto_return: 'autoReturn', n_new_request: 'newRequest',
    n_reader_selected: 'readerSelected', n_reader_confirmed: 'readerConfirmed', n_return_needed: 'returnNeeded',
    n_not_returned: 'notReturned', n_return_soon: 'returnSoon', n_reader_overdue: 'readerOverdue' };
  if (n.key === 'n_status') return t('notif.status.' + p.to, p);
  return keys[n.key] ? t('notif.' + keys[n.key], p) : n.key;
};
