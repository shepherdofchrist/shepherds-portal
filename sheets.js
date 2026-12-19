/* Ministry Portal — Admin data layer.
   The Super Admin connects with Google; the browser then reads/writes the Sheet directly (Sheets API),
   the same way as the MADEx site. Columns are read by POSITION, so keep them in this order:

   VISITORS INFORMATION   : NAME | ADDRESS | CONTACT NO. | FACEBOOK ACCOUNT | BIRTHDAY | AGE | GENDER | WHO INVITE? | DEPARTMENT | LEADER | DATE REGISTERED
   LEADER INFORMATION     : NAME | ADDRESS | CONTACT | BIRTHDAY | AGE | GENDER
   ACCOUNTS               : Name | User_Name | Password | Role
   LEADER DISCIPLES       : LEADER NAME | DISCIPLES 1 | DISCIPLES 2 | ...
   SERVICES ATTENDANCE    : DATE | VISITOR NAME | LEADER
   SMALL GROUP ATTENDANCE : DATE | LEADER | DISCIPLES 1 | DISCIPLES 2 | ...
*/
window.ChurchDB = (() => {
  'use strict';
  const C = window.CHURCH_CONFIG || {};
  const T = Object.assign({
    visitors: 'VISITORS INFORMATION',
    leaders: 'LEADER INFORMATION',
    accounts: 'ACCOUNTS',
    disciples: 'LEADER DISCIPLES',
    services: 'SERVICES ATTENDANCE',
    smallgroup: 'SMALL GROUP ATTENDANCE'
  }, C.tabs || {});
  const HEAD = {
    visitors: ['NAME', 'ADDRESS', 'CONTACT NO.', 'FACEBOOK ACCOUNT', 'BIRTHDAY', 'AGE', 'GENDER', 'WHO INVITE?', 'DEPARTMENT', 'LEADER', 'DATE REGISTERED'],
    leaders: ['NAME', 'ADDRESS', 'CONTACT', 'BIRTHDAY', 'AGE', 'GENDER'],
    accounts: ['Name', 'User_Name', 'Password', 'Role'],
    disciples: ['LEADER NAME', 'DISCIPLES 1', 'DISCIPLES 2', 'DISCIPLES 3', 'DISCIPLES 4'],
    services: ['DATE', 'VISITOR NAME', 'LEADER'],
    smallgroup: ['DATE', 'LEADER', 'DISCIPLES 1', 'DISCIPLES 2', 'DISCIPLES 3', 'DISCIPLES 4']
  };
  const VF = ['name', 'address', 'contact', 'facebook', 'birthday', 'age', 'gender', 'invitedBy', 'department', 'leader', 'registered'];
  const LF = ['name', 'address', 'contact', 'birthday', 'age', 'gender'];
  const AF = ['name', 'username', 'password', 'role'];
  const SF = ['date', 'name', 'leader'];
  const ALL = Object.keys(T);

  let token = '', expiresAt = 0, user = null, sheetIds = {};

  /* ---------------- helpers ---------------- */
  const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const up = v => clean(v).toUpperCase(); // registrations are saved in ALL CAPS
  const quote = name => "'" + name.replace(/'/g, "''") + "'";
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  function col(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function parseDate(b) {
    const s = clean(b); if (!s) return null;
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
    return isNaN(d) ? null : d;
  }
  function ageFrom(b) {
    const d = parseDate(b); if (!d) return '';
    const t = new Date(); let a = t.getFullYear() - d.getFullYear();
    if (t.getMonth() < d.getMonth() || (t.getMonth() === d.getMonth() && t.getDate() < d.getDate())) a--;
    return a >= 0 && a < 130 ? String(a) : '';
  }
  // "Maristela, Sean Lian" -> { last: 'Maristela', first: 'Sean Lian' }
  function splitName(n) {
    const s = clean(n), i = s.indexOf(',');
    if (i >= 0) return { last: clean(s.slice(0, i)), first: clean(s.slice(i + 1)) };
    const parts = s.split(' '); const last = parts.pop() || ''; return { last, first: parts.join(' ') };
  }
  const joinName = (last, first) => [clean(last), clean(first)].filter(Boolean).join(', ');
  // default account: username = lastname+firstname, password = Lastname + MMDDYYYY
  function defaultAccount(name, birthday) {
    const { last, first } = splitName(name);
    const username = (last + first).toLowerCase().replace(/[^a-z0-9]/g, '');
    const d = parseDate(birthday);
    const password = last.replace(/\s+/g, '') + (d ? pad(d.getMonth() + 1) + pad(d.getDate()) + d.getFullYear() : '1234');
    return { username, password };
  }

  /* ---------------- Google connect (Super Admin) ---------------- */
  function checkConfig() {
    if (!C.apiKey || C.apiKey.includes('PASTE_') || !C.clientId || C.clientId.includes('PASTE_') || !C.spreadsheetId || C.spreadsheetId.includes('PASTE_'))
      throw Error('Please fill in apiKey, clientId and spreadsheetId in config.js first.');
  }
  function connectGoogle() {
    checkConfig();
    if (!window.google?.accounts?.oauth2) throw Error('Google sign-in is still loading. Try again in a few seconds.');
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: C.clientId,
        scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
        error_callback: e => reject(Error(e?.message || 'Google sign-in was closed or blocked.')),
        callback: r => {
          if (r.error) return reject(Error(r.error_description || r.error));
          token = r.access_token;
          expiresAt = Date.now() + (Number(r.expires_in || 3600) - 60) * 1000;
          localStorage.setItem('cp_tok', JSON.stringify({ token, expiresAt }));
          if (localStorage.getItem('cp_kiosk')) shareKiosk();
          resolve();
        }
      });
      // Remembered account -> no account picker, the pop-up just flashes and closes
      const hint = localStorage.getItem('cp_hint') || '';
      client.requestAccessToken(hint ? { prompt: '', login_hint: hint } : { prompt: 'select_account' });
    });
  }
  function restore() {
    try {
      const s = JSON.parse(localStorage.getItem('cp_tok') || 'null');
      if (s && s.expiresAt > Date.now()) { token = s.token; expiresAt = s.expiresAt; }
      user = JSON.parse(localStorage.getItem('cp_user') || 'null');
    } catch (e) {}
    // Stay signed in: the admin stays in even after Google's 1-hour token ends; it is renewed quietly on the next tap.
    return !!(user && (token || savedHint()));
  }
  function expire() { token = ''; expiresAt = 0; localStorage.removeItem('cp_tok'); }
  const savedHint = () => localStorage.getItem('cp_hint') || '';
  function forget() { localStorage.removeItem('cp_hint'); }
  function disconnect() {
    if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
    token = ''; expiresAt = 0; user = null;
    localStorage.removeItem('cp_tok'); localStorage.removeItem('cp_user'); localStorage.removeItem('cp_kiosk');
  }
  // Attendance tab (kiosk): reuse the admin's Google connection, limited to attendance screens
  function startKiosk() {
    try {
      const k = JSON.parse(localStorage.getItem('cp_kiosk') || 'null');
      if (k && k.expiresAt > Date.now()) { token = k.token; expiresAt = k.expiresAt; user = { name: 'Attendance', role: 'Kiosk' }; return true; }
    } catch (e) {}
    return false;
  }
  function shareKiosk() { localStorage.setItem('cp_kiosk', JSON.stringify({ token, expiresAt })); }
  async function kioskConnect() { await connectGoogle(); shareKiosk(); user = { name: 'Attendance', role: 'Kiosk' }; }

  async function googleLogin() {
    await ensureTabs();
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + token } });
    const d = await res.json().catch(() => ({}));
    const allowed = (C.superAdmins || []).map(norm).filter(Boolean);
    if (allowed.length && !allowed.includes(norm(d.email))) throw Error((d.email || 'This account') + ' is not a Super Admin.');
    user = { name: d.given_name || d.name || d.email || 'Admin', email: d.email || '', role: 'Super Admin' };
    localStorage.setItem('cp_user', JSON.stringify(user));
    if (d.email) localStorage.setItem('cp_hint', d.email);
    return user;
  }

  /* ---------------- Stay signed in ----------------
     Google gives a website a key that lasts 1 hour. When it runs out we get a new one quietly
     (remembered account, no account picker). Browsers only allow that right after a tap, so if the
     page has just opened, the app shows a "Tap to refresh" bar instead of the login screen. */
  let renewing = null;
  function takeShared() { // another tab may already have a fresh key
    try {
      const s = JSON.parse(localStorage.getItem(user?.role === 'Kiosk' ? 'cp_kiosk' : 'cp_tok') || 'null');
      if (s && s.expiresAt > Date.now() + 30000) { token = s.token; expiresAt = s.expiresAt; return true; }
    } catch (e) {}
    return false;
  }
  async function ensureToken() {
    if (token && Date.now() < expiresAt) return;
    if (takeShared()) return;
    const fail = msg => { const e = Error(msg); e.expired = true; return e; };
    if (!savedHint()) throw fail('Google session ended. Please sign in again.');
    if (navigator.userActivation && !navigator.userActivation.isActive) throw fail('Tap to refresh your Google connection.');
    if (!renewing) renewing = connectGoogle().then(() => window.dispatchEvent(new Event('google-renewed'))).finally(() => { renewing = null; });
    try { await renewing; } catch (e) { throw fail('Tap to refresh your Google connection.'); }
  }
  // Any tap renews the key when it has ended or is about to (5 minutes early), so the admin never sees the login screen
  document.addEventListener('click', () => {
    if (user && user.role !== 'Kiosk' && savedHint() && !renewing && (!token || Date.now() > expiresAt - 5 * 60000)) {
      if (Date.now() >= expiresAt) token = '';
      ensureToken().catch(() => {});
    }
  }, true);

  /* ---------------- Sheets API ---------------- */
  async function call(path, opts = {}) {
    await ensureToken();
    const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(C.spreadsheetId) + path +
      (path.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(C.apiKey);
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) { const e = Error('Google session expired. Please sign in again.'); e.expired = true; throw e; }
      if (res.status === 404) throw Error('Sheet not found. Check spreadsheetId in config.js.');
      if (res.status === 403) throw Error('This Google account cannot open the CHURCH RECORDS Sheet.');
      throw Error(data.error?.message || 'Google Sheets request failed (' + res.status + ').');
    }
    return data;
  }
  async function loadSheetIds() {
    const d = await call('?fields=' + encodeURIComponent('sheets(properties(sheetId,title))'));
    sheetIds = {};
    (d.sheets || []).forEach(s => sheetIds[s.properties.title] = s.properties.sheetId);
  }
  async function ensureTabs() {
    await loadSheetIds();
    const missing = ALL.filter(k => sheetIds[T[k]] == null);
    if (!missing.length) return;
    await call(':batchUpdate', { method: 'POST', body: { requests: missing.map(k => ({ addSheet: { properties: { title: T[k] } } })) } });
    await call('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'RAW',
      data: missing.map(k => ({ range: quote(T[k]) + '!A1', values: [HEAD[k]] })) } });
    await loadSheetIds();
  }
  async function readRaw(keys) {
    const q = keys.map(k => 'ranges=' + encodeURIComponent(quote(T[k]))).join('&');
    const d = await call('/values:batchGet?valueRenderOption=FORMATTED_VALUE&' + q);
    const out = {};
    keys.forEach((k, i) => out[k] = d.valueRanges?.[i]?.values || []);
    return out;
  }
  const toObj = (fields, r, rowNo) => { const o = { _row: rowNo }; fields.forEach((f, i) => o[f] = clean(r[i])); return o; };
  const listOf = (fields, raw, key = 'name') => raw.slice(1).map((r, i) => toObj(fields, r, i + 2)).filter(o => o[key]);
  function groupRows(raw, withDate) { // LEADER DISCIPLES / SMALL GROUP ATTENDANCE
    const off = withDate ? 1 : 0;
    return raw.slice(1).map((r, i) => ({ _row: i + 2, date: withDate ? clean(r[0]) : undefined, leader: clean(r[off]),
      names: r.slice(off + 1).map(clean).filter(Boolean) })).filter(x => x.leader);
  }

  async function writeRow(key, rowNo, values) {
    return call('/values/' + encodeURIComponent(quote(T[key]) + '!A' + rowNo + ':' + col(values.length) + rowNo) + '?valueInputOption=RAW',
      { method: 'PUT', body: { values: [values] } });
  }
  async function appendRow(key, values) {
    return call('/values/' + encodeURIComponent(quote(T[key]) + '!A1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
      { method: 'POST', body: { values: [values] } });
  }
  async function deleteRows(key, rowNos) { // bottom-up so row numbers stay valid
    if (!rowNos.length) return;
    if (sheetIds[T[key]] == null) await loadSheetIds();
    const requests = [...new Set(rowNos)].sort((a, b) => b - a).map(r => ({ deleteDimension: {
      range: { sheetId: sheetIds[T[key]], dimension: 'ROWS', startIndex: r - 1, endIndex: r } } }));
    return call(':batchUpdate', { method: 'POST', body: { requests } });
  }
  async function ensureGroupHeaders(raw, count) {
    const head = raw[0] || [];
    if (head.length - 1 >= count) return;
    const h = [head[0] || 'LEADER NAME'];
    for (let i = 1; i <= count; i++) h.push(head[i] || ('DISCIPLES ' + i));
    await writeRow('disciples', 1, h);
  }

  /* ---------------- LEADER DISCIPLES ---------------- */
  async function setDisciple(person, leader, oldName) {
    const raw = (await readRaw(['disciples'])).disciples;
    const rows = groupRows(raw);
    const p = norm(person), o = norm(oldName || person);
    let maxLen = 0;
    for (const row of rows) {
      const before = row.names.length;
      const isTarget = leader && norm(row.leader) === norm(leader);
      if (isTarget && p === o && row.names.some(d => norm(d) === p)) { maxLen = Math.max(maxLen, before); continue; }
      const kept = row.names.filter(d => norm(d) !== p && norm(d) !== o);
      if (isTarget) kept.push(person);
      if (kept.length !== before || isTarget) await writeRow('disciples', row._row, [row.leader, ...kept, ...Array(Math.max(0, before - kept.length)).fill('')]);
      maxLen = Math.max(maxLen, kept.length);
    }
    if (leader && !rows.some(r => norm(r.leader) === norm(leader))) { await appendRow('disciples', [leader, person]); maxLen = Math.max(maxLen, 1); }
    await ensureGroupHeaders(raw, Math.max(4, maxLen));
  }

  /* ---------------- actions ---------------- */
  const ACTIONS = {
    async load() {
      const raw = await readRaw(ALL);
      return {
        visitors: listOf(VF, raw.visitors).map(v => Object.assign(v, { age: ageFrom(v.birthday) || v.age })),
        leaders: listOf(LF, raw.leaders).map(l => Object.assign(l, { age: ageFrom(l.birthday) || l.age })),
        accounts: listOf(AF, raw.accounts, 'username'),
        disciples: groupRows(raw.disciples),
        services: listOf(SF, raw.services),
        smallgroup: groupRows(raw.smallgroup, true)
      };
    },

    async saveVisitor({ visitor: v, originalName }) {
      const name = up(v.name);
      if (!name) throw Error('Name is required.');
      const rec = { name, address: up(v.address), contact: up(v.contact), facebook: up(v.facebook), birthday: clean(v.birthday),
        age: ageFrom(v.birthday) || clean(v.age), gender: up(v.gender), invitedBy: up(v.invitedBy), department: up(v.department), leader: clean(v.leader) };
      const rawV = (await readRaw(['visitors'])).visitors;
      const list = listOf(VF, rawV);
      const old = originalName ? list.find(x => norm(x.name) === norm(originalName)) : null;
      if (originalName && !old) throw Error('Record not found. It may have been changed in the Sheet.');
      rec.registered = old ? old.registered : today(); // column K: the day they registered
      const head = rawV[0] || [];
      if (!clean(head[VF.length - 1])) await writeRow('visitors', 1, HEAD.visitors.map((h, i) => clean(head[i]) || h));
      if (list.some(x => norm(x.name) === norm(name) && x !== old)) throw Error(name + ' is already registered.');
      const values = VF.map(f => rec[f]);
      if (old) await writeRow('visitors', old._row, values); else await appendRow('visitors', values);
      if (!old || norm(old.leader) !== norm(rec.leader) || norm(old.name) !== norm(name)) await setDisciple(name, rec.leader, old?.name);
      return { name, message: name + (old ? ' updated' : ' registered') };
    },

    async deleteVisitor({ name }) {
      const v = listOf(VF, (await readRaw(['visitors'])).visitors).find(x => norm(x.name) === norm(name));
      if (!v) throw Error('Record not found.');
      await deleteRows('visitors', [v._row]);
      await setDisciple(v.name, '');
      return { message: v.name + ' removed' };
    },

    async saveLeader({ leader: l, originalName }) {
      const name = up(l.name);
      if (!name) throw Error('Leader name is required.');
      const rec = { name, address: up(l.address), contact: up(l.contact), birthday: clean(l.birthday), age: ageFrom(l.birthday) || clean(l.age), gender: up(l.gender) };
      const raw = await readRaw(['leaders', 'visitors', 'disciples', 'accounts']);
      const list = listOf(LF, raw.leaders);
      const old = originalName ? list.find(x => norm(x.name) === norm(originalName)) : null;
      if (list.some(x => norm(x.name) === norm(name) && x !== old)) throw Error(name + ' is already a leader.');
      await (old ? writeRow('leaders', old._row, LF.map(f => rec[f])) : appendRow('leaders', LF.map(f => rec[f])));

      const accounts = listOf(AF, raw.accounts, 'username');
      const acc = accounts.find(a => norm(a.name) === norm(old?.name || name));
      let created = null;
      if (!acc) { // new leader -> create their account
        const d = defaultAccount(name, rec.birthday);
        let u = d.username || 'leader', n = 1;
        while (accounts.some(a => norm(a.username) === u)) u = d.username + (++n);
        created = { username: u, password: d.password };
        await appendRow('accounts', [name, created.username, created.password, 'Leader']);
      } else if (old && norm(old.name) !== norm(name)) {
        await writeRow('accounts', acc._row, [name, acc.username, acc.password, acc.role || 'Leader']);
      }
      const drows = groupRows(raw.disciples);
      if (old && norm(old.name) !== norm(name)) { // renamed: update other tabs
        for (const v of listOf(VF, raw.visitors).filter(v => norm(v.leader) === norm(old.name))) await writeRow('visitors', v._row, VF.map(f => f === 'leader' ? name : v[f]));
        const d = drows.find(d => norm(d.leader) === norm(old.name));
        if (d) await writeRow('disciples', d._row, [name]);
      } else if (!old && !drows.some(d => norm(d.leader) === norm(name))) await appendRow('disciples', [name]);
      return { name, account: created, message: name + ' saved' };
    },

    async deleteLeader({ name }) {
      const raw = await readRaw(['leaders', 'visitors', 'disciples', 'accounts']);
      const l = listOf(LF, raw.leaders).find(x => norm(x.name) === norm(name));
      if (!l) throw Error('Leader not found.');
      for (const v of listOf(VF, raw.visitors).filter(v => norm(v.leader) === norm(name))) await writeRow('visitors', v._row, VF.map(f => f === 'leader' ? '' : v[f]));
      await deleteRows('accounts', listOf(AF, raw.accounts, 'username').filter(a => norm(a.name) === norm(name)).map(a => a._row));
      await deleteRows('disciples', groupRows(raw.disciples).filter(d => norm(d.leader) === norm(name)).map(d => d._row));
      await deleteRows('leaders', [l._row]);
      return { message: name + ' removed' };
    },

    async resetAccount({ name }) {
      const raw = await readRaw(['accounts', 'leaders']);
      const acc = listOf(AF, raw.accounts, 'username').find(a => norm(a.name) === norm(name));
      if (!acc) throw Error('No account found.');
      const l = listOf(LF, raw.leaders).find(x => norm(x.name) === norm(name));
      const d = defaultAccount(name, l?.birthday);
      await writeRow('accounts', acc._row, [acc.name, d.username, d.password, acc.role || 'Leader']);
      return { message: 'Reset to ' + d.username + ' / ' + d.password };
    },

    async assignLeader({ person, leader }) {
      const raw = await readRaw(['visitors', 'leaders']);
      const v = listOf(VF, raw.visitors).find(x => norm(x.name) === norm(person));
      if (!v) throw Error('Pick a registered name.');
      leader = clean(leader);
      if (leader && !listOf(LF, raw.leaders).some(l => norm(l.name) === norm(leader))) throw Error('Pick a leader from the list.');
      await writeRow('visitors', v._row, VF.map(f => f === 'leader' ? leader : v[f]));
      await setDisciple(v.name, leader);
      return { message: v.name + ' → ' + (leader || 'no leader') };
    },

    async checkIn({ name, date }) {
      date = clean(date) || today();
      const raw = await readRaw(['visitors', 'leaders', 'services']);
      const v = listOf(VF, raw.visitors).find(x => norm(x.name) === norm(name));
      const l = v ? null : listOf(LF, raw.leaders).find(x => norm(x.name) === norm(name));
      if (!v && !l) throw Error('Not registered yet.');
      const person = v || l;
      if (listOf(SF, raw.services).some(a => a.date === date && norm(a.name) === norm(person.name))) throw Error(person.name + ' is already present.');
      await appendRow('services', [date, person.name, v ? v.leader : '(Leader)']);
      return { message: person.name + ' — present' };
    },

    async removeCheckIn({ name, date }) {
      const a = listOf(SF, (await readRaw(['services'])).services).find(a => a.date === date && norm(a.name) === norm(name));
      if (a) await deleteRows('services', [a._row]);
      return { message: name + ' removed' };
    }
  };

  const KIOSK_OK = ['load', 'checkIn', 'saveVisitor', 'removeCheckIn'];
  async function run(action, data) {
    if (user && user.role === 'Kiosk' && !KIOSK_OK.includes(action)) throw Error('Not allowed here.');
    if (!user) throw Object.assign(Error('Please sign in.'), { expired: true });
    return ACTIONS[action](data || {});
  }

  return { expire, savedHint, forget, connectGoogle, googleLogin, startKiosk, shareKiosk, kioskConnect, restore, disconnect, run, checkConfig, ageFrom, splitName, joinName, defaultAccount, today, parseDate,
    hasGoogle: () => !!token && Date.now() < expiresAt, ensureToken };
})();
