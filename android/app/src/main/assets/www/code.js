// Generated from Code.gs: the same logic as the Google Sheet, run on the phone.
window.GAS = (function (SpreadsheetApp, Utilities, Session, LockService, PropertiesService, MailApp, CalendarApp, ScriptApp, HtmlService, ContentService) {
/**
 * LIFE OS: Google Apps Script backend
 * Data lives in the tabs of this spreadsheet. The web app (Index.html) reads and writes them.
 * Run setup() once from the editor to authorize, create tabs and install the timed triggers.
 */

const TZ = 'Asia/Riyadh';
const SCHEMA = {
  Habits:   ['id', 'name', 'icon', 'active', 'order', 'created', 'ended'],
  HabitLog: ['date', 'habitId', 'done'],
  Mood:     ['date', 'mood', 'motivation', 'satisfaction', 'note'],
  Tasks:    ['id', 'date', 'title', 'status', 'time', 'notes', 'goalId', 'rolledFrom', 'eventId', 'created'],
  Money:    ['id', 'date', 'description', 'type', 'category', 'amount', 'party', 'notes'],
  Budgets:  ['cycle', 'category', 'monthly'],
  BudgetMoves: ['date', 'cycle', 'from', 'to', 'amount', 'note'],
  BudgetLimits: ['cycle', 'limit'],
  Goals:    ['id', 'month', 'title', 'type', 'target', 'current', 'unit', 'done', 'notes'],
  Settings: ['key', 'value'],
};
// Columns that must stay plain text. Google Sheets turns "2026-11-03" and "2026-11" into dates
// on its own, so these are forced to text format and normalized again when read.
const DATE_COLS = { HabitLog: ['date'], Mood: ['date'], Tasks: ['date', 'rolledFrom', 'created'], Money: ['date'], Habits: ['created', 'ended'], BudgetMoves: ['date'] };
const MONTH_COLS = { Goals: ['month'], Budgets: ['cycle'], BudgetMoves: ['cycle'], BudgetLimits: ['cycle'] };
const DEFAULT_SETTINGS = {
  currency: 'SAR', weekStart: 0, email: '', morningEmail: true, eveningEmail: true, weeklyEmail: true,
  monthlyEmail: true, budgetAlerts: true, calendarEvents: true, eventReminderMinutes: 15,
  cycleStartDay: 27,   // salary day: a money month runs from the 27th to the 26th
  budgetLimit: '',     // (old, single limit for every month; now each money month has its own row in BudgetLimits)
  lockedCycles: '',    // money months whose budget split has been confirmed
  closedThrough: '',   // every day up to and including this date is closed
};

/* ============================== WEB APP ============================== */

function doGet(e) {
  // The phone app needs an "Anyone" deployment for its API (doPost). This page must stay private:
  // anonymous visitors (no Google account) get nothing unless they pass the app key.
  const viewer = Session.getActiveUser().getEmail();
  const key = PropertiesService.getScriptProperties().getProperty('APP_KEY');
  if (!viewer && !(key && e && e.parameter && e.parameter.key === key)) return HtmlService.createHtmlOutput('Not found');
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Life OS')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .addMetaTag('apple-mobile-web-app-capable', 'yes')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🧭 Life OS')
    .addItem('Open the app link', 'showAppLink')
    .addItem('Rebuild Month / Week views now', 'rebuildViews')
    .addItem('Send me a test morning email', 'morningJob')
    .addSeparator()
    .addItem('Run setup again (repairs tabs & triggers)', 'setup')
    .addToUi();
}

function showAppLink() {
  const url = ScriptApp.getService().getUrl();
  const html = url
    ? `<p>Your app:</p><p><a href="${url}" target="_blank">${url}</a></p><p>Open it on your phone and use "Add to Home screen".</p>`
    : '<p>Not deployed yet. In the Apps Script editor: Deploy → New deployment → Web app.</p>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(420).setHeight(160), 'Life OS');
}

/** Everything the app needs, in one call. */
function getAll() {
  try { ensureCycleBudgets_(cycleOf_(today_(), cycleStartDay_(getSettings_()))); } catch (e) { console.warn('budgets', e); }
  return {
    today: today_(),
    settings: getSettings_(),
    budgetmoves: read_('BudgetMoves'),
    budgetlimits: safeRead_('BudgetLimits'),
    habits: read_('Habits').sort((a, b) => (+a.order || 0) - (+b.order || 0)),
    habitlog: read_('HabitLog'),
    mood: read_('Mood'),
    tasks: read_('Tasks'),
    money: read_('Money'),
    budgets: read_('Budgets'),
    goals: read_('Goals'),
    appUrl: ScriptApp.getService().getUrl() || '',
  };
}

/* ---------- habits ---------- */
function setHabit(date, habitId, done) {
  return withLock_(() => {
    assertOpen_(date);
    const sh = sheet_('HabitLog');
    const data = sh.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (normDate_(data[i][0]) === date && String(data[i][1]) === habitId) {
        sh.getRange(i + 1, 3).setValue(!!done);
        return true;
      }
    }
    append_('HabitLog', { date, habitId, done: !!done });
    return true;
  });
}

function saveHabit(h) {
  return withLock_(() => {
    const all = read_('Habits');
    if (!h.id || !all.some(x => x.id === h.id)) {
      h.id = h.id || uid_();
      h.created = today_();
      h.order = +h.order || (all.length ? Math.max(...all.map(x => +x.order || 0)) + 1 : 1);
      if (h.active === undefined) h.active = true;
      append_('Habits', h);
    } else update_('Habits', 'id', h.id, h);
    return h;
  });
}

function reorderHabits(ids) {
  return withLock_(() => { ids.forEach((id, i) => update_('Habits', 'id', id, { order: i + 1 })); return true; });
}

/* ---------- mood ---------- */
function saveMood(m) {
  return withLock_(() => {
    assertOpen_(m.date);
    if (!update_('Mood', 'date', m.date, m)) append_('Mood', m);
    return m;
  });
}

/* ---------- tasks ---------- */
function saveTask(t) {
  return withLock_(() => {
    const s = getSettings_();
    let old = t.id ? read_('Tasks').find(x => x.id === t.id) || null : null;
    const isNew = !old; // the phone app creates tasks with its own id
    if (isNew) {
      assertOpen_(t.date);
      t.id = t.id || uid_();
      t.created = t.created || today_();
      t.status = t.status || 'open';
    } else {
      assertOpen_(old.date);
      t = Object.assign({}, old, t);
      assertOpen_(t.date);
    }
    if (s.calendarEvents) t.eventId = syncEvent_(t, old, s) || '';
    if (isNew) append_('Tasks', t); else update_('Tasks', 'id', t.id, t);
    return t;
  });
}

