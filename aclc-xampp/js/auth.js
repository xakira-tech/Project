/* ACLC College – login and sign-up page. One page for students, instructors, deans and admins:
 * after logging in, each role is sent to the right place (the server says where). */
(function () {
  'use strict';

  const AUTH = 'api/auth.php';
  const PUBLIC = 'api/public.php';
  const $ = (id) => document.getElementById(id);

  const el = {
    tabs: document.querySelectorAll('.auth-tab'),
    login: $('loginForm'),
    register: $('registerForm'),
    error: $('authError'),
    toggle: $('staffToggle'),
    roleBox: $('roleRequest'),
    branch: $('requestBranch')
  };

  async function call(url, action, body) {
    const u = new URL(url, location.href);
    u.searchParams.set('action', action);
    const init = { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } };
    if (body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(u, init); }
    catch (e) { throw new Error('Cannot reach the server. Is Apache running?'); }
    let data;
    try { data = await res.json(); }
    catch (e) { throw new Error('The server sent an unexpected response. Open this page through http://localhost, not as a file.'); }
    if (!data.ok) { const err = new Error(data.error || 'Request failed.'); err.status = res.status; throw err; }
    return data;
  }

  function showError(msg) { el.error.textContent = msg; el.error.hidden = false; }
  function clearError() { el.error.hidden = true; }

  function setTab(name) {
    clearError();
    el.tabs.forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    el.login.hidden = name !== 'login';
    el.register.hidden = name !== 'register';
  }
  el.tabs.forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

  el.toggle.addEventListener('change', () => {
    el.roleBox.hidden = !el.toggle.checked;
    el.roleBox.disabled = !el.toggle.checked;
  });

  function go(user) { window.location.href = user.home || 'book.html'; }

  // Already logged in? Go straight to the right page.
  call(AUTH, 'me').then((r) => go(r.user)).catch(() => { /* not logged in: stay here */ });

  // Branch list for the instructor/dean request
  call(PUBLIC, 'config').then((cfg) => {
    el.branch.innerHTML = cfg.branches.map((b) => '<option value="' + b.id + '">' + b.name.replace(/[<>&"]/g, '') + '</option>').join('');
  }).catch((e) => showError(e.message));

  el.login.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();
    const f = el.login.elements;
    if (!f.email.value.trim() || !f.password.value) { showError('Please enter your email and password.'); return; }
    $('loginBtn').disabled = true;
    try {
      const r = await call(AUTH, 'login', { email: f.email.value, password: f.password.value });
      go(r.user);
    } catch (err) {
      showError(err.message);
      $('loginBtn').disabled = false;
    }
  });

  el.register.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();
    const f = el.register.elements;
    if (!f.fullName.value.trim() || !f.email.value.trim() || !f.phone.value.trim() || !f.password.value) { showError('Please fill in all the fields.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) { showError('Please enter a valid email address.'); return; }
    if (!/^(09\d{9}|\+639\d{9})$/.test(f.phone.value.replace(/[\s-]/g, ''))) { showError('Please enter a valid Philippine mobile number (e.g., 09123456789).'); return; }
    if (f.password.value.length < 8) { showError('Password must be at least 8 characters.'); return; }
    if (f.password.value !== f.confirm.value) { showError('The passwords do not match.'); return; }

    const body = { fullName: f.fullName.value, email: f.email.value, phone: f.phone.value, password: f.password.value, website: f.website.value };
    if (el.toggle.checked) {
      if (!f.requestNote.value.trim()) { showError('Please enter your department or position.'); return; }
      body.requestedRole = f.requestedRole.value;
      body.requestBranch = f.requestBranch.value;
      body.requestNote = f.requestNote.value;
    }
    $('registerBtn').disabled = true;
    try {
      const r = await call(AUTH, 'register', body);
      go(r.user);
    } catch (err) {
      showError(err.message);
      $('registerBtn').disabled = false;
    }
  });
})();
