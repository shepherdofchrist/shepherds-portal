/**
 * MINISTRY PORTAL — Leader helper (Google Apps Script)
 *
 * The website stays on GitHub. This small helper only lets LEADERS (username + password,
 * no Gmail) see their disciples, save small group attendance, and change their login.
 * The Super Admin still uses "Continue with Google" and does not need this.
 *
 * Install once (5 minutes): see SETUP-GUIDE.md, "Leader helper".
 */

// Tab names in CHURCH RECORDS (change only if you rename a tab)
const TAB_ACCOUNTS   = 'ACCOUNTS';               // Name | User_Name | Password | Role
const TAB_DISCIPLES  = 'LEADER DISCIPLES';       // LEADER NAME | DISCIPLES 1 | ...
const TAB_SMALLGROUP = 'SMALL GROUP ATTENDANCE'; // DATE | LEADER | DISCIPLES 1 | ...
const SESSION_HOURS = 8;

function doGet() { return out_({ ok: true, message: 'Leader helper is running.' }); }

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (req.action === 'login') return out_(login_(req));
    const me = session_(req.token);
    if (!me) return out_({ ok: false, expired: true, error: 'Session expired. Please sign in again.' });
    if (req.action === 'me') return out_(me_(me));
    if (req.action === 'saveAttendance') return out_(locked_(() => saveAttendance_(me, req)));
    if (req.action === 'changeAccount') return out_(locked_(() => changeAccount_(me, req, req.token)));
    if (req.action === 'logout') { CacheService.getScriptCache().remove('s_' + req.token); return out_({ ok: true }); }
    return out_({ ok: false, error: 'Unknown action.' });
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------- login ---------- */
function login_(req) {
  const u = norm_(req.username), cache = CacheService.getScriptCache(), key = 'try_' + u;
  const tries = Number(cache.get(key) || 0);
  if (tries >= 6) return { ok: false, error: 'Too many tries. Wait 10 minutes.' };
  const acc = accounts_().find(a => norm_(a.username) === u && a.password === String(req.password || ''));
  if (!acc) { cache.put(key, String(tries + 1), 600); return { ok: false, error: 'Wrong username or password.' }; }
  cache.remove(key);
  const token = Utilities.getUuid() + Utilities.getUuid();
  const me = { name: acc.name, username: acc.username, role: acc.role || 'Leader' };
  cache.put('s_' + token, JSON.stringify(me), SESSION_HOURS * 3600);
  return Object.assign({ ok: true, token: token }, me_(me));
}

function session_(token) {
  if (!token) return null;
  const raw = CacheService.getScriptCache().get('s_' + token);
  return raw ? JSON.parse(raw) : null;
}

/* ---------- leader data ---------- */
function me_(me) {
  const d = values_(TAB_DISCIPLES).slice(1).find(r => norm_(r[0]) === norm_(me.name));
  const disciples = d ? d.slice(1).map(clean_).filter(String) : [];
  const history = values_(TAB_SMALLGROUP).slice(1)
    .filter(r => norm_(r[1]) === norm_(me.name))
    .map(r => ({ date: clean_(r[0]), present: r.slice(2).map(clean_).filter(String) }))
    .slice(-30).reverse();
  return { ok: true, user: me, disciples: disciples, history: history };
}

function saveAttendance_(me, req) {
  const date = clean_(req.date) || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const mine = me_(me).disciples.map(norm_);
  const present = (req.present || []).map(clean_).filter(n => mine.indexOf(norm_(n)) >= 0);
  const sh = sheet_(TAB_SMALLGROUP);
  const vals = sh.getDataRange().getDisplayValues();
  let rowNo = 0;
  for (let i = 1; i < vals.length; i++) if (clean_(vals[i][0]) === date && norm_(vals[i][1]) === norm_(me.name)) { rowNo = i + 1; break; }
  const width = Math.max(present.length + 2, rowNo ? vals[rowNo - 1].length : 0);
  const row = [date, me.name].concat(present);
  while (row.length < width) row.push('');
  // keep header wide enough: DISCIPLES 1..n
  const head = vals[0] || [];
  if (head.length < present.length + 2) {
    const h = [head[0] || 'DATE', head[1] || 'LEADER'];
    for (let i = 1; i <= present.length; i++) h.push(head[i + 1] || ('DISCIPLES ' + i));
    sh.getRange(1, 1, 1, h.length).setValues([h]);
  }
  if (rowNo) sh.getRange(rowNo, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  return { ok: true, message: present.length + ' present on ' + date };
}

function changeAccount_(me, req, token) {
  const sh = sheet_(TAB_ACCOUNTS), vals = sh.getDataRange().getDisplayValues();
  const i = vals.findIndex((r, k) => k > 0 && norm_(r[1]) === norm_(me.username));
  if (i < 1) throw Error('Account not found.');
  if (String(req.currentPassword || '') !== vals[i][2]) throw Error('Current password is wrong.');
  const newUser = clean_(req.newUsername || vals[i][1]).replace(/\s+/g, '');
  const newPass = String(req.newPassword || vals[i][2]);
  if (newUser.length < 3) throw Error('Username is too short.');
  if (newPass.length < 6) throw Error('Password must be at least 6 characters.');
  if (vals.some((r, k) => k > 0 && k !== i && norm_(r[1]) === norm_(newUser))) throw Error('That username is taken.');
  sh.getRange(i + 1, 2, 1, 2).setNumberFormat('@').setValues([[newUser, newPass]]);
  me.username = newUser;
  CacheService.getScriptCache().put('s_' + token, JSON.stringify(me), SESSION_HOURS * 3600);
  return { ok: true, message: 'Login updated', user: me };
}

/* ---------- helpers ---------- */
function accounts_() {
  return values_(TAB_ACCOUNTS).slice(1).filter(r => clean_(r[1]))
    .map(r => ({ name: clean_(r[0]), username: clean_(r[1]), password: String(r[2]), role: clean_(r[3]) }));
}
function sheet_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw Error('Tab "' + name + '" is missing.');
  return sh;
}
function values_(name) { return sheet_(name).getDataRange().getDisplayValues(); }
function locked_(fn) { const l = LockService.getScriptLock(); l.waitLock(20000); try { return fn(); } finally { l.releaseLock(); } }
function clean_(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
function norm_(v) { return clean_(v).toLowerCase(); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