function deleteTask(id) {
  return withLock_(() => {
    const t = read_('Tasks').find(x => x.id === id);
    if (t) assertOpen_(t.date);
    if (t && t.eventId) deleteEvent_(t.eventId);
    return remove_('Tasks', 'id', id);
  });
}

/* ---------- money ---------- */
function saveMoney(m) {
  return withLock_(() => {
    m.amount = Math.round(Number(m.amount) * 100) / 100;
    if (!m.id || !update_('Money', 'id', m.id, m)) { m.id = m.id || uid_(); append_('Money', m); }
    let alert = null;
    if (isSpend_(m)) alert = checkBudget_(m.category, m.date);
    return { item: m, alert };
  });
}
function deleteMoney(id) { return withLock_(() => remove_('Money', 'id', id)); }

/* ---------- budgets (each money month: its own fixed limit, split between categories) ---------- */

/** The fixed limit of one money month (0 if not set yet). */
function limitFor_(cycle) {
  const r = safeRead_('BudgetLimits').find(x => x.cycle === cycle);
  return r ? +r.limit || 0 : 0;
}

/** Sets a money month's limit. Only once per month: afterwards it can only be changed in the BudgetLimits tab. */
function setBudgetLimit(cycle, amount) {
  return withLock_(() => {
    cycle = normMonth_(cycle);
    if (!/^\d{4}-\d{2}$/.test(cycle)) throw new Error('Unknown money month.');
    if (limitFor_(cycle) > 0) throw new Error('This month\'s limit is fixed. It can only be changed in the BudgetLimits tab of the sheet.');
    amount = Math.round(Number(amount));
    if (!(amount > 0)) throw new Error('Enter a positive limit.');
    append_('BudgetLimits', { cycle, limit: amount });
    return { cycle, limit: amount };
  });
}

/** Replaces the whole split of a money month (only before it is confirmed). items: [{category, monthly}] */
function saveBudgetPlan(cycle, items, confirm) {
  return withLock_(() => {
    const s = getSettings_();
    const limit = limitFor_(cycle);
    if (!(limit > 0)) throw new Error('Set this month\'s budget limit first.');
    if (lockedList_(s).indexOf(cycle) >= 0) throw new Error('This month\'s budget is already confirmed. Use “Move money” to change it.');
    items = items.filter(i => i.category && +i.monthly > 0).map(i => ({ cycle, category: String(i.category).trim(), monthly: Math.round(+i.monthly * 100) / 100 }));
    const total = items.reduce((a, i) => a + i.monthly, 0);
    if (total > limit + 0.001) throw new Error(`The split (${total}) is over your limit (${limit}).`);
    deleteWhere_('Budgets', r => normMonth_(r.cycle) === cycle);
    items.forEach(i => append_('Budgets', i));
    if (confirm) saveSettings({ lockedCycles: lockedList_(s).concat([cycle]).join(',') });
    return { budgets: read_('Budgets'), settings: getSettings_() };
  });
}

/** Moves money between two categories (or the unallocated pool, written as '') inside a confirmed month. */
function moveBudget(cycle, from, to, amount, note) {
  return withLock_(() => {
    const limit = limitFor_(cycle);
    if (!(limit > 0)) throw new Error('Set this month\'s budget limit first.');
    amount = Math.round(+amount * 100) / 100;
    if (!(amount > 0)) throw new Error('Enter an amount to move.');
    if (from === to) throw new Error('Pick two different categories.');
    const rows = read_('Budgets').filter(b => b.cycle === cycle);
    const get = c => rows.find(b => b.category === c);
    const allocated = rows.reduce((a, b) => a + (+b.monthly || 0), 0);
    const available = from ? (get(from) ? +get(from).monthly : 0) : limit - allocated;
    if (amount > available + 0.001) throw new Error(`${from || 'Unallocated'} only has ${round2_(available)} left to move.`);
    const set = (c, v) => {
      const ex = get(c);
      if (ex) updateWhere_('Budgets', r => normMonth_(r.cycle) === cycle && r.category === c, { monthly: round2_(v) });
      else append_('Budgets', { cycle, category: c, monthly: round2_(v) });
    };
    if (from) set(from, available - amount);
    if (to) set(to, (get(to) ? +get(to).monthly : 0) + amount);
    append_('BudgetMoves', { date: today_(), cycle, from: from || '(unallocated)', to: to || '(unallocated)', amount, note: note || '' });
    return { budgets: read_('Budgets'), budgetmoves: read_('BudgetMoves') };
  });
}

/** Makes sure the money month has a budget split: copies the latest earlier month's split (unconfirmed). */
function ensureCycleBudgets_(cycle) {
  const all = read_('Budgets');
  if (all.some(b => b.cycle === cycle)) return false;
  const earlier = all.map(b => b.cycle).filter(c => c && c < cycle).sort();
  const src = earlier.length ? earlier[earlier.length - 1] : null;
  if (!src) return false;
  withLock_(() => all.filter(b => b.cycle === src).forEach(b => append_('Budgets', { cycle, category: b.category, monthly: b.monthly })));
  return true;
}

/* ---------- goals ---------- */
function saveGoal(g) {
  return withLock_(() => {
    if (g.month) g.month = normMonth_(g.month);
    if (!g.id || !update_('Goals', 'id', g.id, g)) { g.id = g.id || uid_(); g.month = g.month || today_().slice(0, 7); append_('Goals', g); }
    return g;
  });
}

/* ---------- close day ---------- */

