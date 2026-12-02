// Life OS phone engine: offline data, sync with the Google Sheet, notifications, widget bridge.
// Loaded before the app UI (Index.html). The UI keeps calling google.script.run.X(...) exactly like the
// web version; here those calls run the same Code.gs logic locally and queue the change for the sheet.
(function () {
  const Cap = window.Capacitor || {};
  const Plug = Cap.Plugins || {};
  const Prefs = Plug.Preferences, LN = Plug.LocalNotifications, WB = Plug.WidgetBridge, AppP = Plug.App;
  const store = {
    async get(k) { if (Prefs) return (await Prefs.get({ key: k })).value; return localStorage.getItem(k); },
    async set(k, v) { if (Prefs) return Prefs.set({ key: k, value: v }); localStorage.setItem(k, v); },
    async remove(k) { if (Prefs) return Prefs.remove({ key: k }); localStorage.removeItem(k); },
  };
  const clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const opId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const habitOn = (h, d) => (h.active === true || h.active === 'TRUE') && (!h.created || h.created <= d) && (!h.ended || d < h.ended);
  const NOTIF_DEFAULT = { morning: true, evening: true, weekly: true, money: true, tasks: true, budget: true };

  const S = {
    cfg: null, outbox: [], lastSync: 0, lastError: '', syncing: false, dirty: false, notif: Object.assign({}, NOTIF_DEFAULT),
    readyResolve: null, ready: null, syncTimer: null, notifTimer: null,
  };
  S.ready = new Promise(r => (S.readyResolve = r));
  SHIM.onWrite = () => { S.dirty = true; };

  /* ---------------- persistence ---------------- */
  async function persist() {
    await store.set('lifeos_tables', JSON.stringify(SHIM.tables));
    await store.set('lifeos_outbox', JSON.stringify(S.outbox));
    S.dirty = false;
  }
  function tablesFromData(data) {
    const t = {};
    Object.keys(GAS.SCHEMA).forEach(name => {
      if (name === 'Settings') {
        t.Settings = [['key', 'value']].concat(Object.keys(data.settings || {}).map(k => [k, data.settings[k]]));
        return;
      }
      const rows = data[name.toLowerCase()] || [];
      const cols = GAS.SCHEMA[name].slice();
      rows.forEach(r => Object.keys(r).forEach(k => { if (cols.indexOf(k) < 0) cols.push(k); }));
      t[name] = [cols].concat(rows.map(r => cols.map(c => (r[c] === undefined || r[c] === null ? '' : r[c]))));
    });
    return t;
  }

  /* ---------------- local calls ---------------- */
  async function call(fn, args) {
    await S.ready;
    if (fn === 'getAll') {
      const d = GAS.getAll();
      if (S.dirty) persist();
      if (Date.now() - S.lastSync > 30000) queueSync(300);
      return d;
    }
    if (typeof GAS[fn] !== 'function') throw new Error('Unknown action ' + fn);
    const a = clone(args);
    const value = GAS[fn].apply(null, a); // throws → shown as an error in the app, nothing is queued
    S.outbox.push({ id: opId(), fn, args: a });
    await persist();
    queueSync(1200);
    afterChange();
    if (fn === 'saveMoney' && value && value.alert && S.notif.budget) notifyNow(value.alert.level === 100 ? '🚨 Over budget' : '⚠️ Budget almost used', value.alert.message);
    return value;
  }

  /* ---------------- sync with the sheet ---------------- */
  function queueSync(ms) { clearTimeout(S.syncTimer); S.syncTimer = setTimeout(() => sync(), ms); }
  async function post(body) {
    if (Plug.Http) { // Android: native network call (no browser CORS rules, follows Google's redirect)
      const text = await Promise.race([Plug.Http.post(S.cfg.url, JSON.stringify(body)), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 45000))]);
      let j; try { j = JSON.parse(text); } catch (e) { throw new Error(/<html/i.test(text) ? 'The sheet link returned a web page, check that it is the /exec link of the "Anyone" deployment' : 'Bad answer from the sheet'); }
      if (!j.ok) throw new Error(j.error || 'Sync failed');
      return j;
    }
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 30000);
    try {
      const res = await fetch(S.cfg.url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', signal: ctl.signal });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || 'Sync failed');
      return j;
    } finally { clearTimeout(t); }
  }
  async function sync() {
    if (!S.cfg || S.syncing) return;
    S.syncing = true; pill();
    const sending = S.outbox.slice();
    try {
      const j = await post({ key: S.cfg.key, ops: sending });
      S.outbox = S.outbox.filter(o => !sending.some(x => x.id === o.id));
      const failed = (j.results || []).filter(r => !r.ok);
      // the sheet is the master copy: take its data, then replay changes made while we were sending
      SHIM.tables = tablesFromData(j.data);
      S.outbox.forEach(op => { try { GAS[op.fn].apply(null, clone(op.args)); } catch (e) { /* will be reported by the sheet */ } });
      S.lastSync = Date.now(); S.lastError = '';
      await persist();
      await store.set('lifeos_lastsync', String(S.lastSync));
      if (failed.length && window.toast) window.toast('⚠️ The sheet refused ' + failed.length + ' change' + (failed.length > 1 ? 's' : '') + ': ' + failed[0].error, 5000);
      refreshUI();
      afterChange();
    } catch (e) {
      S.lastError = navigator.onLine === false ? 'offline' : (e.name === 'AbortError' ? 'timeout' : e.message);
    } finally {
      S.syncing = false; pill();
    }
  }
  function refreshUI() {
    let hasData = false; try { hasData = !!D; } catch (e) { /* UI not loaded yet */ }
    if (typeof window.reload !== 'function' || !hasData) return;
    const a = document.activeElement;
    const typing = a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.closest('#app, #sheet');
    if (typing) { a.addEventListener('blur', () => window.reload(), { once: true }); return; }
    window.reload();
  }

  /* ---------------- after every change: widget + notifications ---------------- */
  function afterChange() {
    writeWidget();
    clearTimeout(S.notifTimer); S.notifTimer = setTimeout(scheduleNotifications, 2500);
  }
  async function writeWidget() {
    try {
      const d = GAS.getAll(), t = d.today;
      const done = {}; d.habitlog.forEach(l => { if (l.date === t && (l.done === true || l.done === 'TRUE')) done[l.habitId] = true; });
      const tasks = d.tasks.filter(x => x.date === t && x.status !== 'dropped');
      const snap = {
        date: t, url: S.cfg ? S.cfg.url : '', key: S.cfg ? S.cfg.key : '',
        habits: d.habits.filter(h => habitOn(h, t)).sort((a, b) => (+a.order || 0) - (+b.order || 0)).map(h => ({ id: h.id, name: String(h.name), icon: String(h.icon || ''), done: !!done[h.id] })),
        tasksDone: tasks.filter(x => x.status === 'done').length, tasksTotal: tasks.length,
      };
      await store.set('widget_snapshot', JSON.stringify(snap));
      if (WB) await WB.refresh();
    } catch (e) { console.warn('widget', e); }
  }
  async function applyWidgetQueue() {
    const raw = await store.get('widget_queue');
    if (!raw || raw === '[]') return;
    await store.set('widget_queue', '[]');
    let q = []; try { q = JSON.parse(raw); } catch (e) { return; }
    for (const x of q) { try { await call('setHabit', [x.date, x.habitId, !!x.done]); } catch (e) { /* closed day etc. */ } }
    refreshUI();
  }

  /* ---------------- phone notifications ---------------- */
  const atLocal = (date, hh, mm) => new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), hh, mm, 0);
  const addD = (s, n) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n)).toISOString().slice(0, 10);
  const dowOf = s => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay();
  async function notifyNow(title, body) {
    if (!LN) return;
    try { await LN.schedule({ notifications: [{ id: 6000 + Math.floor(Math.random() * 900), title, body, schedule: { at: new Date(Date.now() + 1000), allowWhileIdle: true } }] }); } catch (e) { console.warn(e); }
  }
  async function scheduleNotifications() {
    if (!LN) return;
    try {
      const d = GAS.getAll(), today = d.today, s = d.settings, now = Date.now();
      const pending = await LN.getPending();
      if (pending.notifications.length) await LN.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
      const list = [];
      const add = (id, at, title, body, extra) => { if (at.getTime() > now + 5000) list.push(Object.assign({ id, title, body, schedule: { at, allowWhileIdle: true } }, extra || {})); };
      const open = x => x.status === 'open';
      const closedThrough = String(s.closedThrough || '');
      const sd = Math.min(28, Math.max(1, Math.round(+s.cycleStartDay || 1)));
      for (let i = 0; i < 40; i++) {
        const day = addD(today, i);
        if (S.notif.weekly && dowOf(day) === 4) add(3000 + i, atLocal(day, 22, 0), '📊 Weekly review', 'See how your week went in Insights.');
        if (S.notif.money && +day.slice(8) === sd) add(4000 + i, atLocal(day, 9, 0), '💰 New money month', 'Set this month\'s limit and confirm your budget split.');
        if (i >= 14) continue; // daily reminders: two weeks ahead, refreshed every time the app opens
        const tasks = d.tasks.filter(x => x.date === day && x.status !== 'dropped');
        if (S.notif.morning) {
          let body = i <= 1 ? (tasks.length ? `${tasks.length} task${tasks.length > 1 ? 's' : ''} planned today.` : 'Nothing planned yet. Take a minute to plan your day.') : 'Plan your day in Life OS.';
          if (i <= 1 && closedThrough < addD(day, -1)) body = '🔒 Close yesterday first. ' + body;
          add(1000 + i, atLocal(day, 7, 0), '☀️ Good morning', body);
        }
        if (S.notif.evening) {
          let body = 'Tick your habits and rate your mood before bed.';
          if (i === 0) {
            const doneIds = d.habitlog.filter(l => l.date === day && (l.done === true || l.done === 'TRUE')).map(l => l.habitId);
            const left = d.habits.filter(h => habitOn(h, day) && doneIds.indexOf(h.id) < 0).length;
            const openT = tasks.filter(open).length;
            body = `${left} habit${left === 1 ? '' : 's'} and ${openT} task${openT === 1 ? '' : 's'} still open today.`;
          }
          add(2000 + i, atLocal(day, 21, 30), '🌙 Evening check-in', body);
        }
      }
      if (S.notif.tasks) {
        const mins = +s.eventReminderMinutes || 15;
        d.tasks.filter(x => open(x) && x.time && x.date >= today).slice(0, 150).forEach((x, k) => {
          const [hh, mm] = String(x.time).split(':').map(Number);
          const at = new Date(atLocal(x.date, hh, mm).getTime() - mins * 60000);
          add(5000 + k, at, `⏰ ${x.time} ${x.title}`, mins ? `Starts in ${mins} minutes` : 'Starting now');
        });
      }
      if (list.length) await LN.schedule({ notifications: list });
    } catch (e) { console.warn('notifications', e); }
  }

  /* ---------------- first run: connect to the sheet ---------------- */
  function setupScreen(msg) {
    return new Promise(resolve => {
      let el = document.getElementById('lifeos-setup');
      if (!el) { el = document.createElement('div'); el.id = 'lifeos-setup'; document.body.appendChild(el); }
      el.innerHTML = `<div style="position:fixed;inset:0;z-index:100;background:var(--bg,#f4f4f2);overflow:auto;padding:calc(30px + env(safe-area-inset-top)) 20px 30px;font:15px/1.45 -apple-system,Roboto,sans-serif;color:var(--text-primary,#111)">
        <div style="max-width:460px;margin:0 auto">
          <div style="font-size:44px">🧭</div>
          <h1 style="margin:6px 0 4px;font-size:26px">Life OS</h1>
          <p style="margin:0 0 20px;color:var(--text-secondary,#555)">Connect the app to your Google Sheet once. After that it works offline and syncs by itself.</p>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary,#555)">Sheet link (Web app URL ending in /exec)</label>
          <textarea id="su-url" rows="3" style="width:100%;box-sizing:border-box;margin:4px 0 12px;padding:10px;border-radius:10px;border:1px solid #ccc;font:inherit;background:var(--surface-2,#fff);color:inherit" placeholder="https://script.google.com/macros/s/…/exec"></textarea>
          <label style="font-size:12px;font-weight:600;color:var(--text-secondary,#555)">App key</label>
          <input id="su-key" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" style="width:100%;box-sizing:border-box;margin:4px 0 16px;padding:10px;border-radius:10px;border:1px solid #ccc;font:inherit;background:var(--surface-2,#fff);color:inherit">
          <button id="su-go" style="width:100%;padding:13px;border:0;border-radius:12px;background:#2a78d6;color:#fff;font-weight:700;font-size:16px">Connect</button>
          <p id="su-msg" style="color:#c2262e;min-height:20px;margin:12px 0 0">${msg || ''}</p>
        </div></div>`;
      el.querySelector('#su-go').onclick = async () => {
        const url = el.querySelector('#su-url').value.trim(), key = el.querySelector('#su-key').value.trim();
        const m = el.querySelector('#su-msg');
        if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) { m.textContent = 'Paste the full web app link (it starts with https://script.google.com/).'; return; }
        if (key.length < 20) { m.textContent = 'Paste the app key from the sheet.'; return; }
        m.style.color = 'var(--text-secondary,#555)'; m.textContent = 'Connecting…';
        S.cfg = { url, key };
        try {
          const j = await post({ key, ops: [] });
          SHIM.tables = tablesFromData(j.data);
          S.lastSync = Date.now();
          await store.set('lifeos_cfg', JSON.stringify(S.cfg));
          await persist();
          el.remove();
          resolve();
        } catch (e) {
          S.cfg = null; m.style.color = '#c2262e';
          m.textContent = 'Couldn\'t connect: ' + (e.message || e) + '. Check the link and key, and that you are online.';
        }
      };
    });
  }

  /* ---------------- small UI pieces used by Index.html ---------------- */
  function ago(ms) { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; }
  function pillHtml() {
    const n = S.outbox.length;
    let txt, col;
    if (S.syncing) { txt = '⟳ Syncing'; col = 'var(--text-muted)'; }
    else if (S.lastError) { txt = n ? `☁︎ ${n} waiting · offline` : '☁︎ Offline'; col = 'var(--warn)'; }
    else if (n) { txt = `⟳ ${n} to sync`; col = 'var(--text-muted)'; }
    else { txt = S.lastSync ? '✓ Synced' : ''; col = 'var(--good)'; }
    return `<span id="syncPill" onclick="NativeApp.syncNow()" style="font-size:11px;color:${col};cursor:pointer;white-space:nowrap">${txt}</span>`;
  }
  function pill() { const el = document.getElementById('syncPill'); if (el) el.outerHTML = pillHtml(); }
  function settingsHtml() {
    const row = (k, l) => `<label class="switch"><span>${l}</span><input type="checkbox" ${S.notif[k] ? 'checked' : ''} onchange="NativeApp.setNotif('${k}',this.checked)"></label>`;
    return `<div class="card" style="box-shadow:none"><h2>Phone notifications</h2>
      ${row('morning', '☀️ Morning plan (7:00)')}${row('evening', '🌙 Evening check-in (21:30)')}${row('tasks', '⏰ Before tasks that have a time')}
      ${row('weekly', '📊 Weekly review (Thursday 22:00)')}${row('money', '💰 Salary day: set the new budget')}${row('budget', '💸 Budget alerts when you add an expense')}
      <p class="small muted" style="margin:8px 0 0">The email reminders above are separate. Turn them off if phone notifications are enough.</p></div>
      <div class="card" style="box-shadow:none"><h2>Sync with your sheet</h2>
      <div class="row small"><span class="grow">Last sync: <b>${S.lastSync ? ago(S.lastSync) : 'never'}</b>${S.lastError ? ` · <span style="color:var(--warn)">${S.lastError}</span>` : ''}</span><span>${S.outbox.length} waiting</span></div>
      <div class="row" style="margin-top:8px"><button class="btn ghost" onclick="NativeApp.syncNow()">Sync now</button><span class="grow"></span><button class="btn danger" onclick="NativeApp.disconnect()">Disconnect</button></div>
      <p class="small muted" style="margin:8px 0 0">Everything you do is saved on the phone first, then sent to your Google Sheet when you're online.</p></div>`;
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    try { S.cfg = JSON.parse(await store.get('lifeos_cfg') || 'null'); } catch (e) { S.cfg = null; }
    try { SHIM.tables = JSON.parse(await store.get('lifeos_tables') || '{}'); } catch (e) { SHIM.tables = {}; }
    try { S.outbox = JSON.parse(await store.get('lifeos_outbox') || '[]'); } catch (e) { S.outbox = []; }
    try { S.notif = Object.assign({}, NOTIF_DEFAULT, JSON.parse(await store.get('lifeos_notif') || '{}')); } catch (e) { /* defaults */ }
    S.lastSync = +(await store.get('lifeos_lastsync') || 0);
    if (!S.cfg || !SHIM.tables.Settings) await setupScreen();
    if (LN) { try { const p = await LN.checkPermissions(); if (p.display !== 'granted') await LN.requestPermissions(); } catch (e) { /* ignore */ } }
    S.readyResolve();
    await applyWidgetQueue();
    afterChange();
    queueSync(500);
    if (AppP) AppP.addListener('appStateChange', st => { if (st.isActive) { applyWidgetQueue(); queueSync(200); } });
    window.addEventListener('online', () => queueSync(200));
    setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 5 * 60000);
  }

  window.NativeApp = {
    isNative: !!(Cap.isNativePlatform && Cap.isNativePlatform()),
    pill: pillHtml, settingsHtml,
    syncNow() { if (window.toast) window.toast('Syncing…', 900); return sync(); },
    async setNotif(k, v) { S.notif[k] = v; await store.set('lifeos_notif', JSON.stringify(S.notif)); scheduleNotifications(); },
    async disconnect() {
      if (S.outbox.length && !confirmTwice()) return;
      await store.remove('lifeos_cfg'); await store.remove('lifeos_tables'); await store.remove('lifeos_outbox');
      location.reload();
    },
    _state: S, _sync: sync, _schedule: scheduleNotifications,
  };
  let disconnectAsk = 0;
  function confirmTwice() { if (disconnectAsk++) return true; if (window.toast) window.toast(`${S.outbox.length} changes haven't synced yet. Tap Disconnect again to drop them.`, 4000); return false; }

  // google.script.run look-alike for the UI
  window.google = { script: { get run() {
    let ok = () => {}, fail = () => {};
    const p = new Proxy({}, { get(t, k) {
      if (k === 'withSuccessHandler') return f => (ok = f, p);
      if (k === 'withFailureHandler') return f => (fail = f, p);
      return (...args) => { call(k, args).then(v => ok(v === undefined ? null : clone(v)), e => fail(e)); };
    } });
    return p;
  } } };

  boot();
})();
