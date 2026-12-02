// Life OS: a tiny in-phone stand-in for the Google services Code.gs uses.
// The phone runs the exact same Code.gs logic on its own copy of the sheet tabs, so everything
// works offline. Changes are then replayed on the real sheet when the app syncs.
(function (root) {
  const SHIM = { tables: {}, onWrite: null };

  function Sheet(name) { this.name = name; }
  Sheet.prototype = {
    get rows() { return SHIM.tables[this.name] || (SHIM.tables[this.name] = []); },
    set rows(v) { SHIM.tables[this.name] = v; },
    width() { return Math.max(1, ...this.rows.map(r => r.length)); },
    pad() { const w = this.width(); this.rows.forEach(r => { while (r.length < w) r.push(''); }); },
    getName() { return this.name; },
    getLastRow() { return this.rows.length; },
    getLastColumn() { return this.rows.length ? this.width() : 0; },
    getMaxRows() { return Math.max(1000, this.rows.length); },
    getDataRange() { this.pad(); return new Range(this, 1, 1, Math.max(1, this.rows.length), this.width()); },
    getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); },
    appendRow(arr) { this.rows.push(arr.slice()); touch(); },
    deleteRow(r) { this.rows.splice(r - 1, 1); touch(); },
    clear() { this.rows = []; touch(); },
    clearConditionalFormatRules() {}, setConditionalFormatRules() {}, setFrozenRows() {}, setFrozenColumns() {},
    setColumnWidth() {}, setColumnWidths() {},
  };
  function Range(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  Range.prototype = {
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) {
        const row = this.sh.rows[this.r - 1 + i] || [];
        const o = [];
        for (let j = 0; j < this.nc; j++) o.push(row[this.c - 1 + j] === undefined ? '' : row[this.c - 1 + j]);
        out.push(o);
      }
      return out;
    },
    setValues(v) {
      for (let i = 0; i < this.nr; i++) {
        const ri = this.r - 1 + i;
        while (this.sh.rows.length <= ri) this.sh.rows.push([]);
        for (let j = 0; j < this.nc; j++) this.sh.rows[ri][this.c - 1 + j] = v[i][j];
      }
      touch();
      return this;
    },
    setValue(v) { return this.setValues([[v]]); },
  };
  ['setNumberFormat', 'setFontWeight', 'setBackground', 'setFontColor', 'setFontSize', 'setHorizontalAlignment', 'setWrap', 'setVerticalAlignment']
    .forEach(m => { Range.prototype[m] = function () { return this; }; });
  function touch() { if (SHIM.onWrite) SHIM.onWrite(); }

  const sheets = {};
  const ss = {
    getSheetByName: n => (SHIM.tables[n] ? (sheets[n] = sheets[n] || new Sheet(n)) : null),
    insertSheet: n => { SHIM.tables[n] = []; return (sheets[n] = new Sheet(n)); },
    setSpreadsheetTimeZone() {},
    getUi() { const m = { addItem: () => m, addSeparator: () => m, addToUi: () => m }; return { createMenu: () => m, showModalDialog() {} }; },
  };
  const rule = () => { const b = {}; ['whenTextEqualTo', 'setBackground', 'setFontColor', 'setRanges', 'setGradientMinpointWithValue', 'setGradientMaxpointWithValue'].forEach(k => b[k] = () => b); b.build = () => ({}); return b; };

  const fmtCache = {};
  function partsIn(d, tz) {
    const f = fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }));
    return f.format(d); // en-CA → yyyy-mm-dd
  }
  const props = {};
  SHIM.services = {
    SpreadsheetApp: { getActive: () => ss, newConditionalFormatRule: rule, InterpolationType: { NUMBER: 'NUMBER' } },
    Utilities: {
      formatDate(d, tz, fmt) { const s = partsIn(d, tz || 'Asia/Riyadh'); return fmt === 'yyyy-MM' ? s.slice(0, 7) : s; },
      getUuid() { return ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ (Math.random() * 16) >> (c / 4)).toString(16)); },
      sleep() {},
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => '' }), getActiveUser: () => ({ getEmail: () => '' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: {
      getUserProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }),
      getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }),
    },
    MailApp: { sendEmail() { /* the sheet sends emails when the change syncs */ } },
    CalendarApp: { getDefaultCalendar() { throw new Error('Calendar is handled by the sheet after sync'); } },
    ScriptApp: { getService: () => ({ getUrl: () => '' }), getProjectTriggers: () => [], deleteTrigger() {}, newTrigger() { throw new Error('not on the phone'); }, WeekDay: {} },
    HtmlService: {}, ContentService: {},
  };
  root.SHIM = SHIM;
})(typeof window !== 'undefined' ? window : globalThis);