/** Closes the oldest open day (must have ended). Its open tasks move to the next day. */
function closeDay(date) {
  return withLock_(() => {
    const s = getSettings_();
    const t = today_();
    const next = s.closedThrough ? addDays_(s.closedThrough, 1) : date;
    if (date >= t) throw new Error('You can only close a day after midnight, once it has ended.');
    if (date !== next) throw new Error(`Close ${next} first. Days are closed in order.`);
    const tomorrow = addDays_(date, 1);
    let moved = 0;
    read_('Tasks').filter(x => x.date === date && x.status === 'open').forEach(x => {
      update_('Tasks', 'id', x.id, { status: 'rolled' });
      append_('Tasks', Object.assign({}, x, { id: detId_(x.id + '|' + tomorrow), date: tomorrow, status: 'open', rolledFrom: x.rolledFrom || x.date, eventId: '', created: t }));
      moved++;
    });
    saveSettings({ closedThrough: date });
    return { closedThrough: date, moved };
  });
}
function assertOpen_(date) {
  const ct = getSettings_().closedThrough;
  if (ct && date && date <= ct) throw new Error(`${date} is closed 🔒`);
}
function deleteGoal(id) { return withLock_(() => remove_('Goals', 'id', id)); }

/* ---------- settings ---------- */
function saveSettings(obj) {
  return withLock_(() => {
    Object.keys(obj).forEach(k => {
      if (!update_('Settings', 'key', k, { key: k, value: obj[k] })) append_('Settings', { key: k, value: obj[k] });
    });
    return getSettings_();
  });
}

/* ============================== PHONE APP API ============================== */
// The Android app keeps its own offline copy and sends its changes here.
// It authenticates with a private key (Script Properties → APP_KEY), so no Google login is needed.
const API_FNS_ = ['setHabit', 'saveHabit', 'reorderHabits', 'saveMood', 'saveTask', 'deleteTask', 'saveMoney', 'deleteMoney',
  'setBudgetLimit', 'saveBudgetPlan', 'moveBudget', 'saveGoal', 'deleteGoal', 'saveSettings', 'closeDay'];

function doPost(e) {
  const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'Bad request' }); }
  const key = PropertiesService.getScriptProperties().getProperty('APP_KEY');
  if (!key || req.key !== key) return out({ ok: false, error: 'Wrong app key' });
  const fns = { setHabit, saveHabit, reorderHabits, saveMood, saveTask, deleteTask, saveMoney, deleteMoney,
    setBudgetLimit, saveBudgetPlan, moveBudget, saveGoal, deleteGoal, saveSettings, closeDay };
  const results = (req.ops || []).map(op => {
    if (API_FNS_.indexOf(op.fn) < 0) return { id: op.id, ok: false, error: 'Unknown action ' + op.fn };
    try { return { id: op.id, ok: true, value: fns[op.fn].apply(null, op.args || []) }; }
    catch (err) { return { id: op.id, ok: false, error: err.message }; }
  });
  return out({ ok: true, results, data: req.pull === false ? null : getAll(), serverTime: new Date().toISOString() });
}

/** Run once: creates the private key the phone app uses. Copy it from the log / dialog into the app. */
function createAppKey() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('APP_KEY');
  if (!key) { key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); props.setProperty('APP_KEY', key); }
  console.log('App key: ' + key);
  return key;
}

/** Deterministic id, so the phone and the sheet create the same id for the same carried-over task. */
function detId_(s) {
  let h1 = 0x811c9dc5, h2 = 0;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = (Math.imul(h2, 31) + c) >>> 0; }
  return (h1.toString(16).padStart(8, '0').slice(0, 4) + h2.toString(16).padStart(8, '0').slice(-4));
}

/* ============================== SETUP & TRIGGERS ============================== */

function setup() {
  step_('1/4 tabs & formats', setupTabs_);
  step_('2/4 settings', setupSettings_);
  step_('3/4 timed triggers', setupTriggers_);
  step_('4/4 month & week views', rebuildViews);
  console.log('✅ Setup complete. Next: Deploy → New deployment → Web app.');
  return 'Setup complete';
}

/** Runs one setup step, retrying Google's temporary "server error" up to 3 times, and logs which step fails. */
function step_(name, fn) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { fn(); console.log('✓ ' + name); return; }
    catch (e) {
      console.warn(`✗ ${name} (attempt ${attempt}): ${e.message}`);
      if (attempt === 3) throw new Error(`Setup step "${name}" failed: ${e.message}`);
      Utilities.sleep(3000 * attempt);
    }
  }
}

function setupTabs_() {
  const ss = SpreadsheetApp.getActive();
  try { ss.setSpreadsheetTimeZone(TZ); } catch (e) { console.warn('Could not set the sheet time zone (set it in File → Settings): ' + e.message); }
  Object.keys(SCHEMA).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.appendRow(SCHEMA[name]); }
    else {
      const have = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
      SCHEMA[name].forEach(col => { if (have.indexOf(col) < 0) sh.getRange(1, sh.getLastColumn() + 1).setValue(col); });
    }
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#1f2937').setFontColor('#ffffff');
    const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    (DATE_COLS[name] || []).concat(MONTH_COLS[name] || []).forEach(c => {
      const idx = head.indexOf(c) + 1;
      if (idx > 0) sh.getRange(1, idx, sh.getMaxRows(), 1).setNumberFormat('@');
    });
  });
  // Repair month cells that Sheets already turned into dates (the "disappearing goals" bug)
  Object.keys(MONTH_COLS).forEach(name => {
    const sh = ss.getSheetByName(name);
    const head = headers_(sh);
    MONTH_COLS[name].forEach(c => {
      const idx = head.indexOf(c) + 1;
      if (sh.getLastRow() < 2 || idx < 1) return;
      const rng = sh.getRange(2, idx, sh.getLastRow() - 1, 1);
      rng.setValues(rng.getValues().map(r => [normMonth_(r[0])]));
    });
  });
}

function setupSettings_() {
  const s = getSettings_();
  const fill = {};
  Object.keys(DEFAULT_SETTINGS).forEach(k => { if (s[k] === undefined || s[k] === '') fill[k] = DEFAULT_SETTINGS[k]; });
  if (!s.email) fill.email = Session.getEffectiveUser().getEmail();
  // First run of this version: days up to the day before yesterday count as closed, so yesterday can be closed by hand
  if (!s.closedThrough) fill.closedThrough = addDays_(today_(), -2);
  if (Object.keys(fill).length) saveSettings(fill);
  // Old budgets (one list for every month) become the current money month's split
  const cyc = cycleOf_(today_(), cycleStartDay_(getSettings_()));
  updateWhere_('Budgets', r => !r.cycle, { cycle: cyc }, true);
  // Old single limit → belongs to the months that were already budgeted before now (and to this month only if its split was already confirmed)
  const s2 = getSettings_();
  if (+s2.budgetLimit > 0 && !safeRead_('BudgetLimits').length) {
    const locked = lockedList_(s2);
    const months = [...new Set(read_('Budgets').map(b => b.cycle).filter(c => c && (c < cyc || locked.indexOf(c) >= 0)))];
    months.forEach(c => append_('BudgetLimits', { cycle: c, limit: +s2.budgetLimit }));
    saveSettings({ budgetLimit: '' });
    console.log(`Moved the old limit (${s2.budgetLimit}) to: ${months.join(', ') || 'no month'}`);
  }
}

