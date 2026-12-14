/* ACLC College – Admin dashboard logic. Talks to ../api/admin.php and ../api/public.php. */
(function () {
  'use strict';

  const ADMIN_API = '../api/admin.php';
  const AUTH_API = '../api/auth.php';
  const ROLE_LABEL = { student: 'Student', teacher: 'Instructor', dean: 'Dean', staff: 'Administrator' };
  const PUBLIC_API = '../api/public.php';
  const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };
  const TYPE_LABEL = { enrollment: 'Enrollment', meeting: 'Meeting', consultation: 'Consultation' };
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const $ = (id) => document.getElementById(id);
  const state = { admin: null, branches: [], today: '', rows: [], resAppt: null, resTime: null, detailId: null };

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtDate(key) {
    const p = key.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-PH', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
  }
  function fmtTime(t) {
    const p = t.split(':').map(Number);
    return ((p[0] + 11) % 12 + 1) + ':' + pad(p[1]) + ' ' + (p[0] >= 12 ? 'PM' : 'AM');
  }
  function isTeacher() { return state.admin && state.admin.role === 'teacher'; }
  function isSuper() { return state.admin && state.admin.role === 'staff' && !state.admin.branch_id; }

  function notify(msg, isError) {
    const err = $('appError'), ok = $('appOk');
    err.hidden = true; ok.hidden = true;
    const node = isError ? err : ok;
    node.textContent = msg;
    node.hidden = false;
    clearTimeout(notify.t);
    notify.t = setTimeout(() => { node.hidden = true; }, 5000);
  }

  async function call(action, opts) {
    const o = opts || {};
    const url = new URL(o.base || ADMIN_API, location.href);
    url.searchParams.set('action', action);
    Object.keys(o.params || {}).forEach((k) => { if (o.params[k] !== '' && o.params[k] != null) url.searchParams.set(k, o.params[k]); });
    const init = { method: 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } };
    if (o.body) {
      init.method = 'POST';
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(o.body);
    }
    let res;
    try { res = await fetch(url, init); } catch (e) { throw new Error('Cannot reach the server.'); }
    let data;
    try { data = await res.json(); } catch (e) { throw new Error('Unexpected server response.'); }
    if (!data.ok) {
      if (res.status === 401) goLogin();
      const err = new Error(data.error || 'Request failed.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // Wraps a handler so errors show in the page instead of silently failing.
  function safe(fn) {
    return async function () {
      try { await fn.apply(this, arguments); } catch (e) { notify(e.message, true); }
    };
  }

  /* ---------- session (login and sign-up are on ../index.html) ---------- */
  function goLogin() { window.location.href = '../index.html'; }

  async function showApp(admin, branches, today) {
    state.admin = admin;
    state.branches = branches;
    state.today = today;
    $('appView').hidden = false;
    let who = ROLE_LABEL[admin.role] || admin.role;
    if (admin.role === 'teacher' && admin.teacher_name) who = 'Instructor: ' + admin.teacher_name;
    else if (admin.role === 'dean') who = 'Dean · ' + (admin.branch_name || 'no branch assigned');
    else if (admin.role === 'staff') who = admin.branch_id ? 'Administrator · ' + admin.branch_name : 'Main administrator · All branches';
    $('whoami').textContent = (admin.display_name || admin.username) + ' · ' + who;

    document.querySelectorAll('.super-only').forEach((n) => { n.hidden = !isSuper(); });
    document.querySelectorAll('.staff-only').forEach((n) => { n.hidden = admin.role !== 'staff'; });
    document.querySelectorAll('.report-ok').forEach((n) => { n.hidden = admin.role !== 'staff' && admin.role !== 'dean'; });
    document.querySelectorAll('.teacher-only').forEach((n) => { n.hidden = !isTeacher(); });

    const opts = branches.map((b) => '<option value="' + b.id + '">' + esc(b.name) + '</option>').join('');
    $('filterBranch').innerHTML = '<option value="">All branches</option>' + opts;
    $('holidayBranch').innerHTML = '<option value="">All branches</option>' + opts;
    $('reportBranch').innerHTML = '<option value="">All branches</option>' + opts;
    $('teacherBranch').innerHTML = opts;
    $('staffBranch').innerHTML = '<option value="">All branches (main admin)</option>' + opts;

    // Default view: upcoming appointments
    $('filters').elements.from.value = today;
    openPanel('appointments');
    await Promise.all([loadStats(), loadAppointments()]);
  }

  async function boot() {
    try {
      const me = await call('me');
      await showApp(me.admin, me.branches, me.today);
    } catch (e) {
      if (e.status === 403) window.location.href = '../book.html';   // students have no dashboard
      else goLogin();
    }
  }

  $('logoutBtn').addEventListener('click', async () => {
    try { await call('logout', { base: AUTH_API, body: {} }); } catch (e) { /* ignore */ }
    goLogin();
  });

  /* ---------- tabs ---------- */
  function openPanel(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.panel === name));
    document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== 'panel-' + name; });
    if (name === 'reports') safe(loadReport)();
    if (name === 'teachers') safe(loadTeachers)();
    if (name === 'myhours') safe(loadMyHours)();
    if (name === 'holidays') safe(loadHolidays)();
    if (name === 'settings') safe(loadSettings)();
    if (name === 'staff') safe(loadStaff)();
  }
  $('tabs').addEventListener('click', (e) => {
    const t = e.target.closest('.tab');
    if (t) openPanel(t.dataset.panel);
  });

  /* ---------- stats ---------- */
  async function loadStats() {
    const branch = $('filterBranch').value;
    const res = await call('stats', { params: { branch: branch } });
    const s = res.stats;
    $('stats').innerHTML =
      '<div class="stat"><strong>' + s.today + '</strong><span>Appointments today</span></div>' +
      '<div class="stat"><strong>' + s.pending + '</strong><span>Waiting for approval</span></div>' +
      '<div class="stat"><strong>' + s.upcoming + '</strong><span>Approved &amp; upcoming</span></div>' +
      '<div class="stat"><strong>' + s.month + '</strong><span>Booked this month</span></div>';
  }

  /* ---------- appointments ---------- */
  function filterParams() {
    const f = $('filters').elements;
    return { branch: f.branch ? f.branch.value : '', type: f.type.value, status: f.status.value, from: f.from.value, to: f.to.value, q: f.q.value.trim() };
  }

  async function loadAppointments() {
    const res = await call('list', { params: filterParams() });
    state.rows = res.appointments;
    const body = $('apptTable').querySelector('tbody');
    $('listCount').textContent = res.appointments.length + ' appointment' + (res.appointments.length === 1 ? '' : 's') + ' found' + (res.appointments.length >= 1000 ? ' (showing the first 1000)' : '');

    if (!res.appointments.length) {
      body.innerHTML = '<tr><td colspan="8" class="empty">No appointments match these filters.</td></tr>';
      return;
    }
    body.innerHTML = res.appointments.map((a) => {
      const acts = [];
      if (a.status === 'pending') acts.push(['approved', 'Approve', 'btn-ok']);
      if (a.status === 'approved') { acts.push(['completed', 'Complete', 'btn-ok']); acts.push(['no_show', 'No-show', 'btn-danger']); }
      if (a.status === 'pending' || a.status === 'approved') acts.push(['cancelled', 'Cancel', 'btn-danger']);
      const buttons = acts.map((x) => '<button class="btn btn-sm ' + x[2] + '" data-act="status" data-status="' + x[0] + '" data-id="' + a.id + '" type="button">' + x[1] + '</button>').join('');
      const resched = (a.status === 'pending' || a.status === 'approved')
        ? '<button class="btn btn-sm btn-plain" data-act="resched" data-id="' + a.id + '" type="button">Reschedule</button>' : '';
      return '<tr>' +
        '<td><strong>' + esc(fmtDate(a.date)) + '</strong><div class="muted">' + fmtTime(a.time) + '</div></td>' +
        '<td>' + esc(a.ref) + '</td>' +
        '<td>' + esc(a.branch_name) + '</td>' +
        '<td><span class="badge-type ' + a.type + '">' + TYPE_LABEL[a.type] + '</span>' + (a.teacher_name ? '<div class="muted">' + esc(a.teacher_name) + '</div>' : '') + '</td>' +
        '<td>' + esc(a.full_name) + '</td>' +
        '<td>' + esc(a.phone) + '<div class="muted">' + esc(a.email) + '</div></td>' +
        '<td><span class="pill ' + a.status + '">' + STATUS_LABEL[a.status] + '</span></td>' +
        '<td><div class="row-actions">' +
          '<button class="btn btn-sm btn-plain" data-act="view" data-id="' + a.id + '" type="button">View</button>' + buttons + resched +
        '</div></td></tr>';
    }).join('');
  }

  $('filters').addEventListener('submit', (e) => { e.preventDefault(); safe(async () => { await loadAppointments(); await loadStats(); })(); });
  $('clearFilters').addEventListener('click', () => {
    $('filters').reset();
    $('filters').elements.from.value = state.today;
    safe(async () => { await loadAppointments(); await loadStats(); })();
  });
  $('exportBtn').addEventListener('click', () => {
    const url = new URL(ADMIN_API, location.href);
    url.searchParams.set('action', 'export');
    const p = filterParams();
    Object.keys(p).forEach((k) => { if (p[k]) url.searchParams.set(k, p[k]); });
    window.location.href = url.toString();
  });

  $('apptTable').addEventListener('click', safe(async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const appt = state.rows.find((r) => r.id === id);
    if (!appt) return;

    if (btn.dataset.act === 'view') { openDetail(appt); return; }
    if (btn.dataset.act === 'resched') { openReschedule(appt); return; }
    if (btn.dataset.act === 'status') {
      const status = btn.dataset.status;
      if (status === 'cancelled' && !confirm('Cancel the appointment of ' + appt.full_name + '?')) return;
      await call('set_status', { body: { id: id, status: status } });
      notify('Marked as ' + STATUS_LABEL[status].toLowerCase() + '.', false);
      await Promise.all([loadAppointments(), loadStats()]);
    }
  }));

  /* details modal */
  function openDetail(a) {
    state.detailId = a.id;
    const rows = [
      ['Reference', a.ref], ['Status', STATUS_LABEL[a.status]], ['Branch', a.branch_name],
      ['Type', TYPE_LABEL[a.type]], ['Date', fmtDate(a.date)], ['Time', fmtTime(a.time)],
      ['Name', a.full_name], ['Email', a.email], ['Phone', a.phone]
    ];
    const labels = { studentType: 'Student type', level: 'Level', program: 'Program / strand', lastSchool: 'Last school', office: 'Office', role: 'Role', purpose: 'Purpose', teacher: 'Teacher', department: 'Department', studentInfo: 'Student' };
    Object.keys(a.details || {}).forEach((k) => rows.push([labels[k] || k, a.details[k]]));
    rows.push(['Booked on', a.created_at]);
    $('detailBody').innerHTML = rows.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>').join('');
    $('detailNote').value = a.admin_note || '';
    $('detailModal').hidden = false;
  }
  $('saveNote').addEventListener('click', safe(async () => {
    const a = state.rows.find((r) => r.id === state.detailId);
    if (!a) return;
    await call('set_status', { body: { id: a.id, status: a.status, note: $('detailNote').value } });
    $('detailModal').hidden = true;
    notify('Note saved.', false);
    await loadAppointments();
  }));
  $('closeDetail').addEventListener('click', () => { $('detailModal').hidden = true; });

  /* reschedule modal */
  function openReschedule(a) {
    state.resAppt = a;
    state.resTime = null;
    $('resInfo').textContent = a.full_name + ' · ' + a.branch_name + ' · ' + TYPE_LABEL[a.type] + ' · currently ' + fmtDate(a.date) + ' at ' + fmtTime(a.time);
    $('resDate').min = state.today;
    $('resDate').value = '';
    $('resSlots').innerHTML = '';
    $('resError').hidden = true;
    $('resModal').hidden = false;
  }

  $('resDate').addEventListener('change', safe(async () => {
    const a = state.resAppt;
    state.resTime = null;
    $('resError').hidden = true;
    const grid = $('resSlots');
    if (!$('resDate').value) { grid.innerHTML = ''; return; }
    const url = new URL(PUBLIC_API, location.href);
    url.searchParams.set('action', 'slots');
    url.searchParams.set('branch', a.branch_id);
    url.searchParams.set('type', a.type);
    if (a.teacher_id) url.searchParams.set('teacher', a.teacher_id);
    url.searchParams.set('date', $('resDate').value);
    const data = await (await fetch(url)).json();
    if (!data.ok) { grid.innerHTML = '<p class="form-error">' + esc(data.error) + '</p>'; return; }
    if (data.closed) { grid.innerHTML = '<p class="hint">' + esc(data.closed) + '. Please pick another date.</p>'; return; }
    if (!data.slots.length) { grid.innerHTML = '<p class="hint">No time slots left on this date.</p>'; return; }
    grid.innerHTML = data.slots.map((s) =>
      '<button type="button" class="slot" data-time="' + s.time + '"' + (s.left <= 0 ? ' disabled' : '') + '>' + fmtTime(s.time) + '</button>'
    ).join('');
  }));

  $('resSlots').addEventListener('click', (e) => {
    const b = e.target.closest('.slot');
    if (!b || b.disabled) return;
    state.resTime = b.dataset.time;
    $('resSlots').querySelectorAll('.slot').forEach((n) => n.classList.toggle('selected', n === b));
  });

  $('resSave').addEventListener('click', async () => {
    const err = $('resError');
    err.hidden = true;
    if (!$('resDate').value || !state.resTime) { err.textContent = 'Please choose a new date and time.'; err.hidden = false; return; }
    try {
      await call('reschedule', { body: { id: state.resAppt.id, date: $('resDate').value, time: state.resTime } });
      $('resModal').hidden = true;
      notify('Appointment rescheduled.', false);
      await Promise.all([loadAppointments(), loadStats()]);
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  });
  $('resClose').addEventListener('click', () => { $('resModal').hidden = true; });

  /* ---------- holidays ---------- */
  async function loadHolidays() {
    const res = await call('holidays');
    const body = $('holidayTable').querySelector('tbody');
    if (!res.holidays.length) { body.innerHTML = '<tr><td colspan="4" class="empty">No holidays or closures yet.</td></tr>'; return; }
    body.innerHTML = res.holidays.map((h) =>
      '<tr><td>' + esc(fmtDate(h.holiday_date)) + '</td><td>' + esc(h.name) + '</td><td>' + esc(h.branch_name || 'All branches') + '</td>' +
      '<td><button class="btn btn-sm btn-danger" data-id="' + h.id + '" type="button">Remove</button></td></tr>'
    ).join('');
  }

  $('holidayForm').addEventListener('submit', safe(async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    await call('holiday_add', { body: { date: f.date.value, name: f.name.value, branch_id: f.branch_id.value } });
    e.target.reset();
    notify('Holiday added. It is now faded on the booking calendar.', false);
    await loadHolidays();
  }));

  $('holidayTable').addEventListener('click', safe(async (e) => {
    const b = e.target.closest('button[data-id]');
    if (!b || !confirm('Remove this holiday / closure?')) return;
    await call('holiday_delete', { body: { id: Number(b.dataset.id) } });
    await loadHolidays();
  }));

  /* ---------- schedule settings ---------- */
  async function loadSettings() {
    const res = await call('settings_get');
    $('settingsForms').innerHTML = res.settings.map((s) => {
      const days = DAY_NAMES.map((n, i) =>
        '<label><input type="checkbox" name="day" value="' + i + '"' + (s.work_days.indexOf(i) >= 0 ? ' checked' : '') + '> ' + n + '</label>').join('');
      const slotOpts = [15, 20, 30, 45, 60, 90, 120].map((m) => '<option value="' + m + '"' + (m === s.slot_minutes ? ' selected' : '') + '>' + m + ' minutes</option>').join('');
      return '<form class="setting-block" data-type="' + s.type + '">' +
        '<h3>' + TYPE_LABEL[s.type] + '</h3>' +
        '<div class="days-row">' + days + '</div>' +
        '<div class="setting-grid">' +
          '<label>Opens <input type="time" name="start_time" value="' + s.start_time + '" required></label>' +
          '<label>Closes <input type="time" name="end_time" value="' + s.end_time + '" required></label>' +
          '<label>Lunch starts <input type="time" name="lunch_start" value="' + s.lunch_start + '" required></label>' +
          '<label>Lunch ends <input type="time" name="lunch_end" value="' + s.lunch_end + '" required></label>' +
          '<label>Slot length <select name="slot_minutes">' + slotOpts + '</select></label>' +
          '<label>People per slot <input type="number" name="capacity" min="1" max="50" value="' + s.capacity + '" required></label>' +
        '</div>' +
        '<button class="btn btn-primary" type="submit">Save ' + TYPE_LABEL[s.type].toLowerCase() + ' settings</button>' +
      '</form>';
    }).join('');
  }

  $('settingsForms').addEventListener('submit', safe(async (e) => {
    e.preventDefault();
    const form = e.target;
    const f = form.elements;
    const days = Array.from(form.querySelectorAll('input[name="day"]:checked')).map((c) => Number(c.value));
    await call('settings_save', { body: {
      type: form.dataset.type, work_days: days,
      start_time: f.start_time.value, end_time: f.end_time.value,
      lunch_start: f.lunch_start.value, lunch_end: f.lunch_end.value,
      slot_minutes: Number(f.slot_minutes.value), capacity: Number(f.capacity.value)
    } });
    notify(TYPE_LABEL[form.dataset.type] + ' settings saved.', false);
  }));

  /* ---------- accounts (main admin) ---------- */
  function roleText(a) {
    if (a.role === 'staff') return a.branch_id ? 'Administrator (branch)' : 'Main administrator';
    return ROLE_LABEL[a.role] || a.role;
  }

  async function loadStaff() {
    const q = $('accountSearch').elements.q.value.trim();
    const res = await call('staff_list', { params: { q: q } });

    $('requestsBox').hidden = !res.requests.length;
    $('requestTable').querySelector('tbody').innerHTML = res.requests.map((r) =>
      '<tr><td><strong>' + esc(r.full_name || r.username) + '</strong><div class="muted">' + esc(r.email || r.username) + '</div></td>' +
      '<td>' + esc(ROLE_LABEL[r.requested_role] || r.requested_role) + '</td>' +
      '<td>' + esc(r.request_branch_name || '') + '</td>' +
      '<td>' + esc(r.request_note || '') + '</td>' +
      '<td><div class="row-actions">' +
        '<button class="btn btn-sm btn-ok" data-act="approve" data-id="' + r.id + '" type="button">Approve</button>' +
        '<button class="btn btn-sm btn-danger" data-act="reject" data-id="' + r.id + '" type="button">Reject</button>' +
      '</div></td></tr>').join('');

    const body = $('staffTable').querySelector('tbody');
    if (!res.staff.length) { body.innerHTML = '<tr><td colspan="5" class="empty">No accounts found.</td></tr>'; return; }
    body.innerHTML = res.staff.map((s) =>
      '<tr><td><strong>' + esc(s.full_name || s.username) + '</strong><div class="muted">' + esc(s.email || s.username) + '</div></td>' +
      '<td>' + esc(roleText(s)) + (s.requested_role ? '<div class="muted">asked to be ' + esc(ROLE_LABEL[s.requested_role]) + '</div>' : '') + '</td>' +
      '<td>' + esc(s.branch_name || '') + '</td><td>' + esc(s.created_at) + '</td>' +
      '<td>' + (s.id === state.admin.id ? '<span class="muted">You</span>' :
        '<div class="row-actions"><button class="btn btn-sm btn-plain" data-act="pw" data-id="' + s.id + '" data-name="' + esc(s.full_name || s.username) + '" type="button">Reset password</button>' +
        '<button class="btn btn-sm btn-danger" data-act="del" data-id="' + s.id + '" type="button">Delete</button></div>') + '</td></tr>'
    ).join('');
  }

  $('accountSearch').addEventListener('submit', (e) => { e.preventDefault(); safe(loadStaff)(); });

  $('staffForm').addEventListener('submit', safe(async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    await call('staff_add', { body: { full_name: f.full_name.value, username: f.username.value, password: f.password.value, branch_id: f.branch_id.value } });
    e.target.reset();
    notify('Administrator account created.', false);
    await loadStaff();
  }));

  $('requestTable').addEventListener('click', safe(async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const approve = b.dataset.act === 'approve';
    if (!confirm(approve ? 'Approve this request? The person gets the new role the next time they log in.' : 'Reject this request?')) return;
    await call('request_decide', { body: { id: Number(b.dataset.id), approve: approve } });
    notify(approve ? 'Request approved.' : 'Request rejected.', false);
    await loadStaff();
  }));

  $('staffTable').addEventListener('click', safe(async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const id = Number(b.dataset.id);
    if (b.dataset.act === 'del') {
      if (!confirm('Delete this account? Their past bookings stay in the list.')) return;
      await call('staff_delete', { body: { id: id } });
      notify('Account deleted.', false);
    }
    if (b.dataset.act === 'pw') {
      const pw = prompt('New password for ' + b.dataset.name + ' (at least 8 characters).\nTell them to change it after logging in:');
      if (!pw) return;
      await call('account_set_password', { body: { id: id, password: pw } });
      notify('Password changed for ' + b.dataset.name + '.', false);
    }
    await loadStaff();
  }));

  /* ---------- account ---------- */
  $('passwordForm').addEventListener('submit', safe(async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    await call('change_password', { base: AUTH_API, body: { current: f.current.value, new: f.new.value } });
    e.target.reset();
    notify('Password updated.', false);
  }));

  /* ---------- check-in ---------- */
  $('checkinForm').addEventListener('submit', safe(async (e) => {
    e.preventDefault();
    const input = e.target.elements.ref;
    const res = await call('checkin', { body: { ref: input.value } });
    const a = res.appointment;
    input.value = '';
    input.focus();
    notify('Checked in: ' + a.full_name + ' (' + a.ref + '), ' + TYPE_LABEL[a.type] + ' at ' + fmtTime(a.time) + '.', false);
    await Promise.all([loadAppointments(), loadStats()]);
  }));

  /* ---------- consultation hours editor ---------- */
  function rangeHtml(h) {
    return '<span class="hrange"><input type="time" value="' + esc(h.start) + '"> <span>to</span> <input type="time" value="' + esc(h.end) + '">' +
      '<button type="button" class="btn btn-sm btn-danger rm-range" aria-label="Remove">&times;</button></span>';
  }

  function hoursEditorHtml(hours) {
    return DAY_NAMES.map((name, i) => {
      const rs = hours.filter((h) => h.dow === i);
      return '<div class="hday" data-dow="' + i + '"><strong>' + name + '</strong>' +
        '<div class="hranges">' + (rs.length ? rs.map(rangeHtml).join('') : '<span class="muted none">Not available</span>') + '</div>' +
        '<button type="button" class="btn btn-sm btn-plain add-range">+ Add time</button></div>';
    }).join('');
  }

  function collectHours(container) {
    const list = [];
    container.querySelectorAll('.hday').forEach((day) => {
      day.querySelectorAll('.hrange').forEach((r) => {
        const t = r.querySelectorAll('input[type=time]');
        if (t[0].value && t[1].value) list.push({ dow: Number(day.dataset.dow), start: t[0].value, end: t[1].value });
      });
    });
    return list;
  }

  function wireHoursEditor(container) {
    container.addEventListener('click', (e) => {
      const add = e.target.closest('.add-range');
      const rm = e.target.closest('.rm-range');
      if (add) {
        const box = add.closest('.hday').querySelector('.hranges');
        const none = box.querySelector('.none');
        if (none) none.remove();
        box.insertAdjacentHTML('beforeend', rangeHtml({ start: '09:00', end: '11:00' }));
      }
      if (rm) {
        const box = rm.closest('.hranges');
        rm.closest('.hrange').remove();
        if (!box.querySelector('.hrange')) box.innerHTML = '<span class="muted none">Not available</span>';
      }
    });
  }
  wireHoursEditor($('myHoursEditor'));
  wireHoursEditor($('hoursEditor'));

  function hoursSummary(hours) {
    if (!hours.length) return '<span class="muted">Not set yet</span>';
    return DAY_NAMES.map((n, i) => {
      const rs = hours.filter((h) => h.dow === i).map((h) => fmtTime(h.start) + '–' + fmtTime(h.end));
      return rs.length ? '<div><strong>' + n + '</strong> ' + rs.join(', ') + '</div>' : '';
    }).join('');
  }

  /* teacher: own hours */
  async function loadMyHours() {
    const res = await call('hours_get');
    $('myHoursEditor').innerHTML = hoursEditorHtml(res.hours);
  }
  $('myHoursSave').addEventListener('click', safe(async () => {
    await call('hours_save', { body: { hours: collectHours($('myHoursEditor')) } });
    notify('Your consultation hours were saved.', false);
    await loadMyHours();
  }));

  /* ---------- teachers (main admin) ---------- */
  let teacherRows = [];
  let hoursTeacherId = null;

  async function loadTeachers() {
    const res = await call('teachers_list');
    teacherRows = res.teachers;
    const body = $('teacherTable').querySelector('tbody');
    if (!teacherRows.length) { body.innerHTML = '<tr><td colspan="5" class="empty">No teachers yet. Add one above.</td></tr>'; return; }
    body.innerHTML = teacherRows.map((t) =>
      '<tr><td><strong>' + esc(t.name) + '</strong><div class="muted">' + esc(t.department || '') + '</div></td>' +
      '<td>' + esc(t.branch_name) + '</td>' +
      '<td>' + (t.username ? esc(t.username) : '<span class="muted">No login</span>') + '</td>' +
      '<td class="hours-cell">' + hoursSummary(t.hours) + '</td>' +
      '<td><div class="row-actions">' +
        '<button class="btn btn-sm btn-plain" data-act="hours" data-id="' + t.id + '" type="button">Edit hours</button>' +
        '<button class="btn btn-sm btn-danger" data-act="remove" data-id="' + t.id + '" type="button">Remove</button>' +
      '</div></td></tr>'
    ).join('');
  }

  $('teacherForm').addEventListener('submit', safe(async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    await call('teacher_add', { body: { name: f.name.value, department: f.department.value, branch_id: f.branch_id.value, username: f.username.value, password: f.password.value } });
    e.target.reset();
    notify('Teacher added. Set their consultation hours so students can book them.', false);
    await loadTeachers();
  }));

  $('teacherTable').addEventListener('click', safe(async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const t = teacherRows.find((x) => x.id === Number(b.dataset.id));
    if (!t) return;
    if (b.dataset.act === 'hours') {
      hoursTeacherId = t.id;
      $('hoursTitle').textContent = 'Consultation hours – ' + t.name;
      $('hoursEditor').innerHTML = hoursEditorHtml(t.hours);
      $('hoursError').hidden = true;
      $('hoursModal').hidden = false;
    }
    if (b.dataset.act === 'remove') {
      if (!confirm('Remove ' + t.name + '? Their login is deleted and their upcoming consultations are cancelled.')) return;
      await call('teacher_remove', { body: { id: t.id } });
      notify('Teacher removed.', false);
      await loadTeachers();
    }
  }));

  $('hoursSave').addEventListener('click', async () => {
    const err = $('hoursError');
    err.hidden = true;
    try {
      await call('hours_save', { body: { teacher_id: hoursTeacherId, hours: collectHours($('hoursEditor')) } });
      $('hoursModal').hidden = true;
      notify('Consultation hours saved.', false);
      await loadTeachers();
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  });
  $('hoursClose').addEventListener('click', () => { $('hoursModal').hidden = true; });

  /* ---------- reports ---------- */
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function setReportRange(days) {
    const f = $('reportForm').elements;
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - (days - 1));
    f.from.value = ymd(from);
    f.to.value = ymd(to);
  }

  function bars(items, cls) {
    if (!items.length) return '<p class="muted">No data for this period.</p>';
    const max = Math.max.apply(null, items.map((i) => i.count)) || 1;
    return '<div class="bars">' + items.map((i) =>
      '<div class="bar-row"><span class="bar-label">' + esc(i.label) + '</span>' +
      '<span class="bar-track"><span class="bar-fill ' + (cls || '') + '" style="width:' + Math.max(2, Math.round(i.count * 100 / max)) + '%"></span></span>' +
      '<span class="bar-count">' + i.count + '</span></div>').join('') + '</div>';
  }

  function columns(series, mode) {
    const max = Math.max.apply(null, series.map((i) => i.count)) || 1;
    const cols = series.map((i) =>
      '<span class="col" title="' + esc(i.label) + ': ' + i.count + '"><span class="col-fill" style="height:' + Math.round(i.count * 100 / max) + '%"></span></span>').join('');
    const first = series[0] ? series[0].label : '', last = series.length ? series[series.length - 1].label : '';
    return '<div class="columns' + (mode === 'month' ? ' wide' : '') + '">' + cols + '</div>' +
      '<div class="col-axis"><span>' + esc(first) + '</span><span>Busiest: ' + max + ' per ' + mode + '</span><span>' + esc(last) + '</span></div>';
  }

  async function loadReport() {
    const f = $('reportForm').elements;
    if (!f.from.value) setReportRange(30);
    const res = await call('report', { params: { branch: f.branch ? f.branch.value : '', from: f.from.value, to: f.to.value } });
    const r = res.report;
    const pct = (v) => (v == null ? '–' : v + '%');
    const statusRows = ['pending', 'approved', 'completed', 'no_show', 'cancelled'].map((k) => ({ label: STATUS_LABEL[k], count: r.status[k] }));
    const typeRows = ['enrollment', 'meeting', 'consultation'].map((k) => ({ label: TYPE_LABEL[k], count: r.type[k] }));

    $('reportBody').innerHTML =
      '<div class="stats report-stats">' +
        '<div class="stat"><strong>' + r.total + '</strong><span>Appointments (' + esc(r.from) + ' to ' + esc(r.to) + ')</span></div>' +
        '<div class="stat"><strong>' + r.status.completed + '</strong><span>Completed</span></div>' +
        '<div class="stat"><strong>' + pct(r.no_show_rate) + '</strong><span>No-show rate (of completed + no-show)</span></div>' +
        '<div class="stat"><strong>' + pct(r.cancel_rate) + '</strong><span>Cancelled</span></div>' +
      '</div>' +
      (r.total ? '' : '<p class="hint">There are no appointments in this period.</p>') +
      '<div class="report-grid">' +
        '<div class="report-block wide"><h3>Bookings over time <small>(cancelled excluded)</small></h3>' + columns(r.series, r.series_mode) + '</div>' +
        '<div class="report-block"><h3>By status</h3>' + bars(statusRows) + '</div>' +
        '<div class="report-block"><h3>By type</h3>' + bars(typeRows) + '</div>' +
        '<div class="report-block"><h3>By branch</h3>' + bars(r.branches) + '</div>' +
        '<div class="report-block"><h3>Busiest hours</h3>' + bars(r.hours) + '</div>' +
        '<div class="report-block"><h3>Top programs (enrollment)</h3>' + bars(r.programs) + '</div>' +
        '<div class="report-block"><h3>Offices met</h3>' + bars(r.offices) + '</div>' +
        '<div class="report-block"><h3>Teacher consultations</h3>' + bars(r.teachers) + '</div>' +
      '</div>';
  }

  $('reportForm').addEventListener('submit', (e) => { e.preventDefault(); safe(loadReport)(); });
  $('reportForm').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-range]');
    if (!b) return;
    setReportRange(Number(b.dataset.range));
    safe(loadReport)();
  });

  /* ---------- misc ---------- */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { $('detailModal').hidden = true; $('resModal').hidden = true; $('hoursModal').hidden = true; }
  });
  $('filterBranch').addEventListener('change', safe(loadStats));

  boot();
})();
