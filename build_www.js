// Assembles www/ for the Android app from the shared sources.
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, 'android/app/src/main/assets/www');
fs.mkdirSync(OUT, { recursive: true });
const code = fs.readFileSync(path.join(__dirname, 'sheet/Code.gs'), 'utf8');
let html = fs.readFileSync(path.join(__dirname, 'sheet/Index.html'), 'utf8');
const EXPORTS = ['getAll', 'setHabit', 'saveHabit', 'reorderHabits', 'saveMood', 'saveTask', 'deleteTask', 'saveMoney', 'deleteMoney',
  'setBudgetLimit', 'saveBudgetPlan', 'moveBudget', 'saveGoal', 'deleteGoal', 'saveSettings', 'closeDay', 'SCHEMA'];
const svc = ['SpreadsheetApp', 'Utilities', 'Session', 'LockService', 'PropertiesService', 'MailApp', 'CalendarApp', 'ScriptApp', 'HtmlService', 'ContentService'];
fs.writeFileSync(path.join(OUT, 'code.js'),
  `// Generated from Code.gs: the same logic as the Google Sheet, run on the phone.\n` +
  `window.GAS = (function (${svc.join(', ')}) {\n${code}\n;return { ${EXPORTS.join(', ')} };\n})(${svc.map(s => 'SHIM.services.' + s).join(', ')});\n`);
for (const f of ['bridge.js', 'shim.js', 'native.js']) fs.copyFileSync(path.join(__dirname, 'src', f), path.join(OUT, f));
html = html.replace('<base target="_top">\n', '')
  .replace('<title>Life OS</title>', '<title>Life OS</title>\n<meta name="color-scheme" content="light dark">');
const i = html.indexOf('<script>');
html = html.slice(0, i) + '<script src="bridge.js"></script>\n<script src="shim.js"></script>\n<script src="code.js"></script>\n<script src="native.js"></script>\n' + html.slice(i);
fs.writeFileSync(path.join(OUT, 'index.html'), html);
console.log('www built:', fs.readdirSync(OUT).map(f => f + ' ' + fs.statSync(path.join(OUT, f)).size).join(', '));