/** Times use the project time zone (Asia/Riyadh, from appsscript.json). */
function setupTriggers_() {
  const ours = ['nightlyJob', 'morningJob', 'eveningJob', 'weeklyJob'];
  ScriptApp.getProjectTriggers().forEach(t => { if (ours.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('nightlyJob').timeBased().everyDays(1).atHour(0).nearMinute(15).create();
  ScriptApp.newTrigger('morningJob').timeBased().everyDays(1).atHour(7).nearMinute(0).create();
  ScriptApp.newTrigger('eveningJob').timeBased().everyDays(1).atHour(21).nearMinute(30).create();
  ScriptApp.newTrigger('weeklyJob').timeBased().onWeekDay(ScriptApp.WeekDay.THURSDAY).atHour(22).create();
}

/** 00:15 every night: carry goals into a new month, start a new money month's budget, refresh views.
 *  Unfinished tasks are NOT moved here anymore. They move when you tap "Close day". */
function nightlyJob() {
  const t = today_();
  if (t.slice(8) === '01') carryOverGoals_(prevMonth_(t.slice(0, 7)), t.slice(0, 7));
  ensureCycleBudgets_(cycleOf_(t, cycleStartDay_(getSettings_())));
  rebuildViews();
}

function carryOverGoals_(fromMonth, toMonth) {
  withLock_(() => {
    const goals = read_('Goals');
    const existing = goals.filter(g => g.month === toMonth).map(g => g.title);
    goals.filter(g => g.month === fromMonth && !truthy_(g.done) && existing.indexOf(g.title) < 0).forEach(g => {
      append_('Goals', Object.assign({}, g, { id: uid_(), month: toMonth, notes: (g.notes ? g.notes + ' ' : '') + '(carried over)' }));
    });
  });
}

/* ============================== EMAILS ============================== */

function morningJob() {
  const s = getSettings_();
  const t = today_();
  const d = getAll();
  if (s.morningEmail) {
    const y = addDays_(t, -1);
    const sy = dayScore_(d, y);
    const tasks = d.tasks.filter(x => x.date === t && x.status !== 'dropped');
    const goals = d.goals.filter(g => g.month === t.slice(0, 7) && !truthy_(g.done));
    const wk = weekRange_(t, +s.weekStart || 0);
    const spentWeek = sum_(d.money.filter(m => isSpend_(m) && m.date >= wk[0] && m.date <= t), 'amount');
    let html = header_(`Good morning ☀️, ${fmtLong_(t)}`);
    if (!s.closedThrough || s.closedThrough < y) {
      const waiting = d.tasks.filter(x => x.date === y && x.status === 'open').length;
      html += `<p style="background:#fdf1dc;color:#7a4500;padding:10px 12px;border-radius:8px">🔒 Yesterday isn't closed yet${waiting ? ` (${waiting} open task${waiting === 1 ? '' : 's'} waiting)` : ''}. Open the app, finish ticking it, then tap <b>Close day</b>.</p>`;
    }
    html += `<p>Yesterday's score: <b>${pct_(sy.total)}</b> (habits ${pct_(sy.habits)} · tasks ${sy.tasksTotal ? pct_(sy.tasks) : 'n/a'})</p>`;
    html += section_('Today\'s tasks', tasks.length
      ? '<ul>' + tasks.sort((a, b) => (a.time || '99').localeCompare(b.time || '99')).map(x => `<li>${x.time ? '<b>' + x.time + '</b> ' : ''}${esc_(x.title)}${x.rolledFrom ? ' <span style="color:#b45309">(carried from ' + x.rolledFrom.slice(5) + ')</span>' : ''}</li>`).join('') + '</ul>'
      : '<p>No tasks planned yet. Open the app and plan your day.</p>');
    if (goals.length) html += section_('This month\'s goals', '<ul>' + goals.map(g => `<li>${esc_(g.title)}${g.type === 'progress' ? ` (${g.current || 0}/${g.target} ${g.unit || ''})` : ''}</li>`).join('') + '</ul>');
    html += `<p>Spent this week so far: <b>${money_(spentWeek, s)}</b></p>`;
    html += footer_(d.appUrl);
    mail_(s, `☀️ Today: ${tasks.length} task${tasks.length === 1 ? '' : 's'} · yesterday ${pct_(sy.total)}`, html);
  }
  if (s.monthlyEmail && t.slice(8) === '01') monthlyReport_(d, prevMonth_(t.slice(0, 7)));
  if (s.monthlyEmail && +t.slice(8) === cycleStartDay_(s)) moneyMonthStart_(d, cycleOf_(t, cycleStartDay_(s)));
}

/** On salary day: last money month's summary + reminder to set this month's split. */
function moneyMonthStart_(d, cycle) {
  const s = d.settings, sd = cycleStartDay_(s);
  const prev = prevMonth_(cycle), [pa, pb] = cycleRange_(prev, sd), [a, b] = cycleRange_(cycle, sd);
  const spentBy = {};
  d.money.filter(m => isSpend_(m) && m.date >= pa && m.date <= pb).forEach(m => spentBy[m.category] = (spentBy[m.category] || 0) + +m.amount);
  const bud = d.budgets.filter(x => x.cycle === prev);
  const total = Object.keys(spentBy).reduce((x, k) => x + spentBy[k], 0);
  let html = header_(`💰 New money month: ${monthName_(cycle)}`);
  html += `<p>${fmtShort_(a)} → ${fmtShort_(b)}. Open the app → Money, set this month's limit, adjust the split (it starts as a copy of last month's) and tap <b>Confirm</b>.</p>`;
  html += section_(`Last month (${fmtShort_(pa)} → ${fmtShort_(pb)}): spent ${money_(total, s)}`, '<table cellpadding="5" style="border-collapse:collapse">' +
    bud.map(x => { const sp = spentBy[x.category] || 0; const over = sp > +x.monthly; return row_(esc_(x.category), `${money_(sp, s)} / ${money_(+x.monthly, s)}`, over ? '<span style="color:#b91c1c">over</span>' : '<span style="color:#047857">ok</span>'); }).join('') + '</table>');
  html += footer_(d.appUrl);
  mail_(s, `💰 ${monthName_(cycle)} money month starts: set your budget`, html);
}

function eveningJob() {
  const s = getSettings_();
  if (!s.eveningEmail) return;
  const t = today_();
  const d = getAll();
  const doneIds = d.habitlog.filter(l => l.date === t && truthy_(l.done)).map(l => l.habitId);
  const missing = d.habits.filter(h => habitOn_(h, t) && doneIds.indexOf(h.id) < 0);
  const openTasks = d.tasks.filter(x => x.date === t && x.status === 'open');
  const hasMood = d.mood.some(m => m.date === t);
  if (!missing.length && !openTasks.length && hasMood) return; // all done, don't nag
  const sc = dayScore_(d, t);
  let html = header_(`Evening check-in 🌙: ${pct_(sc.total)} so far`);
  if (missing.length) html += section_(`Habits not ticked yet (${missing.length})`, '<p>' + missing.map(h => `${h.icon || ''} ${esc_(h.name)}`).join('<br>') + '</p>');
  if (openTasks.length) html += section_(`Open tasks (${openTasks.length})`, '<p>' + openTasks.map(x => esc_(x.title)).join('<br>') + '</p><p style="color:#6b7280">Anything still open moves to tomorrow when you tap Close day (after midnight).</p>');
  if (!hasMood) html += '<p>Don\'t forget to rate your mood, motivation and satisfaction 🙂</p>';
  html += footer_(d.appUrl);
  mail_(s, `🌙 ${missing.length} habits & ${openTasks.length} tasks left today`, html);
}

function weeklyJob() {
  const s = getSettings_();
  if (!s.weeklyEmail) return;
  const d = getAll();
  const t = today_();
  const ws = +s.weekStart || 0;
  const [a] = weekRange_(t, ws);
  const pa = addDays_(a, -7), pt = addDays_(t, -7);
  const cur = periodStats_(d, a, t), prev = periodStats_(d, pa, pt);
  let html = header_(`Weekly review 📊 (${fmtShort_(a)} → ${fmtShort_(t)})`);
  html += '<table cellpadding="6" style="border-collapse:collapse">' +
    row_('Day score', pct_(cur.score), delta_(cur.score, prev.score, true)) +
    row_('Habits', pct_(cur.habits), delta_(cur.habits, prev.habits, true)) +
    row_('Tasks done', `${cur.tasksDone}/${cur.tasksTotal}`, delta_(cur.tasks, prev.tasks, true)) +
    row_('Spent', money_(cur.spent, s), delta_(cur.spent, prev.spent, false, true)) +
    (cur.mood ? row_('Avg mood', cur.mood.toFixed(1) + '/10', '') : '') + '</table>';
  const hr = habitRates_(d, a, t).sort((x, y) => y.rate - x.rate);
  if (hr.length) {
    html += section_('Strongest habits', '<p>' + hr.slice(0, 3).map(h => `${h.icon || ''} ${esc_(h.name)}: ${pct_(h.rate)}`).join('<br>') + '</p>');
    html += section_('Needs attention', '<p>' + hr.slice(-3).reverse().map(h => `${h.icon || ''} ${esc_(h.name)}: ${pct_(h.rate)}`).join('<br>') + '</p>');
  }
  html += footer_(d.appUrl);
  mail_(s, `📊 Week review: score ${pct_(cur.score)} (${delta_(cur.score, prev.score, true, false, true)})`, html);
}

function monthlyReport_(d, month) {
  const s = d.settings;
  const a = month + '-01', b = addDays_(nextMonth_(month) + '-01', -1);
  const pm = prevMonth_(month);
  const cur = periodStats_(d, a, b), prev = periodStats_(d, pm + '-01', addDays_(month + '-01', -1));
  const [ca, cb] = cycleRange_(month, cycleStartDay_(s)), [pca, pcb] = cycleRange_(prevMonth_(month), cycleStartDay_(s));
  const inc = sum_(d.money.filter(m => m.type === 'Income' && m.date >= ca && m.date <= cb), 'amount');
  const spentC = sum_(d.money.filter(m => isSpend_(m) && m.date >= ca && m.date <= cb), 'amount');
  const spentP = sum_(d.money.filter(m => isSpend_(m) && m.date >= pca && m.date <= pcb), 'amount');
  let html = header_(`Your ${monthName_(month)} report 🗓️`);
  html += '<table cellpadding="6" style="border-collapse:collapse">' +
    row_('Avg day score', pct_(cur.score), delta_(cur.score, prev.score, true)) +
    row_('Habit completion', pct_(cur.habits), delta_(cur.habits, prev.habits, true)) +
    row_('Tasks', `${cur.tasksDone}/${cur.tasksTotal} (${pct_(cur.tasks)})`, delta_(cur.tasks, prev.tasks, true)) +
    row_(`Income (${fmtShort_(ca)}–${fmtShort_(cb)})`, money_(inc, s), '') +
    row_('Spent (same money month)', money_(spentC, s), delta_(spentC, spentP, false, true)) + '</table>';
  const cats = {};
  d.money.filter(m => isSpend_(m) && m.date >= ca && m.date <= cb).forEach(m => cats[m.category] = (cats[m.category] || 0) + +m.amount);
  const top = Object.keys(cats).sort((x, y) => cats[y] - cats[x]).slice(0, 5);
  html += section_('Where the money went', '<p>' + top.map(c => `${esc_(c)}: ${money_(cats[c], s)}`).join('<br>') + '</p>');
  const goals = d.goals.filter(g => g.month === month);
  if (goals.length) html += section_(`Goals: ${goals.filter(g => truthy_(g.done)).length}/${goals.length} done`, '<p>' + goals.map(g => (truthy_(g.done) ? '✅ ' : '⬜ ') + esc_(g.title)).join('<br>') + '</p>');
  html += footer_(d.appUrl);
  mail_(s, `🗓️ ${monthName_(month)}: score ${pct_(cur.score)}, spent ${money_(spentC, s)}`, html);
}

function checkBudget_(category, date) {
  const s = getSettings_();
  const sd = cycleStartDay_(s);
  const month = cycleOf_(date, sd);
  const [a, b2] = cycleRange_(month, sd);
  const b = read_('Budgets').find(x => x.cycle === month && x.category === category);
  if (!b || !+b.monthly) return null;
  const spent = sum_(read_('Money').filter(m => isSpend_(m) && m.category === category && m.date >= a && m.date <= b2), 'amount');
  const ratio = spent / +b.monthly;
  const level = ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : 0;
  if (!level) return null;
  const props = PropertiesService.getUserProperties();
  const key = `budget_${month}_${category}_${level}`;
  const msg = `${category}: ${money_(spent, s)} of ${money_(+b.monthly, s)} (${Math.round(ratio * 100)}%)`;
  if (s.budgetAlerts && !props.getProperty(key)) {
    props.setProperty(key, '1');
    mail_(s, level === 100 ? `🚨 Over budget: ${category}` : `⚠️ 80% of ${category} budget used`, header_('Budget alert') + `<p>${esc_(msg)}</p>` + footer_(ScriptApp.getService().getUrl()));
  }
  return { level, message: msg };
}

/* ============================== ANALYTICS (server copy for emails) ============================== */

function dayScore_(d, date) {
  const active = d.habits.filter(h => habitOn_(h, date));
  const done = d.habitlog.filter(l => l.date === date && truthy_(l.done) && active.some(h => h.id === l.habitId)).length;
  const tasks = d.tasks.filter(x => x.date === date && x.status !== 'dropped');
  const tDone = tasks.filter(x => x.status === 'done').length;
  const habits = active.length ? done / active.length : 0;
  const t = tasks.length ? tDone / tasks.length : 0;
  return { habits, tasks: t, tasksTotal: tasks.length, total: tasks.length ? (habits + t) / 2 : habits };
}

function periodStats_(d, a, b) {
  const days = [];
  for (let x = a; x <= b; x = addDays_(x, 1)) days.push(x);
  const scores = days.map(x => dayScore_(d, x));
  const tasks = d.tasks.filter(x => x.date >= a && x.date <= b && x.status !== 'dropped');
  const tasksDone = tasks.filter(x => x.status === 'done').length;
  const moods = d.mood.filter(m => m.date >= a && m.date <= b && m.mood !== '');
  return {
    score: avg_(scores.map(s => s.total)),
    habits: avg_(scores.map(s => s.habits)),
    tasks: tasks.length ? tasksDone / tasks.length : 0,
    tasksDone, tasksTotal: tasks.length,
    spent: sum_(d.money.filter(m => isSpend_(m) && m.date >= a && m.date <= b), 'amount'),
    mood: moods.length ? avg_(moods.map(m => +m.mood)) : 0,
  };
}

function habitRates_(d, a, b) {
  return d.habits.map(h => {
    let n = 0, k = 0;
    for (let x = a; x <= b; x = addDays_(x, 1)) {
      if (!habitOn_(h, x)) continue;
      n++;
      if (d.habitlog.some(l => l.date === x && l.habitId === h.id && truthy_(l.done))) k++;
    }
    return { name: h.name, icon: h.icon, rate: n ? k / n : 0, n };
  }).filter(r => r.n > 0);
}

/* ============================== SHEET VIEWS ============================== */

function rebuildViews() {
  const d = getAll();
  const t = d.today;
  buildMonthView_(d, t.slice(0, 7), 'Month View');
  buildWeekView_(d, t);
  // Archive last month once as its own tab, e.g. "2026-10 View"
  const pm = prevMonth_(t.slice(0, 7));
  const ss = SpreadsheetApp.getActive();
  if (!ss.getSheetByName(pm + ' View') && d.habitlog.some(l => l.date.slice(0, 7) === pm)) buildMonthView_(d, pm, pm + ' View');
}

function buildMonthView_(d, month, name) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
  sh.clearConditionalFormatRules();
  const first = month + '-01';
  const days = [];
  for (let x = first; x.slice(0, 7) === month; x = addDays_(x, 1)) days.push(x);
  const dow = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  const habits = d.habits.filter(h => days.some(x => habitOn_(h, x)) || d.habitlog.some(l => l.habitId === h.id && l.date.slice(0, 7) === month && truthy_(l.done)));
  const logMap = {};
  d.habitlog.forEach(l => { if (l.date.slice(0, 7) === month) logMap[l.date + '|' + l.habitId] = truthy_(l.done); });
  const t = today_();
  const rows = [];
  rows.push([`${monthName_(month)}: auto-generated, don't edit (changes are overwritten nightly)`].concat(Array(days.length + 1).fill('')));
  rows.push(['Habit'].concat(days.map(x => dow[dayOfWeek_(x)])).concat(['Rate']));
  rows.push([''].concat(days.map(x => +x.slice(8))).concat(['']));
  habits.forEach(h => {
    let k = 0, n = 0;
    const r = [`${h.icon || ''} ${h.name}`].concat(days.map(x => {
      if (x > t || !habitOn_(h, x)) return '';
      const v = logMap[x + '|' + h.id];
      if (x < t || v !== undefined) { n++; if (v) k++; }
      return v ? '✓' : (x < t ? '·' : '');
    }));
    r.push(n ? k / n : '');
    rows.push(r);
  });
  rows.push(Array(days.length + 2).fill(''));
  const label = (txt, fn) => rows.push([txt].concat(days.map(x => (x > t ? '' : fn(x)))).concat(['']));
  label('Habits %', x => dayScore_(d, x).habits);
  label('Tasks %', x => { const s = dayScore_(d, x); return s.tasksTotal ? s.tasks : ''; });
  label('Day score', x => dayScore_(d, x).total);
  const moodMap = {}; d.mood.forEach(m => moodMap[m.date] = m);
  ['mood', 'motivation', 'satisfaction'].forEach(k => label(k[0].toUpperCase() + k.slice(1), x => (moodMap[x] ? moodMap[x][k] : '')));
  label('Spent', x => sum_(d.money.filter(m => isSpend_(m) && m.date === x), 'amount') || '');

  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(13);
  sh.getRange(2, 1, 2, rows[0].length).setFontWeight('bold').setBackground('#1f2937').setFontColor('#fff').setHorizontalAlignment('center');
  sh.setColumnWidth(1, 230);
  sh.setColumnWidths(2, days.length, 30);
  const hStart = 4, hN = habits.length;
  if (hN) {
    const grid = sh.getRange(hStart, 2, hN, days.length).setHorizontalAlignment('center');
    const rules = [
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('✓').setBackground('#b7d3f6').setFontColor('#104281').setRanges([grid]).build(),
    ];
    const pctRows = sh.getRange(hStart + hN + 1, 2, 3, days.length);
    rules.push(SpreadsheetApp.newConditionalFormatRule().setGradientMinpointWithValue('#ffffff', SpreadsheetApp.InterpolationType.NUMBER, '0')
      .setGradientMaxpointWithValue('#2a78d6', SpreadsheetApp.InterpolationType.NUMBER, '1').setRanges([pctRows]).build());
    sh.setConditionalFormatRules(rules);
    sh.getRange(hStart, days.length + 2, hN, 1).setNumberFormat('0%');
    pctRows.setNumberFormat('0%').setFontSize(8).setHorizontalAlignment('center');
  }
  sh.setFrozenColumns(1);
  sh.setFrozenRows(3);
}

function buildWeekView_(d, t) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName('Week View') || ss.insertSheet('Week View');
  sh.clear();
  const ws = +getSettings_().weekStart || 0;
  const [a] = weekRange_(t, ws);
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays_(a, i));
  const lists = days.map(x => d.tasks.filter(k => k.date === x && k.status !== 'dropped').sort((p, q) => (p.time || '99').localeCompare(q.time || '99')));
  const maxN = Math.max(1, ...lists.map(l => l.length));
  const rows = [[`Week of ${fmtLong_(a)}: auto-generated, edit tasks in the app`].concat(Array(6).fill(''))];
  rows.push(days.map(x => `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dayOfWeek_(x)]} ${x.slice(8)}/${x.slice(5, 7)}`));
  for (let i = 0; i < maxN; i++) rows.push(lists.map(l => l[i] ? `${l[i].status === 'done' ? '✅' : l[i].status === 'rolled' ? '↪️' : '⬜'} ${l[i].time ? l[i].time + ' ' : ''}${l[i].title}` : ''));
  rows.push(days.map(x => { const s = dayScore_(d, x); return x > t ? '' : `Score ${pct_(s.total)}`; }));
  sh.getRange(1, 1, rows.length, 7).setValues(rows);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(13);
  sh.getRange(2, 1, 1, 7).setFontWeight('bold').setBackground('#1f2937').setFontColor('#fff');
  sh.getRange(rows.length, 1, 1, 7).setFontWeight('bold');
  sh.setColumnWidths(1, 7, 180);
  sh.getRange(3, 1, maxN, 7).setWrap(true).setVerticalAlignment('top');
  const ti = days.indexOf(t);
  if (ti >= 0) sh.getRange(2, ti + 1, rows.length - 1, 1).setBackground('#eef5fd');
  if (ti >= 0) sh.getRange(2, ti + 1).setBackground('#2a78d6');
}

