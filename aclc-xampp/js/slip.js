/* ACLC College – printable appointment slip with a barcode of the reference number. */
(function () {
  'use strict';

  const API = 'api/public.php';
  const TYPE_LABEL = { enrollment: 'Enrollment', meeting: 'Meeting', consultation: 'Teacher consultation' };
  const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };

  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function formatDate(key) {
    const p = key.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
  function formatTime(t) {
    const p = t.split(':').map(Number);
    return ((p[0] + 11) % 12 + 1) + ':' + pad(p[1]) + ' ' + (p[0] >= 12 ? 'PM' : 'AM');
  }

  async function api(action, body) {
    const url = new URL(API, location.href);
    url.searchParams.set('action', action);
    const init = { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } };
    if (body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(url, init); } catch (e) { throw new Error('Cannot reach the server.'); }
    let data;
    try { data = await res.json(); } catch (e) { throw new Error('The server sent an unexpected response.'); }
    if (!data.ok) {
      if (res.status === 401) { window.location.href = 'index.html'; }
      throw new Error(data.error || 'Request failed.');
    }
    return data;
  }

  /* ---------- Code 39 barcode (letters A-Z, digits and "-" are all supported) ---------- */
  // 1 = wide, 0 = narrow. Nine elements per character: bar, space, bar, space, ...
  const CODE39 = {
    '0': '000110100', '1': '100100001', '2': '001100001', '3': '101100000', '4': '000110001',
    '5': '100110000', '6': '001110000', '7': '000100101', '8': '100100100', '9': '001100100',
    'A': '100001001', 'B': '001001001', 'C': '101001000', 'D': '000011001', 'E': '100011000',
    'F': '001011000', 'G': '000001101', 'H': '100001100', 'I': '001001100', 'J': '000011100',
    'K': '100000011', 'L': '001000011', 'M': '101000010', 'N': '000010011', 'O': '100010010',
    'P': '001010010', 'Q': '000000111', 'R': '100000110', 'S': '001000110', 'T': '000010110',
    'U': '110000001', 'V': '011000001', 'W': '111000000', 'X': '010010001', 'Y': '110010000',
    'Z': '011010000', '-': '010000101', '.': '110000100', ' ': '011000100', '*': '010010100'
  };

  function barcodeSvg(text) {
    const chars = ('*' + text.toUpperCase() + '*').split('');
    const narrow = 2, wide = 5, gap = narrow, height = 60, quiet = 10;
    let x = quiet;
    let bars = '';
    chars.forEach((ch, ci) => {
      const pattern = CODE39[ch];
      if (!pattern) return;
      for (let i = 0; i < 9; i++) {
        const w = pattern[i] === '1' ? wide : narrow;
        if (i % 2 === 0) bars += '<rect x="' + x + '" y="0" width="' + w + '" height="' + height + '"/>';
        x += w;
      }
      if (ci < chars.length - 1) x += gap;   // narrow space between characters
    });
    const width = x + quiet;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '" fill="#000" role="img">' + bars + '</svg>';
  }

  /* ---------- page ---------- */
  function readHash() {
    const params = new URLSearchParams(location.hash.replace(/^#/, ''));
    return { ref: params.get('ref') || '' };
  }

  function showError(msg) {
    const n = $('slipError');
    n.textContent = msg;
    n.hidden = false;
  }

  async function init() {
    const q = readHash();
    if (!q.ref) {
      showError('No appointment selected. Open this page from your booking confirmation, or use "My appointments" on the booking page.');
      return;
    }
    try {
      const [look, cfg] = await Promise.all([api('lookup', { ref: q.ref }), api('config')]);
      render(look.appointment, cfg.requirements || {});
    } catch (e) {
      showError(e.message);
    }
  }

  function render(a, requirements) {
    $('slipRef').textContent = a.ref;
    $('slipBarcode').innerHTML = barcodeSvg(a.ref);

    const rows = [
      ['Status', STATUS_LABEL[a.status] || a.status],
      ['Branch', a.branch_name],
      ['Address', a.branch_address],
      ['Type', TYPE_LABEL[a.type] || a.type],
      ['Date', formatDate(a.date)],
      ['Time', formatTime(a.time)],
      ['Name', a.full_name],
      ['Mobile', a.phone]
    ];
    const d = a.details || {};
    if (a.type === 'enrollment') rows.push(['Program', d.program], ['Student type', d.studentType]);
    if (a.type === 'meeting') rows.push(['Meeting with', d.office]);
    if (a.type === 'consultation') rows.push(['Teacher', a.teacher_name + (d.department ? ' – ' + d.department : '')]);
    $('slipDetails').innerHTML = rows.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>').join('');

    const reqs = a.type === 'enrollment' ? (requirements[d.studentType] || []) : [];
    if (reqs.length) {
      $('slipReq').innerHTML = '<strong>Please bring:</strong><ul>' + reqs.map((r) => '<li>&#9744; ' + esc(r) + '</li>').join('') +
        '</ul><small>This is a general list. Please confirm the requirements with the school.</small>';
      $('slipReq').hidden = false;
    }
    $('slipPrinted').textContent = 'Printed on ' + new Date().toLocaleString('en-PH');
    $('slip').hidden = false;
    $('printBtn').hidden = false;
  }

  $('printBtn').addEventListener('click', () => window.print());
  init();
})();
