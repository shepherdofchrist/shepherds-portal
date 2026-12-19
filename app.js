/* Ministry Portal — page logic.
   Admin   : Continue with Google -> reads/writes the Sheet directly (sheets.js).
   Kiosk   : Attendance opens in its own tab (?kiosk=1) showing only the attendance station.
   Leader  : username + password -> Leader helper (leader-helper/Code.gs). */
(() => {
  'use strict';
  const C = window.CHURCH_CONFIG || {};
  const DB = window.ChurchDB;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const S = { visitors: [], leaders: [], accounts: [], disciples: [], services: [], smallgroup: [] };
  const L = { token: sessionStorage.getItem('cp_ltok') || '', user: null, disciples: [], history: [] };
  const NEW_LEADER = '__new__';
  const CACHE_KEY = 'cp_cache_v1';
  // Once a tab is the attendance tab, it stays that way (even if someone edits the link)
  if (new URLSearchParams(location.search).has('kiosk')) sessionStorage.setItem('cp_kiosk_tab', '1');
  const KIOSK = sessionStorage.getItem('cp_kiosk_tab') === '1';
  const church = C.churchName || 'Church';

  /* ---------------- helpers ---------------- */
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const today = DB.today;
  function fmtDate(s, opts = { month: 'short', day: 'numeric', year: 'numeric' }) { const d = DB.parseDate(s); return d ? d.toLocaleDateString(undefined, opts) : (s || ''); }
  function toDateInput(v) { const d = v instanceof Date ? v : DB.parseDate(v); if (!d) return ''; return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  const initial = n => (DB.splitName(n).first || n || '?').trim().charAt(0).toUpperCase();
  const td = (label, html, cls = '') => `<td data-l="${esc(label)}"${cls ? ` class="${cls}"` : ''}>${html}</td>`;
  // ---- pop-up with details ----
  function showInfo(title, html) { $('#infoTitle').textContent = title; $('#infoBody').innerHTML = html; $('#infoDialog').showModal(); }
  const sumBoxes = items => '<div class="info-sum">' + items.map(([k, v]) => `<div><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join('') + '</div>';
  const miniTable = (heads, rows, empty) => rows.length
    ? '<table><thead><tr>' + heads.map(h => `<th>${esc(h)}</th>`).join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map(c => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>'
    : `<p class="empty">${esc(empty)}</p>`;
  // ---- sortable tables: click a header to sort, click again to reverse ----
  const SORT = {};
  function sortHead(table, cols) { // cols: [label, key or '']
    const st = SORT[table] || {};
    return '<thead><tr>' + cols.map(([label, key]) => key
      ? `<th class="sortable${st.key === key ? ' ' + st.dir : ''}" data-sort="${key}">${esc(label)}</th>` : `<th>${esc(label)}</th>`).join('') + '</tr></thead>';
  }
  function sortList(table, list, getters, fallback) {
    const st = SORT[table];
    if (!st || !getters[st.key]) return list.sort(fallback);
    const g = getters[st.key], m = st.dir === 'desc' ? -1 : 1;
    return list.sort((a, b) => { const x = g(a), y = g(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * m || fallback(a, b); });
  }
  function wireSort(tableSel, render) {
    $(tableSel).addEventListener('click', e => {
      const th = e.target.closest('th[data-sort]'); if (!th) return;
      const st = SORT[tableSel] || {};
      SORT[tableSel] = { key: th.dataset.sort, dir: st.key === th.dataset.sort && st.dir === 'asc' ? 'desc' : 'asc' };
      render();
    });
  }
  // ---- history look-ups ----
  function personHistory(name) {
    const n = norm(name);
    const services = S.services.filter(a => norm(a.name) === n).sort((a, b) => b.date.localeCompare(a.date));
    const groups = S.smallgroup.filter(g => g.names.some(x => norm(x) === n)).sort((a, b) => b.date.localeCompare(a.date));
    const v = S.visitors.find(x => norm(x.name) === n);
    showInfo(name, sumBoxes([['Services attended', services.length], ['Small group', groups.length], ['Registered', v?.registered ? fmtDate(v.registered) : '—']]) +
      '<h4 class="muted small">SERVICES</h4>' + miniTable(['Date', 'Leader'], services.map(a => [esc(fmtDate(a.date)), esc(a.leader || '—')]), 'No service attendance yet.') +
      (groups.length ? '<h4 class="muted small" style="margin-top:14px">SMALL GROUP</h4>' + miniTable(['Date', 'Leader'], groups.map(g => [esc(fmtDate(g.date)), esc(g.leader)]), '') : ''));
  }
  const groupSize = leader => S.disciples.find(d => norm(d.leader) === norm(leader))?.names.length || 0;
  function meetingInfo(g) {
    const total = groupSize(g.leader) || g.names.length;
    showInfo(g.leader + ' · ' + fmtDate(g.date), sumBoxes([['Present', g.names.length + ' / ' + total], ['Date', fmtDate(g.date)]]) +
      miniTable(['#', 'Present'], g.names.map((n, i) => [i + 1, '<strong>' + esc(n) + '</strong>']), 'No one marked present.'));
  }
  function leaderHistory(l) {
    const list = S.smallgroup.filter(g => norm(g.leader) === norm(l.name)).sort((a, b) => b.date.localeCompare(a.date));
    const total = groupSize(l.name);
    const sum = list.reduce((n, g) => n + g.names.length, 0);
    showInfo(l.name + ' · Small group history', sumBoxes([['Meetings', list.length], ['Total attendance', sum], ['Average', list.length ? (sum / list.length).toFixed(1) : '0']]) +
      miniTable(['Date', 'Present', 'Who came'], list.map(g => [esc(fmtDate(g.date)), `<span class="pill">${g.names.length} / ${total || g.names.length}</span>`, '<small>' + esc(g.names.join(', ')) + '</small>']), 'No small group reports yet.'));
  }
  function leaderDisciples(l) {
    const names = S.disciples.find(d => norm(d.leader) === norm(l.name))?.names || [];
    const meetings = S.smallgroup.filter(g => norm(g.leader) === norm(l.name));
    const rows = names.map(n => ({ n, c: meetings.filter(g => g.names.some(x => norm(x) === norm(n))).length })).sort((a, b) => b.c - a.c || a.n.localeCompare(b.n));
    showInfo(l.name + ' · Disciples', sumBoxes([['Disciples', names.length], ['Meetings held', meetings.length]]) +
      miniTable(['Disciple', 'Attended'], rows.map(r => ['<strong>' + esc(r.n) + '</strong>', `<span class="pill">${r.c} / ${meetings.length}</span>`]), 'No disciples yet.'));
  }
  function toast(text, bad) {
    const t = $('#toast'); t.textContent = text; t.className = 'toast' + (bad ? ' bad' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3200);
  }
  function busy(on) { $('#busy').classList.toggle('hidden', !on); }
  async function run(fn, quiet) {
    if (!quiet) busy(true);
    try { return await fn(); }
    catch (e) { if (!(e.expired && !$('#reconnectBar').classList.contains('hidden'))) toast(e.message, true); }
    finally { if (!quiet) busy(false); }
  }
  $$('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

  /* ---------------- theme ---------------- */
  function applyThemeLabels() {
    const dark = document.documentElement.dataset.theme === 'dark';
    $$('.theme-label').forEach(el => el.textContent = dark ? 'Light mode' : 'Dark mode');
    $$('[data-theme-toggle] use').forEach(u => u.setAttribute('href', dark ? '#i-sun' : '#i-moon'));
    $('meta[name=theme-color]').content = dark ? '#08110d' : '#0f5132';
  }
  document.addEventListener('click', e => {
    if (!e.target.closest('[data-theme-toggle]')) return;
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next; localStorage.setItem('cp_theme', next); applyThemeLabels();
  });

  /* ---------------- clock ---------------- */
  function tick() {
    const n = new Date();
    $$('.live-time').forEach(el => el.textContent = n.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    $$('.live-date').forEach(el => el.textContent = n.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));
    $$('.live-date-long').forEach(el => el.textContent = n.toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' }));
  }
  tick(); setInterval(tick, 1000);

  /* ---------------- sidebar ---------------- */
  const wide = () => matchMedia('(min-width: 901px)').matches;
  if (localStorage.getItem('cp_sb') === 'mini') $$('.shell').forEach(s => s.classList.add('collapsed'));
  document.addEventListener('click', e => {
    const tg = e.target.closest('[data-toggle-sb]');
    if (tg) {
      const sh = tg.closest('.shell');
      if (wide()) { sh.classList.toggle('collapsed'); localStorage.setItem('cp_sb', sh.classList.contains('collapsed') ? 'mini' : 'full'); }
      else sh.classList.toggle('sb-open');
    }
    if (e.target.closest('[data-close-sb]')) e.target.closest('.shell').classList.remove('sb-open');
  });
  function nav(view, page) {
    const root = $(view);
    $$('.page', root).forEach(p => p.classList.toggle('hidden', p.id !== 'page-' + page));
    $$('.sb-nav button', root).forEach(b => b.classList.toggle('active', b.dataset.page === page));
    const b = $(`.sb-nav button[data-page="${page}"] span`, root);
    $('.mtitle', root).textContent = b ? b.textContent : '';
    root.classList.remove('sb-open');
    window.scrollTo(0, 0);
  }

  /* ================= LOGIN ================= */
  $('#loginTabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    $$('#loginTabs button').forEach(x => x.classList.toggle('on', x === b));
    $('#leaderLogin').classList.toggle('hidden', b.dataset.tab !== 'leader');
    $('#adminLogin').classList.toggle('hidden', b.dataset.tab !== 'admin');
    $('#loginMsg').textContent = '';
  });
  function showLogin(msg) {
    ['#adminView', '#leaderView'].forEach(s => $(s).classList.add('hidden'));
    $('#loginView').classList.remove('hidden');
    $('#loginMsg').textContent = msg || '';
    $('#toast').classList.add('hidden');
  }

  /* ================= ADMIN ================= */
  async function api(action, data) {
    try { return await DB.run(action, data); }
    catch (e) {
      if (e.expired) {
        if (KIOSK) $('#kioskConnect').classList.remove('hidden');
        else if (DB.savedHint()) $('#reconnectBar').classList.remove('hidden'); // stay signed in, just ask for a tap
        else { DB.expire(); showLogin('Session ended. Tap Continue to go back in.'); }
      }
      throw e;
    }
  }
  async function refresh() {
    Object.assign(S, await api('load'));
    $('#reconnectBar').classList.add('hidden');
    if (!KIOSK) try { localStorage.setItem(CACHE_KEY, JSON.stringify(S)); } catch (e) {}
    renderAll();
  }
  function useCache() {
    try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c) { Object.assign(S, c); renderAll(); return true; } } catch (e) {}
    return false;
  }
  $('#googleBtn').addEventListener('click', async () => {
    $('#loginMsg').textContent = '';
    try {
      await DB.connectGoogle();
      busy(true);
      const u = await DB.googleLogin();
      showAdmin(u);
      useCache();
      await refresh();
    } catch (e) { DB.expire(); showLogin(e.message); }
    finally { busy(false); }
  });
  function showAdmin(u) {
    $('#loginView').classList.add('hidden'); $('#adminView').classList.remove('hidden');
    $('#adminName').textContent = church;
    $('#adminAvatar').textContent = church.charAt(0).toUpperCase();
    $('#accAvatar').textContent = church.charAt(0).toUpperCase();
    $('#accEmail').textContent = u.email || '';
    $('#sheetLink').href = 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(C.spreadsheetId || '') + '/edit';
    nav('#adminView', 'dashboard');
  }
  $('#adminOut').onclick = () => { DB.disconnect(); DB.forget(); localStorage.removeItem(CACHE_KEY); showLogin(''); updateGoogleBtn(); };
  function updateGoogleBtn() {
    const h = DB.savedHint();
    $('#googleBtn').innerHTML = '<span class="g">G</span> ' + (h ? 'Continue as ' + esc(h) : 'Continue with Google');
    if (h) { $$('#loginTabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === 'admin')); $('#leaderLogin').classList.add('hidden'); $('#adminLogin').classList.remove('hidden'); }
  }
  $('#reconnectBtn').onclick = () => run(async () => { await DB.ensureToken(); await refresh(); });
  window.addEventListener('google-renewed', () => { if (!$('#reconnectBar').classList.contains('hidden')) run(refresh, true); });
  $('#reloadBtn').onclick = () => run(async () => { await refresh(); toast('Up to date'); });
  $('[data-nav=admin]').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.page === 'attendance') { // attendance opens in its own tab
      DB.shareKiosk();
      window.open(location.pathname + '?kiosk=1', 'attendance');
      $('#adminView').classList.remove('sb-open');
      return;
    }
    nav('#adminView', b.dataset.page);
  });
  document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) nav('#adminView', g.dataset.goto); });

  /* ---------- name suggestions ---------- */
  function people(kind) {
    const list = S.visitors.map(v => ({ name: v.name, tag: v.leader || 'Visitor' }));
    if (kind === 'people') S.leaders.forEach(l => { if (!list.some(p => norm(p.name) === norm(l.name))) list.push({ name: l.name, tag: 'Leader' }); });
    return list;
  }
  const matches = (name, q) => { const n = norm(name).replace(/,/g, ''); return n.startsWith(q) || n.split(' ').some(w => w.startsWith(q)); };
  function highlight(name, q) {
    const n = norm(name); let i = n.startsWith(q) ? 0 : -1;
    if (i < 0) { const m = n.search(new RegExp('[\\s,]' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); i = m < 0 ? -1 : m + 1; }
    if (i < 0) return esc(name);
    return esc(name.slice(0, i)) + '<b>' + esc(name.slice(i, i + q.length)) + '</b>' + esc(name.slice(i + q.length));
  }
  function setupAutocomplete(input) {
    const box = document.createElement('div'); box.className = 'ac-list hidden';
    input.after(box);
    let items = [], on = -1;
    const close = () => { box.classList.add('hidden'); on = -1; };
    const pick = p => { close(); if (p.register) return input.dispatchEvent(new CustomEvent('register', { detail: input.value })); input.value = p.name; input.dispatchEvent(new Event('picked')); };
    input.addEventListener('input', () => {
      delete input.dataset.picked;
      const q = norm(input.value);
      if (!q) return close();
      items = people(input.dataset.ac).filter(p => matches(p.name, q)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 8);
      if (input.dataset.register) items.push({ register: true, name: input.value });
      box.innerHTML = items.length
        ? items.map((p, i) => p.register
            ? `<div class="ac-item reg" data-i="${i}"><span>+ Register “${esc(p.name)}”</span><small>New</small></div>`
            : `<div class="ac-item" data-i="${i}"><span>${highlight(p.name, q)}</span><small>${esc(p.tag)}</small></div>`).join('')
        : '<div class="ac-item"><small>No match</small></div>';
      if (items.length) { on = 0; box.firstElementChild.classList.add('on'); }
      box.classList.remove('hidden');
    });
    box.addEventListener('mousedown', e => { const it = e.target.closest('[data-i]'); if (it) { e.preventDefault(); pick(items[it.dataset.i]); } });
    input.addEventListener('keydown', e => {
      if (box.classList.contains('hidden')) return;
      const els = $$('[data-i]', box); if (!els.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length;
        els.forEach((el, i) => el.classList.toggle('on', i === on));
      } else if (e.key === 'Enter' && on >= 0) { e.preventDefault(); pick(items[on]); }
      else if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', () => setTimeout(close, 150));
  }
  $$('[data-ac]').forEach(setupAutocomplete);

  /* ---------- leader dropdowns ---------- */
  function fillLeaderSelects() {
    const names = S.leaders.map(l => l.name).sort((a, b) => a.localeCompare(b));
    $$('select[data-leaders]').forEach(sel => {
      const keep = sel.value, all = sel.dataset.leaders === 'all';
      sel.innerHTML = (all ? '<option value="">All leaders</option>' : '<option value="">Leader —</option>') +
        names.map(n => `<option>${esc(n)}</option>`).join('') + (all || KIOSK ? '' : `<option value="${NEW_LEADER}">+ New leader…</option>`);
      if (names.includes(keep)) sel.value = keep;
    });
  }
  const OTHER = '__other__';
  const upClean = v => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
  function fillDeptSelects() {
    const depts = [...new Set(S.visitors.map(v => upClean(v.department)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    $$('select[data-dept]').forEach(sel => {
      const keep = sel.value;
      sel.innerHTML = '<option value="">Department —</option>' + depts.map(d => `<option>${esc(d)}</option>`).join('') + `<option value="${OTHER}">Other (type new)…</option>`;
      sel.value = depts.includes(keep) || keep === OTHER ? keep : '';
      showDeptOther(sel);
    });
  }
  function showDeptOther(sel) {
    const other = sel.form.elements.departmentOther;
    other.classList.toggle('hidden', sel.value !== OTHER);
    other.required = sel.value === OTHER;
    if (sel.value === OTHER) setTimeout(() => other.focus(), 0); else other.value = '';
  }
  function setDept(f, value) {
    const sel = f.elements.department, v = upClean(value);
    if (v && ![...sel.options].some(o => o.value === v)) sel.add(new Option(v, v), sel.options[sel.options.length - 1]);
    sel.value = v; showDeptOther(sel);
  }
  document.addEventListener('change', e => { if (e.target.matches('select[data-dept]')) showDeptOther(e.target); });
  let leaderTarget = null;
  document.addEventListener('change', e => {
    if (e.target.matches('select[data-leaders]') && e.target.value === NEW_LEADER) { e.target.value = ''; openLeader(null, e.target); }
  });

  /* ---------- visitor forms ---------- */
  function wireAge(f) { f.birthday.addEventListener('change', () => f.age.value = DB.ageFrom(f.birthday.value)); }
  function visitorFrom(f) {
    const { departmentOther, ...d } = Object.fromEntries(new FormData(f));
    if (d.department === OTHER) d.department = departmentOther;
    return Object.assign(d, { name: DB.joinName(d.last, d.first) });
  }
  // Registration page
  const rf = $('#regForm'); wireAge(rf);
  rf.addEventListener('submit', e => {
    e.preventDefault();
    const visitor = visitorFrom(rf), mark = rf.markPresent.checked;
    run(async () => {
      const r = await api('saveVisitor', { visitor });
      if (mark) await api('checkIn', { name: r.name, date: today() });
      rf.reset(); rf.markPresent.checked = true; showDeptOther(rf.department);
      toast(r.name + (mark ? ' registered & present' : ' registered'));
      await refresh();
    });
  });
  // Edit / quick-register dialog
  const vf = $('#visitorForm'); wireAge(vf);
  let visitorEditing = '', fromStation = false;
  function openVisitor(v, prefillName, station) {
    vf.reset(); showDeptOther(vf.department); visitorEditing = v?.name || ''; fromStation = !!station;
    if (v) {
      const n = DB.splitName(v.name); vf.last.value = n.last; vf.first.value = n.first;
      ['address', 'contact', 'facebook', 'invitedBy'].forEach(k => vf.elements[k].value = v[k] || '');
      vf.gender.value = upClean(v.gender); setDept(vf, v.department);
      vf.leader.value = S.leaders.some(l => l.name === v.leader) ? v.leader : '';
      vf.birthday.value = toDateInput(v.birthday); vf.age.value = DB.ageFrom(vf.birthday.value) || v.age || '';
    } else if (prefillName) {
      const n = DB.splitName(/[, ]/.test(prefillName.trim()) ? prefillName : prefillName + ',');
      vf.last.value = n.last.replace(/^./, c => c.toUpperCase()); vf.first.value = n.first;
    }
    $('#visitorTitle').textContent = v ? 'Edit visitor' : 'Register & mark present';
    $('#visitorDialog').showModal();
  }
  vf.addEventListener('submit', e => {
    e.preventDefault();
    const visitor = visitorFrom(vf);
    run(async () => {
      const r = await api('saveVisitor', { visitor, originalName: visitorEditing });
      let msg = r.message;
      if (fromStation) { await api('checkIn', { name: r.name, date: $('#attDate').value }); msg = r.name + ' registered & present'; }
      $('#visitorDialog').close(); toast(msg); await refresh();
      if (fromStation) $('#attName').focus();
    });
  });

  /* ---------- leader dialog ---------- */
  const lf = $('#leaderForm');
  let leaderEditing = '';
  function updateLeaderHint() {
    lf.age.value = DB.ageFrom(lf.birthday.value);
    const acc = S.accounts.find(a => norm(a.name) === norm(leaderEditing));
    if (acc) { lf.username.value = acc.username; $('#leaderHint').textContent = ''; return; }
    const d = DB.defaultAccount(DB.joinName(lf.last.value, lf.first.value), lf.birthday.value);
    lf.username.value = d.username; $('#leaderHint').textContent = 'Password: ' + d.password;
  }
  ['last', 'first', 'birthday'].forEach(k => lf.elements[k].addEventListener('input', updateLeaderHint));
  function openLeader(l, target, fromVisitor) {
    lf.reset(); leaderEditing = l?.name || ''; leaderTarget = target || null;
    const src = l || fromVisitor;
    if (src) {
      const n = DB.splitName(src.name); lf.last.value = n.last; lf.first.value = n.first;
      ['address', 'contact'].forEach(k => lf.elements[k].value = src[k] || '');
      lf.gender.value = upClean(src.gender);
      lf.birthday.value = toDateInput(src.birthday);
    }
    $('#leaderTitleDlg').textContent = l ? 'Edit leader' : 'New leader';
    updateLeaderHint();
    $('#leaderDialog').showModal();
  }
  lf.addEventListener('submit', e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(lf));
    const leader = Object.assign(d, { name: DB.joinName(d.last, d.first) });
    run(async () => {
      const r = await api('saveLeader', { leader, originalName: leaderEditing });
      $('#leaderDialog').close();
      toast(r.account ? `Account: ${r.account.username} / ${r.account.password}` : r.message);
      await refresh();
      if (leaderTarget) leaderTarget.value = r.name;
    });
  });
  $('#newLeaderBtn').onclick = () => openLeader();

  /* ---------- dashboard (any date) ---------- */
  const dashDate = $('#dashDate');
  dashDate.value = today();
  function setDashDate(v) {
    dashDate.value = v;
    const box = $('#page-dashboard');
    box.classList.add('loading'); $$('#page-dashboard .card').forEach(c => c.classList.add('skel'));
    renderDashboard(true);
    run(async () => { await refresh(); }, true).finally(() => {
      setTimeout(() => { box.classList.remove('loading'); $$('#page-dashboard .card').forEach(c => c.classList.remove('skel')); renderDashboard(); }, 250);
    });
  }
  dashDate.addEventListener('change', () => setDashDate(dashDate.value || today()));
  $('#dashToday').onclick = () => setDashDate(today());

  let weekRows = [];
  $('#weekGroups').addEventListener('click', e => {
    const r = weekRows[e.target.closest('tr[data-wk]')?.dataset.wk]; if (!r) return;
    if (r.g) meetingInfo(r.g); else leaderHistory(r.l);
  });
  $('#todayList').addEventListener('click', e => { const p = e.target.closest('[data-person]'); if (p) personHistory(p.dataset.person); });
  function renderDashboard() {
    const day = dashDate.value || today();
    const isToday = day === today();
    $('#dashDateLabel').textContent = isToday ? 'Today' : fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    const present = S.services.filter(a => a.date === day);
    const sgDay = S.smallgroup.filter(g => g.date === day);
    const prevDates = [...new Set(S.services.map(a => a.date))].filter(d => d < day).sort();
    const prev = prevDates.length ? S.services.filter(a => a.date === prevDates[prevDates.length - 1]).length : null;
    const diff = prev == null ? '' : (present.length - prev >= 0 ? '▲ ' : '▼ ') + Math.abs(present.length - prev) + ' vs last service';
    const firstTimers = present.filter(a => !S.services.some(b => norm(b.name) === norm(a.name) && b.date < day)).length;
    const stats = [
      ['Present', present.length, diff || (isToday ? 'Today' : ''), 'i-check', true],
      ['First-timers', firstTimers, 'New faces', 'i-add'],
      ['Members', S.visitors.length, S.leaders.length + ' leaders', 'i-users'],
      ['Small group', sgDay.reduce((n, g) => n + g.names.length, 0), sgDay.length + ' group report' + (sgDay.length === 1 ? '' : 's'), 'i-group']
    ];
    $('#stats').innerHTML = stats.map(([k, v, sub, ic, hl]) => `<div class="stat${hl ? ' hl' : ''}"><span class="ic"><svg><use href="#${ic}"/></svg></span><small>${esc(k)}</small><strong>${v}</strong><em>${esc(sub)}</em></div>`).join('');

    // chart: last 8 services up to the chosen date
    const counts = {};
    S.services.forEach(a => counts[a.date] = (counts[a.date] || 0) + 1);
    const dates = Object.keys(counts).filter(d => DB.parseDate(d) && d <= day).sort().slice(-8);
    if (!dates.length) $('#chart').innerHTML = '<p class="empty">No attendance yet.</p>';
    else {
      const max = Math.max(...dates.map(d => counts[d]), 1), W = 560, H = 200, bw = W / dates.length;
      $('#chart').innerHTML = `<svg viewBox="0 0 ${W} ${H + 34}" class="chart" role="img" aria-label="Attendance chart"><defs><linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34d399"/><stop offset="1" stop-color="#0f5132"/></linearGradient></defs>` +
        [0.25, 0.5, 0.75, 1].map(f => `<line x1="0" x2="${W}" y1="${H - H * f * 0.88}" y2="${H - H * f * 0.88}" class="grid"/>`).join('') +
        dates.map((d, i) => { const h = Math.max(4, counts[d] / max * H * 0.88), w = Math.min(bw * 0.56, 64), x = i * bw + (bw - w) / 2;
          return `<rect x="${x}" y="${H - h}" width="${w}" height="${h}" rx="8" class="${d === day ? 'bar now' : 'bar'}"><title>${esc(fmtDate(d))}: ${counts[d]}</title></rect>
            <text x="${x + w / 2}" y="${H - h - 7}" class="val">${counts[d]}</text>
            <text x="${x + w / 2}" y="${H + 20}" class="lbl">${esc(fmtDate(d, { month: 'short', day: 'numeric' }))}</text>`; }).join('') + '</svg>';
    }
    $('#todayCount').textContent = present.length;
    $('#todayList').innerHTML = present.length
      ? present.slice().reverse().map(a => `<div class="person clickable" data-person="${esc(a.name)}" title="View history"><span class="avatar sm">${esc(initial(a.name))}</span><div><strong>${esc(a.name)}</strong><small>${esc(a.leader || '—')}</small></div></div>`).join('')
      : '<p class="empty">No one marked present.</p>';

    // birthdays (month of chosen date)
    const m = (DB.parseDate(day) || new Date()).getMonth();
    const everyone = S.visitors.concat(S.leaders.filter(l => !S.visitors.some(v => norm(v.name) === norm(l.name))));
    const bdays = everyone.map(p => ({ p, d: DB.parseDate(p.birthday) })).filter(x => x.d && x.d.getMonth() === m).sort((a, b) => a.d.getDate() - b.d.getDate());
    $('#bdayCount').textContent = bdays.length;
    $('#bdayList').innerHTML = bdays.length ? bdays.map(({ p, d }) => `<div class="person"><span class="avatar sm">${d.getDate()}</span><div><strong>${esc(p.name)}</strong><small>${esc(d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }))}</small></div></div>`).join('') : '<p class="empty">None this month.</p>';

    // follow up: attended before, missed the last 3 services (up to chosen date)
    const allDates = [...new Set(S.services.map(a => a.date))].filter(d => DB.parseDate(d) && d <= day).sort();
    const last3 = new Set(allDates.slice(-3));
    const seen = {}; S.services.filter(a => a.date <= day).forEach(a => { const k = norm(a.name); if (!seen[k] || a.date > seen[k].date) seen[k] = a; });
    const follow = allDates.length >= 3 ? Object.values(seen).filter(a => !last3.has(a.date) && S.visitors.some(v => norm(v.name) === norm(a.name))) : [];
    $('#followList').innerHTML = follow.length ? follow.map(a => { const v = S.visitors.find(x => norm(x.name) === norm(a.name));
      return `<div class="person"><span class="avatar sm">${esc(initial(a.name))}</span><div><strong>${esc(a.name)}</strong><small>Last seen ${esc(fmtDate(a.date))}${v?.leader ? ' · ' + esc(v.leader) : ''}${v?.contact ? ' · ' + esc(v.contact) : ''}</small></div></div>`; }).join('')
      : '<p class="empty">Everyone is coming. 🙌</p>';

    // small groups in the week ending on chosen date
    const end = DB.parseDate(day) || new Date(), start = new Date(end); start.setDate(start.getDate() - 6);
    $('#weekLabel').textContent = fmtDate(toDateInput(start), { month: 'short', day: 'numeric' }) + ' – ' + fmtDate(day, { month: 'short', day: 'numeric' });
    const week = S.smallgroup.filter(g => { const d = DB.parseDate(g.date); return d && d >= start && d <= end; });
    const latest = {};
    week.forEach(g => { if (!latest[norm(g.leader)] || g.date > latest[norm(g.leader)].date) latest[norm(g.leader)] = g; });
    const rows = S.leaders.map(l => ({ l, g: latest[norm(l.name)], total: (S.disciples.find(d => norm(d.leader) === norm(l.name))?.names.length) || 0 }));
    weekRows = rows;
    $('#weekGroups').innerHTML = rows.length
      ? '<thead><tr><th>Leader</th><th>Date</th><th>Present</th><th></th></tr></thead><tbody>' + rows.map(({ l, g, total }, i) =>
        `<tr class="clickable" data-wk="${i}" title="View attendance">${td('Leader', '<strong>' + esc(l.name) + '</strong>')}${td('Date', g ? esc(fmtDate(g.date)) : '<span class="muted">—</span>')}
         ${td('Present', g ? `<span class="pill">${g.names.length} / ${total}</span>` : '<span class="tag warn">No report</span>')}
         ${td('', g ? '<span class="muted small">' + esc(g.names.join(', ')) + '</span>' : '')}</tr>`).join('') + '</tbody>'
      : '<tr><td class="empty">No leaders yet.</td></tr>';
  }

  /* ---------- attendance station ---------- */
  const attDate = $('#attDate'), attName = $('#attName');
  attDate.value = today();
  attDate.addEventListener('change', renderAttendance);
  $('#attSearch').addEventListener('input', renderAttendance);
  attName.addEventListener('picked', () => { attName.dataset.picked = '1'; });
  attName.addEventListener('register', e => { attName.value = ''; openVisitor(null, e.detail, true); });
  $('#attForm').addEventListener('submit', e => {
    e.preventDefault();
    const name = attName.value.trim();
    if (!name) return attName.focus();
    const match = people('people').find(p => norm(p.name) === norm(name));
    if (!match) { attName.value = ''; return openVisitor(null, name, true); }
    run(async () => { const r = await api('checkIn', { name: match.name, date: attDate.value }); attName.value = ''; toast(r.message); await refresh(); attName.focus(); });
  });
  function renderAttendance() {
    const date = attDate.value, q = norm($('#attSearch').value);
    const all = S.services.filter(a => a.date === date);
    const list = all.filter(a => !q || norm(a.name).includes(q)).reverse();
    $('#attCount').textContent = all.length;
    $('#attDateLabel').textContent = date === today() ? 'Today' : fmtDate(date);
    $('#attTable').innerHTML = list.length
      ? '<thead><tr><th>#</th><th>Name</th><th>Leader</th><th></th></tr></thead><tbody>' + list.map((a, i) =>
        `<tr>${td('#', '<span class="muted">' + (list.length - i) + '</span>')}${td('Name', '<strong>' + esc(a.name) + '</strong>')}${td('Leader', esc(a.leader || '—'))}
         ${td('', `<button class="btn danger sm admin-only" data-uncheck="${esc(a.name)}">Remove</button>`, 'actions')}</tr>`).join('') + '</tbody>'
      : '<tr><td class="empty">No one marked present yet.</td></tr>';
  }
  $('#attTable').addEventListener('click', e => {
    const b = e.target.closest('[data-uncheck]');
    if (b && confirm('Remove ' + b.dataset.uncheck + ' from this date?'))
      run(async () => { const r = await api('removeCheckIn', { name: b.dataset.uncheck, date: attDate.value }); toast(r.message); await refresh(); });
  });

  /* ---------- visitors ---------- */
  function renderVisitors() {
    const q = norm($('#visitorSearch').value);
    // newest registration on top; people with no date go last
    const list = S.visitors.filter(v => !q || [v.name, v.address, v.contact, v.department, v.leader, v.invitedBy].some(x => norm(x).includes(q)))
      .sort((a, b) => (toDateInput(b.registered) || '0').localeCompare(toDateInput(a.registered) || '0') || b._row - a._row);
    $('#visitorCount').textContent = S.visitors.length;
    $('#visitorTotal').textContent = q ? list.length + ' found' : '';
    const isLeader = n => S.leaders.some(l => norm(l.name) === norm(n));
    const cut = (label, text) => td(label, text ? `<span class="cut" title="${esc(text)}">${esc(text)}</span>` : '<span class="muted">—</span>');
    $('#visitorTable').innerHTML = list.length
      ? '<thead><tr>' + ['Name', 'Address', 'Contact', 'Facebook', 'Birthday', 'Age', 'Gender', 'Invited by', 'Department', 'Leader', 'Registered', ''].map(h => `<th>${h}</th>`).join('') + '</tr></thead><tbody>' +
        list.map(v => `<tr>${td('Name', `<button type="button" class="link-name" data-detail="${esc(v.name)}" title="View details">${esc(v.name)}</button>`)}
          ${cut('Address', v.address)}${td('Contact', esc(v.contact))}${cut('Facebook', v.facebook)}${td('Birthday', esc(fmtDate(v.birthday)))}${td('Age', esc(v.age))}${td('Gender', esc(v.gender))}
          ${cut('Invited by', v.invitedBy)}${cut('Department', v.department)}${td('Leader', v.leader ? esc(v.leader) : '<span class="muted">—</span>')}${td('Registered', v.registered ? esc(fmtDate(v.registered)) : '<span class="muted">—</span>')}
          ${td('', `<div class="act"><button class="btn ghost sm" data-edit="${esc(v.name)}">Edit</button> <button class="btn ghost sm" data-hist="${esc(v.name)}">View history</button>${isLeader(v.name) ? '' : ` <button class="btn ghost sm" data-promote="${esc(v.name)}">Make leader</button>`} <button class="btn danger sm" data-del="${esc(v.name)}">Remove</button></div>`, 'actions')}</tr>`).join('') + '</tbody>'
      : '<tr><td class="empty">No visitors.</td></tr>';
  }
  function visitorDetails(v) {
    const times = S.services.filter(a => norm(a.name) === norm(v.name)).length;
    const rows = [['Address', v.address], ['Contact No.', v.contact], ['Facebook', v.facebook], ['Birthday', fmtDate(v.birthday)], ['Age', v.age], ['Gender', v.gender],
      ['Who invited', v.invitedBy], ['Department', v.department], ['Leader', v.leader], ['Registered', v.registered ? fmtDate(v.registered) : '']];
    showInfo(v.name, sumBoxes([['Services attended', times], ['Registered', v.registered ? fmtDate(v.registered) : '—']]) +
      '<table class="detail-table"><tbody>' + rows.map(([k, x]) => `<tr><th>${esc(k)}</th><td>${x ? esc(x) : '<span class="muted">—</span>'}</td></tr>`).join('') + '</tbody></table>');
  }
  $('#visitorSearch').addEventListener('input', renderVisitors);
  $('#visitorTable').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const v = S.visitors.find(x => x.name === (b.dataset.edit || b.dataset.promote || b.dataset.del || b.dataset.detail));
    if (b.dataset.detail) visitorDetails(v);
    else if (b.dataset.hist) personHistory(b.dataset.hist);
    else if (b.dataset.edit) openVisitor(v);
    else if (b.dataset.promote) openLeader(null, null, v);
    else if (b.dataset.del && confirm('Remove ' + b.dataset.del + '?'))
      run(async () => { const r = await api('deleteVisitor', { name: b.dataset.del }); toast(r.message); await refresh(); });
  });

  /* ---------- leaders ---------- */
  $('#assignName').addEventListener('picked', () => {
    const v = S.visitors.find(x => norm(x.name) === norm($('#assignName').value));
    if (v?.leader && S.leaders.some(l => l.name === v.leader)) $('#assignLeader').value = v.leader;
  });
  $('#assignForm').addEventListener('submit', e => {
    e.preventDefault();
    const person = $('#assignName').value, leader = $('#assignLeader').value;
    if (!S.visitors.some(v => norm(v.name) === norm(person))) return toast('Pick a registered name.', true);
    if (!leader) return toast('Choose a leader.', true);
    run(async () => { const r = await api('assignLeader', { person, leader }); toast(r.message); $('#assignName').value = ''; await refresh(); });
  });
  function renderLeaders() {
    $('#leaderCards').innerHTML = S.leaders.length ? S.leaders.map((l, i) => {
      const d = S.disciples.find(x => norm(x.leader) === norm(l.name));
      const acc = S.accounts.find(a => norm(a.name) === norm(l.name));
      return `<div class="card leader-card">
        <div class="lc-head"><span class="avatar">${esc(initial(l.name))}</span><div><strong>${esc(l.name)}</strong>
          <small>${[l.contact, l.age && l.age + ' yrs', l.gender].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</small></div>
          <span class="pill">${d ? d.names.length : 0}</span></div>
        <div class="chips">${d && d.names.length ? d.names.slice(0, 2).map(n => `<span class="chip">${esc(n)}</span>`).join('') + (d.names.length > 2 ? `<button type="button" class="chip more" data-ldisc="${i}" title="See all disciples">+${d.names.length - 2}</button>` : '') : '<span class="muted small">No disciples yet</span>'}</div>
        <div class="lc-foot"><span class="muted small">${acc ? '👤 ' + esc(acc.username) + ' · 🔑 ' + esc(acc.password) : 'No account'}</span>
          <span class="btns"><button class="btn ghost sm" data-ledit="${i}">Edit</button> <button class="btn ghost sm" data-lhist="${i}">View history</button> <button class="btn ghost sm" data-ldisc="${i}">Disciples</button> <button class="btn ghost sm" data-lreset="${i}">Reset login</button> <button class="btn danger sm" data-ldel="${i}">Remove</button></span></div>
      </div>`; }).join('') : '<div class="card"><p class="empty">No leaders yet.</p></div>';
  }
  $('#leaderCards').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const l = S.leaders[b.dataset.ledit ?? b.dataset.lhist ?? b.dataset.ldisc ?? b.dataset.lreset ?? b.dataset.ldel];
    if (b.dataset.lhist) leaderHistory(l);
    else if (b.dataset.ldisc) leaderDisciples(l);
    else if (b.dataset.ledit) openLeader(l);
    else if (b.dataset.lreset && confirm('Reset login for ' + l.name + '?')) run(async () => { const r = await api('resetAccount', { name: l.name }); toast(r.message); await refresh(); });
    else if (b.dataset.ldel && confirm('Remove leader ' + l.name + '? Their account and disciple list will be removed.'))
      run(async () => { const r = await api('deleteLeader', { name: l.name }); toast(r.message); await refresh(); });
  });

  /* ---------- small groups ---------- */
  $('#groupFilter').addEventListener('change', renderGroups);
  $('#groupSearch').addEventListener('input', renderGroups);
  wireSort('#groupTable', renderGroups);
  let groupRows = [];
  $('#groupTable').addEventListener('click', e => { const g = groupRows[e.target.closest('tr[data-g]')?.dataset.g]; if (g) meetingInfo(g); });
  function renderGroups() {
    const f = norm($('#groupFilter').value), q = norm($('#groupSearch').value);
    const list = groupRows = sortList('#groupTable', S.smallgroup.filter(g => (!f || norm(g.leader) === f) && (!q || norm(g.leader).includes(q) || g.names.some(n => norm(n).includes(q)) || norm(fmtDate(g.date)).includes(q))),
      { date: g => toDateInput(g.date) || g.date, leader: g => g.leader, present: g => g.names.length }, (a, b) => b.date.localeCompare(a.date));
    $('#groupTotal').textContent = list.length + ' of ' + S.smallgroup.length;
    $('#groupTable').innerHTML = list.length
      ? sortHead('#groupTable', [['Date', 'date'], ['Leader', 'leader'], ['Present', 'present'], ['Disciples', '']]) + '<tbody>' + list.map((g, i) => {
          const total = S.disciples.find(d => norm(d.leader) === norm(g.leader))?.names.length || g.names.length;
          return `<tr class="clickable" data-g="${i}" title="View attendance">${td('Date', esc(fmtDate(g.date)))}${td('Leader', '<strong>' + esc(g.leader) + '</strong>')}${td('Present', `<span class="pill">${g.names.length} / ${total}</span>`)}
            ${td('Disciples', g.names.map(n => `<span class="chip">${esc(n)}</span>`).join(''))}</tr>`; }).join('') + '</tbody>'
      : '<tr><td class="empty">No small group reports yet.</td></tr>';
  }

  function renderAll() {
    fillLeaderSelects(); fillDeptSelects();
    renderAttendance();
    if (KIOSK) return;
    renderDashboard(); renderVisitors(); renderLeaders(); renderGroups();
  }

  /* ================= LEADER ================= */
  async function lapi(action, data = {}) {
    if (!C.leaderHelperUrl || C.leaderHelperUrl.includes('PASTE_')) throw Error('Leader sign-in is not set up yet. Ask the admin.');
    const res = await fetch(C.leaderHelperUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action, token: L.token }, data)) });
    const out = await res.json().catch(() => ({ ok: false, error: 'No answer from the leader helper.' }));
    if (out.expired) { leaderSignOut(out.error); throw Error(out.error); }
    if (!out.ok) throw Error(out.error || 'Something went wrong.');
    return out;
  }
  $('#leaderLogin').addEventListener('submit', async e => {
    e.preventDefault(); $('#loginMsg').textContent = ''; busy(true);
    try {
      const d = await lapi('login', { username: $('#lgUser').value, password: $('#lgPass').value });
      L.token = d.token; sessionStorage.setItem('cp_ltok', d.token);
      $('#lgPass').value = '';
      applyLeader(d); showLeader();
    } catch (err) { $('#loginMsg').textContent = err.message; }
    finally { busy(false); }
  });
  function applyLeader(d) {
    L.user = d.user; L.disciples = d.disciples || []; L.history = d.history || [];
    $('#leaderName').textContent = L.user.name;
    $('#leaderAvatar').textContent = initial(L.user.name);
    $('#accUser').value = L.user.username;
    renderLeaderStats(); renderLeaderGroup(); renderLeaderHistory();
  }
  function showLeader() { $('#loginView').classList.add('hidden'); $('#leaderView').classList.remove('hidden'); nav('#leaderView', 'group'); }
  function leaderSignOut(msg) {
    if (L.token && C.leaderHelperUrl) fetch(C.leaderHelperUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'logout', token: L.token }) }).catch(() => {});
    L.token = ''; sessionStorage.removeItem('cp_ltok'); showLogin(msg || '');
  }
  $('#leaderOut').onclick = () => leaderSignOut('');
  $('[data-nav=leader]').addEventListener('click', e => { const b = e.target.closest('button'); if (b) nav('#leaderView', b.dataset.page); });

  function renderLeaderStats() {
    const h = L.history, last = h[0];
    const avg = h.length ? Math.round(h.reduce((n, x) => n + x.present.length, 0) / h.length * 10) / 10 : 0;
    $('#lstats').innerHTML = [
      ['Disciples', L.disciples.length, 'Assigned to you', 'i-users', true],
      ['Last meeting', last ? last.present.length + ' / ' + L.disciples.length : '—', last ? fmtDate(last.date) : 'No report yet', 'i-check'],
      ['Average', avg, h.length + ' meeting' + (h.length === 1 ? '' : 's'), 'i-history']
    ].map(([k, v, sub, ic, hl]) => `<div class="stat${hl ? ' hl' : ''}"><span class="ic"><svg><use href="#${ic}"/></svg></span><small>${esc(k)}</small><strong>${esc(v)}</strong><em>${esc(sub)}</em></div>`).join('');
  }
  $('#sgDate').value = today();
  $('#sgDate').addEventListener('change', renderLeaderGroup);
  function renderLeaderGroup() {
    const date = $('#sgDate').value;
    const saved = L.history.find(h => h.date === date);
    const present = new Set((saved?.present || []).map(norm));
    $('#sgList').innerHTML = L.disciples.length
      ? L.disciples.map(n => `<label class="check-item"><input type="checkbox" value="${esc(n)}" ${present.has(norm(n)) ? 'checked' : ''}>
          <span class="avatar sm">${esc(initial(n))}</span><span class="nm">${esc(n)}</span><span class="tick">✓</span></label>`).join('')
      : '<p class="empty">No disciples assigned to you yet.</p>';
    $('#sgSave').classList.toggle('hidden', !L.disciples.length);
    $('#sgSave').textContent = saved ? 'Update attendance' : 'Save attendance';
    updateSgCount();
  }
  function updateSgCount() { $('#sgCount').textContent = $$('#sgList input:checked').length + ' / ' + L.disciples.length; }
  $('#sgList').addEventListener('change', updateSgCount);
  $('#sgSave').onclick = () => run(async () => {
    const present = $$('#sgList input:checked').map(x => x.value);
    await lapi('saveAttendance', { date: $('#sgDate').value, present });
    applyLeader(await lapi('me')); toast(present.length + ' present · ' + fmtDate($('#sgDate').value));
  });
  function renderLeaderHistory() {
    $('#sgHistory').innerHTML = L.history.length
      ? '<thead><tr><th>Date</th><th>Present</th><th>Names</th></tr></thead><tbody>' + L.history.map(h =>
        `<tr>${td('Date', '<strong>' + esc(fmtDate(h.date)) + '</strong>')}${td('Present', `<span class="pill">${h.present.length} / ${L.disciples.length}</span>`)}${td('Names', '<span class="muted small">' + esc(h.present.join(', ') || '—') + '</span>')}</tr>`).join('') + '</tbody>'
      : '<tr><td class="empty">No reports yet.</td></tr>';
  }
  $('#accForm').addEventListener('submit', e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    run(async () => { const r = await lapi('changeAccount', d); L.user = r.user; e.target.reset(); $('#accUser').value = r.user.username; toast(r.message); });
  });

  /* ---------- eye button to show / hide passwords ---------- */
  $$('input[type=password]').forEach(inp => {
    const wrap = document.createElement('span'); wrap.className = 'pw-wrap';
    inp.parentNode.insertBefore(wrap, inp); wrap.appendChild(inp);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pw-eye'; b.title = 'Show password'; b.setAttribute('aria-label', 'Show password');
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5zm0 11a4 4 0 110-8 4 4 0 010 8zm0-2.2a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6z" fill="currentColor"/></svg>';
    b.onclick = () => { const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.classList.toggle('on', show); b.title = show ? 'Hide password' : 'Show password'; inp.focus(); };
    wrap.appendChild(b);
  });

  /* ================= START ================= */
  document.title = church + ' · Ministry Portal';
  $$('.church-name').forEach(el => el.textContent = church);
  $$('.year').forEach(el => el.textContent = new Date().getFullYear());
  applyThemeLabels();
  updateGoogleBtn();

  if (KIOSK) {
    document.body.classList.add('kiosk');
    document.title = 'Attendance · ' + church;
    $('#loginView').classList.add('hidden'); $('#adminView').classList.remove('hidden');
    nav('#adminView', 'attendance');
    $('#kioskConnectBtn').onclick = async () => {
      try { await DB.kioskConnect(); $('#kioskConnect').classList.add('hidden'); await run(refresh); } catch (e) { toast(e.message, true); }
    };
    if (DB.startKiosk()) run(refresh); else $('#kioskConnect').classList.remove('hidden');
    setTimeout(() => attName.focus(), 100);
  } else if (DB.restore()) {
    showAdmin(JSON.parse(localStorage.getItem('cp_user')));
    useCache();
    run(refresh);
  } else if (L.token) {
    lapi('me').then(d => { applyLeader(d); showLeader(); }).catch(() => {});
  }
})();