/* ============================== CALENDAR ============================== */

function syncEvent_(t, old, s) {
  try {
    const cal = CalendarApp.getDefaultCalendar();
    const wantsEvent = t.time && t.status !== 'dropped' && t.status !== 'rolled';
    let ev = t.eventId ? cal.getEventById(t.eventId) : null;
    if (!wantsEvent) { if (ev) ev.deleteEvent(); return ''; }
    const start = new Date(`${t.date}T${t.time}:00+03:00`);
    const end = new Date(start.getTime() + 30 * 60000);
    const title = (t.status === 'done' ? '✅ ' : '') + t.title;
    if (!ev) {
      ev = cal.createEvent(title, start, end, { description: 'From Life OS' });
      ev.removeAllReminders();
      ev.addPopupReminder(+s.eventReminderMinutes || 15);
    } else {
      ev.setTitle(title);
      ev.setTime(start, end);
    }
    return ev.getId();
  } catch (e) { console.warn('calendar', e); return t.eventId || ''; }
}
function deleteEvent_(id) {
  try { const ev = CalendarApp.getDefaultCalendar().getEventById(id); if (ev) ev.deleteEvent(); } catch (e) { console.warn(e); }
}

/* ============================== DATA HELPERS ============================== */

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error(`Tab "${name}" is missing. Run setup() once.`);
  return sh;
}
function headers_(sh) { return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String); }

