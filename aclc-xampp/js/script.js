/* ACLC College – Online Appointment System (public booking page)
 * Talks to api/public.php. Markup is in index.html, styling in css/styles.css.
 */
(function () {
  'use strict';

  const API = 'api/public.php';

  const PROGRAMS = {
    shs: [
      'STEM – Science, Technology, Engineering & Mathematics',
      'ABM – Accountancy, Business & Management',
      'HUMSS – Humanities & Social Sciences',
      'GAS – General Academic Strand',
      'TVL – Technical-Vocational-Livelihood'
    ],
    college: [
      'BS Information Technology',
      'BS Computer Science',
      'BS Business Administration',
      'BS Accountancy',
      'BS Hospitality Management',
      'BS Tourism Management',
      'BS Office Administration',
      'Bachelor of Secondary Education',
      'Associate in Computer Technology'
    ]
  };

  const TYPE_LABEL = { enrollment: 'Enrollment', meeting: 'Meeting', consultation: 'Teacher consultation' };
  const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  /* ------------------------------------------------------------------
   * STATE & DOM
   * ------------------------------------------------------------------ */
  const state = {
    branches: [],
    types: {},
    today: '',
    maxDate: '',
    branch: null,        // branch id
    user: null,
    teachers: [],
    teacher: null,       // teacher id (consultations only)
    requirements: {},
    type: 'enrollment',
    viewYear: 0,
    viewMonth: 0,
    days: null,          // calendar data for the visible month (null while loading)
    calCache: {},
    date: null,
    time: null
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    loadError: $('loadError'),
    branchGrid: $('branchGrid'),
    typeCard: $('typeCard'),
    dateCard: $('dateCard'),
    detailsCard: $('detailsCard'),
    tabs: document.querySelectorAll('.type-tab'),
    monthLabel: $('monthLabel'),
    calDays: $('calDays'),
    prev: $('prevMonth'),
    next: $('nextMonth'),
    holidayList: $('holidayList'),
    slotsTitle: $('slotsTitle'),
    slotGrid: $('slotGrid'),
    slotHint: $('slotHint'),
    summary: $('summary'),
    form: $('appointmentForm'),
    formError: $('formError'),
    submitBtn: $('submitBtn'),
    typeFields: document.querySelectorAll('.type-fields'),
    teacherPick: $('teacherPick'),
    teacherSelect: $('teacherSelect'),
    teacherHint: $('teacherHint'),
    confirmReq: $('confirmReq'),
    printSlip: $('printSlip'),
    level: $('levelSelect'),
    program: $('programSelect'),
    confirmModal: $('confirmModal'),
    confirmRef: $('confirmRef'),
    confirmDetails: $('confirmDetails'),
    mineModal: $('mineModal'),
    mineList: $('mineList'),
    mineError: $('mineError'),
    whoBar: $('whoBar'),
    dashLink: $('dashLink')
  };

  /* ------------------------------------------------------------------
   * HELPERS
   * ------------------------------------------------------------------ */
  function pad(n) { return String(n).padStart(2, '0'); }
  function dateKey(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
  function parseKey(key) { const p = key.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function monthKey() { return state.viewYear + '-' + pad(state.viewMonth + 1); }
  function formatDate(key) {
    return parseKey(key).toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
  function formatTime(t) {
    const p = t.split(':').map(Number);
    return ((p[0] + 11) % 12 + 1) + ':' + pad(p[1]) + ' ' + (p[0] >= 12 ? 'PM' : 'AM');
  }
  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function branchById(id) { return state.branches.find((b) => b.id === id); }

  function hoursLabel(cfg) {
    const d = cfg.work_days.slice().sort((a, b) => a - b);
    let days;
    const contiguous = d.every((v, i) => i === 0 || v === d[i - 1] + 1);
    if (d.length > 2 && contiguous) days = DAY_NAMES[d[0]] + ' – ' + DAY_NAMES[d[d.length - 1]];
    else days = d.map((v) => DAY_NAMES[v]).join(', ');
    return days + ' · ' + formatTime(cfg.start) + ' – ' + formatTime(cfg.end);
  }

  async function api(action, options) {
    const opts = options || {};
    const url = new URL(opts.base || API, location.href);
    url.searchParams.set('action', action);
    Object.keys(opts.params || {}).forEach((k) => url.searchParams.set(k, opts.params[k]));
    const init = { method: 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } };
    if (opts.body) {
      init.method = 'POST';
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    let res;
    try { res = await fetch(url, init); }
    catch (e) { throw new Error('Cannot reach the server. Please check your internet connection.'); }
    let data;
    try { data = await res.json(); }
    catch (e) { throw new Error('The server sent an unexpected response. Please try again later.'); }
    if (!data.ok) {
      if (res.status === 401) { window.location.href = 'index.html'; }   // logged out: back to the login page
      const err = new Error(data.error || 'Request failed.'); err.status = res.status; throw err;
    }
    return data;
  }

  const AUTH = 'api/auth.php';
  const ROLE_LABEL = { student: 'Student', teacher: 'Instructor', dean: 'Dean', staff: 'Administrator' };

  // Name, email and phone come from the account.
  function prefillUser() {
    const u = state.user;
    if (!u) return;
    const f = el.form.elements;
    f.fullName.value = u.name || '';
    f.email.value = u.email || '';
    f.email.readOnly = !!u.email;
    f.phone.value = u.phone || '';
    const who = u.role === 'teacher' ? 'Instructor' : (u.role === 'dean' ? 'Dean' : (u.role === 'student' ? 'Student' : ''));
    if (who) { f.role.value = who; f.cRole.value = who; }
  }

  function setupUser() {
    const u = state.user;
    el.whoBar.innerHTML = esc(u.name) + '<small>' + esc(ROLE_LABEL[u.role] || u.role) + '</small>';
    el.dashLink.hidden = ['staff', 'teacher', 'dean'].indexOf(u.role) < 0;
    // Enrollment is for students. Instructors and deans book meetings and consultations.
    if (u.role === 'teacher' || u.role === 'dean') {
      document.querySelector('.type-tab[data-type="enrollment"]').hidden = true;
      state.type = 'meeting';
    }
    prefillUser();
  }

  /* ------------------------------------------------------------------
   * STARTUP
   * ------------------------------------------------------------------ */
  async function init() {
    try {
      const me = await api('me', { base: AUTH });
      state.user = me.user;
      const cfg = await api('config');
      state.branches = cfg.branches;
      state.types = cfg.types;
      state.teachers = cfg.teachers || [];
      state.requirements = cfg.requirements || {};
      state.today = cfg.today;
      state.maxDate = cfg.max_date;
      const t = parseKey(cfg.today);
      state.viewYear = t.getFullYear();
      state.viewMonth = t.getMonth();

      Object.keys(cfg.types).forEach((type) => {
        const node = document.querySelector('[data-hours="' + type + '"]');
        if (node) node.textContent = hoursLabel(cfg.types[type]);
      });

      setupUser();
      renderBranches();
      applyTypeFields();
      renderCalendar();
      if (state.branches.length === 1) selectBranch(state.branches[0].id);
    } catch (e) {
      el.loadError.textContent = e.message;
      el.loadError.hidden = false;
      el.branchGrid.innerHTML = '';
    }
  }

  /* ------------------------------------------------------------------
   * BRANCH
   * ------------------------------------------------------------------ */
  function renderBranches() {
    el.branchGrid.innerHTML = '';
    state.branches.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'branch-card' + (state.branch === b.id ? ' active' : '');
      btn.innerHTML = '<strong>' + esc(b.name) + '</strong><span>' + esc(b.address) + '</span>';
      btn.addEventListener('click', () => selectBranch(b.id));
      el.branchGrid.appendChild(btn);
    });
  }

  function selectBranch(id) {
    state.branch = id;
    state.teacher = null;
    state.date = null;
    state.time = null;
    renderTeacherPick();
    [el.typeCard, el.dateCard, el.detailsCard].forEach((c) => c.classList.remove('locked'));
    renderBranches();
    loadCalendar();
    renderSlots();
    renderSummary();
  }

  /* ------------------------------------------------------------------
   * TYPE
   * ------------------------------------------------------------------ */
  function applyTypeFields() {
    el.tabs.forEach((tab) => {
      const active = tab.dataset.type === state.type;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    el.typeFields.forEach((fs) => {
      const match = fs.dataset.for === state.type;
      fs.hidden = !match;
      fs.disabled = !match;
    });
  }

  // Teacher drop-down (consultations only), limited to the chosen branch
  function renderTeacherPick() {
    const show = state.type === 'consultation';
    el.teacherPick.hidden = !show;
    if (!show) return;
    const list = state.teachers.filter((t) => t.branch_id === state.branch);
    if (!state.branch) {
      el.teacherSelect.innerHTML = '<option value="">Choose a branch first</option>';
      el.teacherHint.textContent = '';
      return;
    }
    if (!list.length) {
      el.teacherSelect.innerHTML = '<option value="">No teachers listed for this branch yet</option>';
      el.teacherHint.textContent = 'Please choose another branch or another appointment type.';
      return;
    }
    el.teacherSelect.innerHTML = '<option value="">Select a teacher…</option>' + list.map((t) =>
      '<option value="' + t.id + '"' + (t.has_hours ? '' : ' disabled') + (state.teacher === t.id ? ' selected' : '') + '>' +
      esc(t.name + (t.department ? ' – ' + t.department : '') + (t.has_hours ? '' : ' (no consultation hours yet)')) + '</option>').join('');
    el.teacherHint.textContent = 'Each teacher has their own consultation days and hours.';
  }

  function setType(type) {
    state.type = type;
    state.date = null;
    state.time = null;
    renderTeacherPick();
    applyTypeFields();
    clearErrors();
    loadCalendar();
    renderSlots();
    renderSummary();
  }

  /* ------------------------------------------------------------------
   * CALENDAR
   * ------------------------------------------------------------------ */
  let calToken = 0;

  async function loadCalendar() {
    if (!state.branch || (state.type === 'consultation' && !state.teacher)) { state.days = null; renderCalendar(); return; }
    const key = state.branch + '|' + state.type + '|' + (state.teacher || 0) + '|' + monthKey();
    if (state.calCache[key]) { state.days = state.calCache[key]; renderCalendar(); return; }

    state.days = null;
    renderCalendar();
    const token = ++calToken;
    try {
      const data = await api('calendar', { params: { branch: state.branch, type: state.type, teacher: state.teacher || '', month: monthKey() } });
      if (token !== calToken) return;   // a newer request replaced this one
      state.calCache[key] = data.days;
      state.days = data.days;
    } catch (e) {
      if (token !== calToken) return;
      el.loadError.textContent = e.message;
      el.loadError.hidden = false;
    }
    renderCalendar();
  }

  function renderCalendar() {
    const first = new Date(state.viewYear, state.viewMonth, 1);
    const daysInMonth = new Date(state.viewYear, state.viewMonth + 1, 0).getDate();
    el.monthLabel.textContent = first.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' });
    el.calDays.innerHTML = '';

    for (let i = 0; i < first.getDay(); i++) {
      const blank = document.createElement('span');
      blank.className = 'day empty';
      el.calDays.appendChild(blank);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const key = dateKey(state.viewYear, state.viewMonth, d);
      const info = state.days ? state.days[key] : null;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day';
      btn.textContent = d;

      if (key === state.today) btn.classList.add('today');
      if (info && info.holiday) btn.classList.add('holiday');

      let reason = null;
      if (!info) reason = !state.branch ? 'Choose a branch first' : (state.type === 'consultation' && !state.teacher ? 'Choose a teacher first' : 'Loading…');
      else if (info.closed) reason = info.closed;
      else if (info.full) reason = 'Fully booked';

      if (reason) {
        btn.classList.add('faded');
        btn.disabled = true;
        btn.title = reason;
        btn.setAttribute('aria-label', formatDate(key) + ' – unavailable. ' + reason);
      } else {
        btn.title = 'Available';
        if (state.date === key) btn.classList.add('selected');
        btn.addEventListener('click', () => selectDate(key));
      }
      el.calDays.appendChild(btn);
    }

    const prevEnd = dateKey(state.viewYear, state.viewMonth, 0 + 1);
    el.prev.disabled = !state.today || prevEnd <= state.today.slice(0, 8) + '01';
    const nextStart = new Date(state.viewYear, state.viewMonth + 1, 1);
    el.next.disabled = !state.maxDate || dateKey(nextStart.getFullYear(), nextStart.getMonth(), 1) > state.maxDate;

    renderHolidayList();
  }

  function renderHolidayList() {
    if (!state.days) { el.holidayList.innerHTML = ''; return; }
    const items = Object.keys(state.days).filter((k) => state.days[k].holiday).sort();
    if (!items.length) { el.holidayList.innerHTML = ''; return; }
    el.holidayList.innerHTML = '<strong>Holidays / closures this month</strong><ul>' +
      items.map((k) => '<li>' + parseKey(k).getDate() + ' – ' + esc(state.days[k].holiday) + '</li>').join('') + '</ul>';
  }

  function selectDate(key) {
    state.date = key;
    state.time = null;
    renderCalendar();
    loadSlots();
    renderSummary();
  }

  /* ------------------------------------------------------------------
   * TIME SLOTS
   * ------------------------------------------------------------------ */
  let slotToken = 0;
  let slotData = null;

  async function loadSlots() {
    slotData = null;
    renderSlots();
    const token = ++slotToken;
    try {
      const data = await api('slots', { params: { branch: state.branch, type: state.type, teacher: state.teacher || '', date: state.date } });
      if (token !== slotToken) return;
      slotData = data;
    } catch (e) {
      if (token !== slotToken) return;
      slotData = { error: e.message };
    }
    renderSlots();
  }

  function renderSlots() {
    el.slotGrid.innerHTML = '';

    if (!state.date) {
      el.slotsTitle.textContent = 'Select a date first';
      el.slotHint.hidden = false;
      return;
    }
    el.slotHint.hidden = true;
    el.slotsTitle.textContent = 'Available times · ' + parseKey(state.date).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });

    if (!slotData) { el.slotGrid.innerHTML = '<p class="hint">Loading times…</p>'; return; }
    if (slotData.error) { el.slotGrid.innerHTML = '<p class="form-error">' + esc(slotData.error) + '</p>'; return; }
    if (slotData.closed) { el.slotGrid.innerHTML = '<p class="hint">' + esc(slotData.closed) + '. Please choose another date.</p>'; return; }
    if (!slotData.slots.length) { el.slotGrid.innerHTML = '<p class="hint">No more time slots left on this date. Please choose another day.</p>'; return; }

    slotData.slots.forEach((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot';
      btn.innerHTML = formatTime(s.time) + (s.capacity > 1 ? '<small>' + s.left + ' left</small>' : '');
      if (s.left <= 0) {
        btn.disabled = true;
        btn.title = 'Fully booked';
      } else {
        if (state.time === s.time) btn.classList.add('selected');
        btn.addEventListener('click', () => { state.time = s.time; renderSlots(); renderSummary(); });
      }
      el.slotGrid.appendChild(btn);
    });
  }

  function renderSummary() {
    const b = branchById(state.branch);
    const tch = state.type === 'consultation' && state.teacher ? state.teachers.find((t) => t.id === state.teacher) : null;
    const where = b ? b.name + ' · ' + (tch ? tch.name + ' · ' : '') : '';
    if (state.date && state.time) {
      el.summary.textContent = where + TYPE_LABEL[state.type] + ' · ' + formatDate(state.date) + ' · ' + formatTime(state.time);
    } else if (state.date) {
      el.summary.textContent = 'Date chosen: ' + formatDate(state.date) + '. Now pick a time.';
    } else {
      el.summary.textContent = b ? where + 'No date and time selected yet.' : 'Choose a branch to begin.';
    }
  }

  /* ------------------------------------------------------------------
   * FORM
   * ------------------------------------------------------------------ */
  function populatePrograms() {
    const list = PROGRAMS[el.level.value] || [];
    el.program.innerHTML = list.length
      ? '<option value="">Select…</option>' + list.map((p) => '<option>' + esc(p) + '</option>').join('')
      : '<option value="">Select a level first</option>';
  }

  function clearErrors() {
    el.formError.hidden = true;
    el.form.querySelectorAll('.invalid').forEach((n) => n.classList.remove('invalid'));
  }

  function showError(message, field) {
    el.formError.textContent = message;
    el.formError.hidden = false;
    if (field) { field.classList.add('invalid'); field.focus(); }
  }

  function validate() {
    clearErrors();
    if (!state.branch) { showError('Please choose a branch.'); return false; }
    if (state.type === 'consultation' && !state.teacher) { showError('Please choose a teacher.', el.teacherSelect); return false; }
    if (!state.date || !state.time) { showError('Please choose a date and a time for your appointment.'); return false; }

    const fields = el.form.querySelectorAll('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)');
    for (const f of fields) {
      if (f.required && !f.value.trim()) {
        showError('Please fill in: ' + f.closest('label').firstChild.textContent.trim() + '.', f);
        return false;
      }
    }
    const email = el.form.elements.email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) { showError('Please enter a valid email address.', email); return false; }
    const phone = el.form.elements.phone;
    if (!/^(09\d{9}|\+639\d{9})$/.test(phone.value.replace(/[\s-]/g, ''))) {
      showError('Please enter a valid Philippine mobile number (e.g., 09123456789).', phone);
      return false;
    }
    return true;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!validate()) return;

    const f = el.form.elements;
    let details;
    if (state.type === 'enrollment') details = { studentType: f.studentType.value, level: f.level.value, program: f.program.value, lastSchool: f.lastSchool.value };
    else if (state.type === 'consultation') details = { role: f.cRole.value, purpose: f.cPurpose.value, studentInfo: f.studentInfo.value };
    else details = { office: f.office.value, role: f.role.value, purpose: f.purpose.value };

    const payload = {
      branch: state.branch,
      teacher: state.type === 'consultation' ? state.teacher : null,
      type: state.type,
      date: state.date,
      time: state.time,
      fullName: f.fullName.value,
      email: f.email.value,
      phone: f.phone.value,
      website: f.website.value,
      details: details
    };

    el.submitBtn.disabled = true;
    el.submitBtn.textContent = 'Booking…';
    try {
      const res = await api('book', { body: payload });
      showConfirmation(res.ref, res.branch_name, res.branch_address, payload, res.teacher_name);
      state.calCache = {};
      el.form.reset();
      populatePrograms();
      prefillUser();
      state.date = null;
      state.time = null;
      loadCalendar();
      renderSlots();
      renderSummary();
    } catch (err) {
      showError(err.message);
      if (err.status === 409) {     // slot was taken by someone else
        state.time = null;
        state.calCache = {};
        loadSlots();
        loadCalendar();
        renderSummary();
      }
    } finally {
      el.submitBtn.disabled = false;
      el.submitBtn.textContent = 'Confirm appointment';
    }
  }

  /* ------------------------------------------------------------------
   * MODALS
   * ------------------------------------------------------------------ */
  function showConfirmation(ref, branchName, branchAddress, p, teacherName) {
    el.confirmRef.textContent = ref;
    const rows = [
      ['Branch', branchName],
      ['Address', branchAddress],
      ['Type', TYPE_LABEL[p.type]],
      ['Date', formatDate(p.date)],
      ['Time', formatTime(p.time)],
      ['Name', p.fullName]
    ];
    if (p.type === 'enrollment') rows.push(['Program', p.details.program]);
    if (p.type === 'meeting') rows.push(['Meeting with', p.details.office]);
    if (p.type === 'consultation') rows.push(['Teacher', teacherName || '']);
    el.confirmDetails.innerHTML = rows.map((r) => '<dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd>').join('');
    el.printSlip.href = slipUrl(ref);

    // What to bring (enrollment only)
    const reqs = p.type === 'enrollment' ? (state.requirements[p.details.studentType] || []) : [];
    if (reqs.length) {
      el.confirmReq.innerHTML = '<strong>Please bring:</strong><ul>' + reqs.map((r) => '<li>' + esc(r) + '</li>').join('') +
        '</ul><small>This is a general list. Please confirm the requirements with the school.</small>';
      el.confirmReq.hidden = false;
    } else {
      el.confirmReq.hidden = true;
    }
    el.confirmModal.hidden = false;
  }

  function slipUrl(ref) {
    return 'slip.html#ref=' + encodeURIComponent(ref);
  }

  /* ------------------------------------------------------------------
   * MY APPOINTMENTS
   * ------------------------------------------------------------------ */
  function showMineError(msg) { el.mineError.textContent = msg; el.mineError.hidden = false; }

  async function loadMine() {
    el.mineError.hidden = true;
    el.mineList.innerHTML = '<p class="hint">Loading…</p>';
    try {
      const res = await api('mine');
      renderMine(res.appointments);
    } catch (e) { el.mineList.innerHTML = ''; showMineError(e.message); }
  }

  function renderMine(list) {
    if (!list.length) { el.mineList.innerHTML = '<p>You have no appointments yet.</p>'; return; }
    el.mineList.innerHTML = list.map((a) => {
      const cancellable = (a.status === 'pending' || a.status === 'approved') && a.date >= state.today;
      const what = TYPE_LABEL[a.type] + (a.teacher_name ? ' with ' + a.teacher_name : '');
      return '<div class="appt-item"><div>' +
        '<span class="badge ' + a.type + '">' + esc(STATUS_LABEL[a.status] || a.status) + '</span><strong>' + esc(a.ref) + '</strong>' +
        '<div class="meta"><strong>' + esc(what) + '</strong> · ' + esc(a.branch_name) + '</div>' +
        '<div class="meta">' + esc(formatDate(a.date)) + ' · ' + esc(formatTime(a.time)) + '</div></div>' +
        '<div class="row-actions"><a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="' + slipUrl(a.ref) + '">Print slip</a>' +
        (cancellable ? '<button class="btn btn-danger btn-sm" type="button" data-cancel="' + esc(a.ref) + '">Cancel</button>' : '') + '</div></div>';
    }).join('');
  }

  async function cancelMine(ref) {
    if (!confirm('Cancel appointment ' + ref + '?')) return;
    try {
      await api('cancel', { body: { ref: ref } });
      state.calCache = {};
      await loadMine();
      loadCalendar();
      if (state.date) loadSlots();
    } catch (e) { showMineError(e.message); }
  }

  /* ------------------------------------------------------------------
   * EVENTS
   * ------------------------------------------------------------------ */
  el.tabs.forEach((tab) => tab.addEventListener('click', () => setType(tab.dataset.type)));

  el.prev.addEventListener('click', () => {
    state.viewMonth--;
    if (state.viewMonth < 0) { state.viewMonth = 11; state.viewYear--; }
    loadCalendar();
  });
  el.next.addEventListener('click', () => {
    state.viewMonth++;
    if (state.viewMonth > 11) { state.viewMonth = 0; state.viewYear++; }
    loadCalendar();
  });

  el.level.addEventListener('change', populatePrograms);
  el.teacherSelect.addEventListener('change', () => {
    state.teacher = Number(el.teacherSelect.value) || null;
    state.date = null;
    state.time = null;
    loadCalendar();
    renderSlots();
    renderSummary();
  });
  el.form.addEventListener('submit', handleSubmit);
  el.form.addEventListener('reset', () => {
    setTimeout(() => { populatePrograms(); clearErrors(); prefillUser(); }, 0);
    state.date = null;
    state.time = null;
    renderCalendar();
    renderSlots();
    renderSummary();
  });
  el.form.addEventListener('input', (e) => e.target.classList.remove('invalid'));

  $('openMine').addEventListener('click', () => { el.mineModal.hidden = false; loadMine(); });
  $('closeMine').addEventListener('click', () => { el.mineModal.hidden = true; });
  el.mineList.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cancel]');
    if (b) cancelMine(b.dataset.cancel);
  });
  $('logoutBtn').addEventListener('click', async () => {
    try { await api('logout', { base: AUTH, body: {} }); } catch (e) { /* ignore */ }
    window.location.href = 'index.html';
  });
  $('closeConfirm').addEventListener('click', () => { el.confirmModal.hidden = true; });
  [el.confirmModal, el.mineModal].forEach((m) =>
    m.addEventListener('click', (e) => { if (e.target === m) m.hidden = true; })
  );
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { el.confirmModal.hidden = true; el.mineModal.hidden = true; }
  });

  init();
})();