function read_(name) {
  const sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const head = values[0].map(String);
  const dcols = DATE_COLS[name] || [];
  const mcols = MONTH_COLS[name] || [];
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (r.every(v => v === '' || v === null)) continue;
    const o = {};
    head.forEach((h, j) => { o[h] = mcols.indexOf(h) >= 0 ? normMonth_(r[j]) : dcols.indexOf(h) >= 0 ? normDate_(r[j]) : (r[j] instanceof Date ? normDate_(r[j]) : r[j]); });
    out.push(o);
  }
  return out;
}

function append_(name, obj) {
  const sh = sheet_(name);
  const head = headers_(sh);
  sh.appendRow(head.map(h => (obj[h] === undefined || obj[h] === null ? '' : obj[h])));
  return obj;
}

function findRow_(sh, keyCol, key) {
  const head = headers_(sh);
  const idx = head.indexOf(keyCol);
  const col = sh.getRange(1, idx + 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < col.length; i++) {
    const v = col[i][0] instanceof Date ? normDate_(col[i][0]) : String(col[i][0]);
    if (v === String(key)) return i + 1;
  }
  return -1;
}

function update_(name, keyCol, key, patch) {
  const sh = sheet_(name);
  const row = findRow_(sh, keyCol, key);
  if (row < 0) return false;
  const head = headers_(sh);
  const cur = sh.getRange(row, 1, 1, head.length).getValues()[0];
  const next = head.map((h, j) => (patch[h] !== undefined ? patch[h] : cur[j]));
  sh.getRange(row, 1, 1, head.length).setValues([next]);
  return true;
}

function remove_(name, keyCol, key) {
  const sh = sheet_(name);
  const row = findRow_(sh, keyCol, key);
  if (row < 0) return false;
  sh.deleteRow(row);
  return true;
}

function getSettings_() {
  const s = Object.assign({}, DEFAULT_SETTINGS);
  try { read_('Settings').forEach(r => { s[r.key] = r.value; }); } catch (e) { /* first run */ }
  Object.keys(s).forEach(k => { if (s[k] === 'TRUE' || s[k] === 'true') s[k] = true; if (s[k] === 'FALSE' || s[k] === 'false') s[k] = false; });
  return s;
}

let LOCK_DEPTH_ = 0;
function withLock_(fn) {
  if (LOCK_DEPTH_ > 0) return fn(); // already holding the lock in this run
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  LOCK_DEPTH_++;
  try { return fn(); } finally { LOCK_DEPTH_--; lock.releaseLock(); }
}

/** Rows (as objects, 1-based sheet row in __row) matching a predicate. */
function rowsWhere_(name, pred) {
  const sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  const head = values[0].map(String);
  const mcols = MONTH_COLS[name] || [], dcols = DATE_COLS[name] || [];
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const o = { __row: i + 1 };
    head.forEach((h, j) => { const v = values[i][j]; o[h] = mcols.indexOf(h) >= 0 ? normMonth_(v) : (dcols.indexOf(h) >= 0 || v instanceof Date) ? normDate_(v) : v; });
    if (pred(o)) out.push(o);
  }
  return { sh, head, rows: out };
}
function updateWhere_(name, pred, patch, skipEmpty) {
  const { sh, head, rows } = rowsWhere_(name, o => (skipEmpty && head_isEmpty_(o)) ? false : pred(o));
  rows.forEach(o => { const next = head.map(h => (patch[h] !== undefined ? patch[h] : o[h])); sh.getRange(o.__row, 1, 1, head.length).setValues([next]); });
  return rows.length;
}
function head_isEmpty_(o) { return Object.keys(o).every(k => k === '__row' || o[k] === '' || o[k] === null); }
function deleteWhere_(name, pred) {
  const { sh, rows } = rowsWhere_(name, pred);
  rows.map(o => o.__row).sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
  return rows.length;
}

/* ---------- small utils ---------- */
function uid_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 8); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function normDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : String(v).trim();
}
function safeRead_(name) { return SpreadsheetApp.getActive().getSheetByName(name) ? read_(name) : []; }
function normMonth_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM');
  return v === null || v === undefined ? '' : String(v).trim().slice(0, 7);
}
function round2_(x) { return Math.round(x * 100) / 100; }
function lockedList_(s) { return String(s.lockedCycles || '').split(',').map(x => x.trim().slice(0, 7)).filter(Boolean); }
/** Money months: with salary on the 27th, money month "2026-12" runs 27 Nov → 26 Dec (named after the month it ends in). */
function cycleStartDay_(s) { const d = Math.round(+s.cycleStartDay || 1); return Math.min(28, Math.max(1, d)); }
function cycleOf_(date, sd) { const m = date.slice(0, 7); return sd === 1 ? m : (+date.slice(8) >= sd ? nextMonth_(m) : m); }
function cycleRange_(id, sd) {
  if (sd === 1) return [id + '-01', addDays_(nextMonth_(id) + '-01', -1)];
  const p = n => String(n).padStart(2, '0');
  return [`${prevMonth_(id)}-${p(sd)}`, `${id}-${p(sd - 1)}`];
}
function isSpend_(m) { return m.type === 'Expense' && m.category !== 'Debt' && m.category !== 'Borrowed'; }
/** A habit counts on a day from the day it was added until the day it was removed (that day excluded). */
function habitOn_(h, date) {
  return truthy_(h.active) && (!h.created || h.created <= date) && (!h.ended || date < h.ended);
}
function truthy_(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1; }
function addDays_(s, n) {
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n));
  return d.toISOString().slice(0, 10);
}
function dayOfWeek_(s) { return new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay(); }
function weekRange_(s, start) { const off = (dayOfWeek_(s) - start + 7) % 7; const a = addDays_(s, -off); return [a, addDays_(a, 6)]; }
function prevMonth_(m) { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; }
function nextMonth_(m) { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; }
const MONTHS_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthName_(m) { return `${MONTHS_[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`; }
function fmtLong_(s) { return `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dayOfWeek_(s)]} ${+s.slice(8)} ${MONTHS_[+s.slice(5, 7) - 1]}`; }
function fmtShort_(s) { return `${+s.slice(8)} ${MONTHS_[+s.slice(5, 7) - 1].slice(0, 3)}`; }
function sum_(arr, k) { return arr.reduce((a, x) => a + (+x[k] || 0), 0); }
function avg_(arr) { return arr.length ? arr.reduce((a, x) => a + x, 0) / arr.length : 0; }
function pct_(x) { return Math.round((x || 0) * 100) + '%'; }
function money_(x, s) { return `${(Math.round(x * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${s.currency || 'SAR'}`; }
function esc_(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function delta_(cur, prev, isPct, lowerIsBetter, plain) {
  if (!prev && !cur) return '';
  const diff = isPct ? Math.round((cur - prev) * 100) : (prev ? Math.round(((cur - prev) / prev) * 100) : 0);
  const unit = isPct ? ' pts' : '%';
  const sign = diff > 0 ? '+' : '';
  if (plain) return `${sign}${diff}${unit}`;
  const good = lowerIsBetter ? diff < 0 : diff > 0;
  const color = diff === 0 ? '#6b7280' : good ? '#047857' : '#b91c1c';
  return `<span style="color:${color}">${diff > 0 ? '▲' : diff < 0 ? '▼' : '•'} ${sign}${diff}${unit} vs last</span>`;
}
function header_(title) { return `<div style="font-family:Arial,sans-serif;max-width:560px;color:#111"><h2 style="margin:0 0 12px">${title}</h2>`; }
function section_(title, body) { return `<h3 style="margin:18px 0 6px;font-size:15px">${title}</h3>${body}`; }
function row_(a, b, c) { return `<tr><td style="color:#6b7280">${a}</td><td><b>${b}</b></td><td>${c}</td></tr>`; }
function footer_(url) { return (url ? `<p style="margin-top:20px"><a href="${url}" style="background:#2a78d6;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Open Life OS</a></p>` : '') + '</div>'; }
function mail_(s, subject, html) {
  const to = s.email || Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({ to, subject, htmlBody: html, name: 'Life OS' });
}

;return { getAll, setHabit, saveHabit, reorderHabits, saveMood, saveTask, deleteTask, saveMoney, deleteMoney, setBudgetLimit, saveBudgetPlan, moveBudget, saveGoal, deleteGoal, saveSettings, closeDay, SCHEMA };
})(SHIM.services.SpreadsheetApp, SHIM.services.Utilities, SHIM.services.Session, SHIM.services.LockService, SHIM.services.PropertiesService, SHIM.services.MailApp, SHIM.services.CalendarApp, SHIM.services.ScriptApp, SHIM.services.HtmlService, SHIM.services.ContentService);
