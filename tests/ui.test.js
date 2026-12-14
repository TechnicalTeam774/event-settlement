/* Event Settlement - browser checks on demo.html (invented data, nothing sent to Google).
   Run: node tests/ui.test.js   (needs Playwright; NODE_PATH may point at it) */
'use strict';
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
var { chromium } = require('playwright');
var X = require('../vendor/xlsx.full.min.js');
var ROOT = path.join(__dirname, '..');
// the live layout: this repo at /event-settlement/, the portal repo (kit.css, kit.js, fonts) at the site root
var PORTAL = process.env.PORTAL_DIR || path.join(ROOT, '..', 'technicalteam774.github.io');
if (!fs.existsSync(path.join(PORTAL, 'kit.js'))) { console.error('Set PORTAL_DIR to a clone of technicalteam774.github.io'); process.exit(1); }
var TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
var server = http.createServer(function (req, res) {
  var u = decodeURIComponent(req.url.split('?')[0]), base = u.indexOf('/event-settlement/') === 0 ? ROOT : PORTAL;
  var f = path.join(base, base === ROOT ? u.slice('/event-settlement'.length) : u);
  if (f.indexOf(base) !== 0 || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
var n = 0;
function ok(name) { n++; console.log('ok  ' + name); }
function sheet(file) {
  var wb = X.read(fs.readFileSync(file), { type: 'buffer' });
  return X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
}

server.listen(0, async function () {
  var url = 'http://localhost:' + server.address().port + '/event-settlement/demo.html', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-ui-'));
  var browser = await chromium.launch(), errors = [];
  try {
    var ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    var pg = await ctx.newPage();
    pg.on('pageerror', function (e) { errors.push(e.message); });
    var save = async function (click) {
      var got = [];
      var on = function (d) { got.push(d); };
      pg.on('download', on);
      await click();
      for (var i = 0; i < 40 && !got.length; i++) await pg.waitForTimeout(100);
      await pg.waitForTimeout(600);
      pg.off('download', on);
      var files = [];
      for (var j = 0; j < got.length; j++) { var f = path.join(dir, got[j].suggestedFilename()); await got[j].saveAs(f); files.push(f); }
      return files;
    };

    await pg.goto(url);
    await pg.waitForSelector('.rail a');
    var look = function () { return pg.evaluate(function () { return [document.documentElement.getAttribute('data-k-theme'), getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).fontFamily]; }); };
    var l1 = await look();
    assert.ok(/Plex/.test(l1[2]), 'kit font');
    for (var i = 0; i < 3 && (await look())[0] !== 'dark'; i++) await pg.click('#toggles [data-kfo="theme"]');
    var l2 = await look();
    assert.strictEqual(l2[0], 'dark'); assert.strictEqual(l2[1], 'rgb(13, 21, 18)');
    assert.strictEqual(JSON.parse(await pg.evaluate(function () { return localStorage.getItem('kfo.ui'); })).theme, 'dark');
    ok('kit.css look and the portal theme toggle (light ' + l1[1] + ', dark ' + l2[1] + ')');

    await pg.click('tr.click');
    var sales = await save(function () { return pg.click('[data-action="tid-breakdown"][data-mode="sales"]'); });
    var bd = sheet(sales[0]);
    assert.ok(/ BD\.xlsx$/.test(sales[0]));
    assert.strictEqual(bd[0].join('|'), 'MID|StoreName|Status|TRX ID|Type|Date|Time|currency|amount|Captured Method|Card Type|Transaction amount|Settlement Amount|Settleted|Settlement Status|Channel|TID');
    assert.ok(bd.length > 1);
    assert.ok(!JSON.stringify(bd).match(/\*\*\*\*/), 'no card numbers in the Sales breakdown');
    ok('Sales breakdown has the BD columns and no card numbers (' + (bd.length - 1) + ' rows)');
    var ops = await save(function () { return pg.click('[data-action="tid-breakdown"][data-mode="ops"]'); });
    var wbo = X.read(fs.readFileSync(ops[0]), { type: 'buffer' });
    assert.ok(JSON.stringify(X.utils.sheet_to_json(wbo.Sheets.Transactions, { header: 1 })).indexOf('****') > 0);
    ok('Operations breakdown keeps card numbers');

    await pg.click('[data-action="go"][data-view="batch"]');
    await pg.click('[data-action="sales-sample"]');
    await pg.waitForSelector('[data-action="batch-draft"]');
    var ready = await pg.textContent('.fig .v');
    var draft = await save(function () { return pg.click('[data-action="batch-draft"]'); });
    assert.strictEqual(draft.length, 3, 'draft gives bank file, finance breakdown and the Sales sheet with amounts: ' + draft.join(', '));
    assert.ok(draft.every(function (f) { return /DRAFT_/.test(path.basename(f)); }));
    assert.ok(/nothing is marked paid/i.test(await pg.textContent('.alert')));
    var paidBefore = await pg.evaluate(function () { return document.querySelectorAll('.chip.DONE').length; });
    assert.strictEqual(paidBefore, 0);
    var dcopy = sheet(draft.filter(function (f) { return /DRAFT_amounts/.test(f); })[0]);
    assert.strictEqual(dcopy[0][8], 'Settlement amount');
    assert.ok(dcopy.slice(1, 15).every(function (r) { return /^(Not settled yet \(draft\)|Not settled: )/.test(r[12]); }), 'draft copy says not settled');
    ok('Download files (not settled) gives three DRAFT files (bank, breakdown, Sales sheet with amounts) and marks nothing');

    await pg.click('[data-action="batch-pay"]');
    await pg.waitForSelector('.modal');
    var files = await save(function () { return pg.click('.modal .foot .btn.primary'); });
    var bank = files.filter(function (f) { return /_Batch_/.test(f); })[0], fin = files.filter(function (f) { return /Event_Breakdown_/.test(f); })[0];
    assert.ok(bank && fin, 'bank file and finance breakdown after Settle: ' + files.join(', '));
    var b = sheet(bank), f = sheet(fin);
    var fw = X.read(fs.readFileSync(fin), { type: 'buffer' });
    assert.strictEqual(fw.SheetNames[0], 'Finance');
    assert.strictEqual(fw.SheetNames.length, 1 + (b.length - 1), 'one tab per paid TID: ' + fw.SheetNames.join(','));
    fw.SheetNames.slice(1).forEach(function (nm) {
      var tb = X.utils.sheet_to_json(fw.Sheets[nm], { header: 1, defval: '' });
      var bankRow = b.filter(function (r) { return String(r[9]) === nm; })[0];
      assert.ok(bankRow, 'tab ' + nm + ' has a bank line');
      assert.strictEqual(Math.round(tb[tb.length - 1][12] * 100), Math.round(bankRow[7] * 100), 'tab ' + nm + ' total = its bank amount');
    });
    assert.strictEqual(b[0].length, 11);
    var bankC = b.slice(1).reduce(function (s, r) { return s + Math.round(r[7] * 100); }, 0);
    var finRows = f.slice(1).filter(function (r) { return /^MID-/.test(r[0]); });
    var finC = finRows.reduce(function (s, r) { return s + Math.round(r[2] * 100); }, 0);
    assert.strictEqual(bankC, finC);
    assert.strictEqual(Math.round(Number(String(ready).replace(/[^\d.]/g, '')) * 100), bankC);
    var raw = fs.readFileSync(bank).toString('latin1');
    assert.ok(raw.indexOf('FFFFFF00') > 0, 'yellow columns');
    ok('Settle: bank file (11 columns, yellow) ' + (bankC / 100) + ' = Finance breakdown ' + (finC / 100) + ' over ' + finRows.length + ' MIDs = screen total; breakdown has a tab per TID (' + (fw.SheetNames.length - 1) + ') each equal to its bank line');
    assert.strictEqual(await pg.evaluate(function () { return localStorage.getItem('es.draft'); }), null);
    var kept = await pg.evaluate(function () { return localStorage.getItem('es.batch.demo'); });
    assert.ok(kept === null || JSON.parse(kept).lines.every(function (l) { return !l.done; }), 'settled lines are not kept in the browser copy');
    ok('the draft reminder is cleared after Settle, and settled lines are not kept for the database copy');

    await pg.click('[data-action="go"][data-view="payouts"]');
    await pg.click('[data-action="payout-open"]');
    var again = await save(function () { return pg.click('[data-action="payout-finance"]'); });
    var f2 = sheet(again[0]);
    assert.strictEqual(JSON.stringify(f2), JSON.stringify(f));
    var all = function (file) { var w = X.read(fs.readFileSync(file), { type: 'buffer' }); return JSON.stringify(w.SheetNames.map(function (nm) { return [nm, X.utils.sheet_to_json(w.Sheets[nm], { header: 1, defval: '' })]; })); };
    assert.strictEqual(all(again[0]), all(fin), 'every tab the same');
    ok('Finance breakdown from Payouts is the same file');

    // Sales file with a TID twice (two periods), and two TIDs on one account: one bank row, each line its own amount
    var dm = await pg.evaluate(function () {
      var E = window.ESEngine, S = window.ESApp.state, t = window.ESFake.demoBooks(E, S.today).tids;
      var one = function (tid, f, to) { var c = 0, n = 0; S.raw.recs.forEach(function (r) { if (r.tid === tid && !r.paid && !r.dupOf && E.counts(r) && r.dateKey >= f && r.dateKey <= to) { c += r.amtC; n++; } }); return [c, n]; };
      var cand = t.slice(14), unpaid = function (tid) { var d = {}; S.raw.recs.forEach(function (r) { if (r.tid === tid && !r.paid && !r.dupOf && E.counts(r)) d[r.dateKey] = 1; }); return Object.keys(d).map(Number).sort(function (x, y) { return x - y; }); };
      var rep = cand.filter(function (x) { return unpaid(x.tid).length >= 2; })[0], dk = unpaid(rep.tid), d1 = dk[0], d2 = dk[dk.length - 1];
      var oth = cand.filter(function (x) { return x !== rep && one(x.tid, d1, d2)[1] > 0; }).slice(0, 2);
      var pick = [rep].concat(oth);
      return { t: pick.map(function (x) { return { tid: x.tid, name: x.name }; }), d1: E.keyDMY(d1), d2: E.keyDMY(d2), d1b: E.keyDMY(E.addDays(d2, -1)),
        a: one(rep.tid, d1, E.addDays(d2, -1)), b: one(rep.tid, d2, d2), c: one(oth[0].tid, d1, d2), d: one(oth[1].tid, d1, d2) };
    });
    assert.ok(dm.a[1] && dm.b[1] && dm.c[1] && dm.d[1], 'demo has unpaid transactions on both days: ' + JSON.stringify(dm));
    var T = dm.t, ACC = '100046481776';
    var grid = [['Cherry test', '', '', '', '', '', ''], ['brand name', 'TID', 'Bank Name', 'Account Number', 'Holder Name', 'From', 'To'],
      [T[0].name, Number(T[0].tid), 'CIB', ACC, 'Same Owner', dm.d1, dm.d1b],
      [T[1].name, Number(T[1].tid), 'CIB', ACC, 'Same Owner', dm.d1, dm.d2],
      [T[2].name, Number(T[2].tid), 'NBE', '9988776655', 'Other Owner', dm.d1, dm.d2],
      [T[0].name, Number(T[0].tid), 'CIB', ACC, 'Same Owner', dm.d2, dm.d2]];
    var wbIn = X.utils.book_new(); X.utils.book_append_sheet(wbIn, X.utils.aoa_to_sheet(grid), 'Sheet1');
    var inFile = path.join(dir, 'Cherry test.xlsx'); fs.writeFileSync(inFile, X.write(wbIn, { type: 'buffer', bookType: 'xlsx' }));
    await pg.click('[data-action="go"][data-view="batch"]');
    await pg.setInputFiles('input[data-action="sales-file"]', inFile);
    await pg.waitForFunction(function () { return /Cherry test/.test(document.body.textContent) && document.querySelectorAll('.batch tbody tr').length === 4; });
    var sum4 = dm.a[0] + dm.b[0] + dm.c[0] + dm.d[0];
    assert.strictEqual(Math.round(Number(String(await pg.textContent('.fig .v')).replace(/[^\d.]/g, '')) * 100), sum4, 'screen total = the four periods');
    await pg.click('[data-action="batch-pay"]');
    await pg.waitForSelector('.modal');
    var f3 = await save(function () { return pg.click('.modal .foot .btn.primary'); });
    for (var w3 = 0; w3 < 30 && f3.length < 3; w3++) await pg.waitForTimeout(100);
    var bk3 = sheet(f3.filter(function (f) { return /_Batch_/.test(f); })[0]);
    assert.strictEqual(bk3.length, 5, 'one bank row per line: ' + JSON.stringify(bk3));
    assert.deepStrictEqual(bk3.slice(1).map(function (r) { return [String(r[4]), String(r[9]), Math.round(r[7] * 100)]; }), [
      [ACC, T[0].tid, dm.a[0]], [ACC, T[1].tid, dm.c[0]], [ACC, T[0].tid, dm.b[0]], ['9988776655', T[2].tid, dm.d[0]]], 'same account under each other');
    var cpF = f3.filter(function (f) { return /Cherry test - Settled_/.test(f); })[0];
    assert.ok(cpF, 'your sheet with amounts: ' + f3.join(', '));
    var cp = sheet(cpF);
    assert.deepStrictEqual(cp[0].slice(0, 7), grid[0]); assert.deepStrictEqual(cp[1].slice(0, 7), grid[1]);
    assert.deepStrictEqual(cp[1].slice(7), ['Settlement amount', 'Transactions', 'From', 'To', 'Settled on', 'Bank file row', 'Note']);
    [[2, dm.a, 1], [3, dm.c, 2], [4, dm.d, 4], [5, dm.b, 3]].forEach(function (x) {
      var r = cp[x[0]];
      assert.deepStrictEqual(r.slice(0, 7).map(String), grid[x[0]].map(String), 'row ' + x[0] + ' unchanged');
      assert.strictEqual(Math.round(r[7] * 100), x[1][0], 'row ' + x[0] + ' amount'); assert.strictEqual(r[8], x[1][1]);
      assert.ok(/^Settled \d+-\w+-\d{4} \(EVT-/.test(r[11]), r[11]); assert.strictEqual(r[12], x[2]);
    });
    var totRow = cp[cp.length - 1];
    assert.strictEqual(Math.round(totRow[7] * 100), sum4); assert.strictEqual(totRow[9], 'Total = bank file');
    ok('Sales file with a TID twice (2 periods, ' + (dm.a[0] / 100) + ' + ' + (dm.b[0] / 100) + ') and 2 TIDs on one account: 4 bank rows, same account under each other, your sheet comes back with each line\'s own amount, total ' + (sum4 / 100) + ' = bank file');

    // a month Sales typed wrong: offered as the month of the newest data, changed only on the click
    var wm = await pg.evaluate(function () {
      var E = window.ESEngine, S = window.ESApp.state, p = E.keyParts(S.raw.lastDataKey), d = Math.min(p.d, 28);
      var wrongM = p.m <= 3 ? p.m + 6 : p.m - 3;
      return { d: d, m: p.m, wrong: E.MON[wrongM - 1], wrongFull: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][wrongM - 1],
        key: E.key(p.y, p.m, d) };
    });
    var g2 = [['brand name', 'TID', 'Bank Name', 'Account Number', 'Holder Name', 'DATE'], [T[0].name, Number(T[0].tid), 'CIB', ACC, 'Same Owner', wm.d + ' ' + wm.wrongFull]];
    var wb2 = X.utils.book_new(); X.utils.book_append_sheet(wb2, X.utils.aoa_to_sheet(g2), 'Sheet1');
    var in2 = path.join(dir, 'Wrong month.xlsx'); fs.writeFileSync(in2, X.write(wb2, { type: 'buffer', bookType: 'xlsx' }));
    await pg.setInputFiles('input[data-action="sales-file"]', in2);
    await pg.waitForSelector('#monthfix');
    var before2 = await pg.evaluate(function () { return window.ESApp.state.batch.lines[0].from; });
    assert.notStrictEqual(before2, wm.key, 'not changed before the click');
    await pg.click('[data-action="month-fix"]');
    var after2 = await pg.evaluate(function () { var L = window.ESApp.state.batch.lines[0]; return [L.from, L.to, L.monthNote]; });
    assert.deepStrictEqual(after2.slice(0, 2), [wm.key, wm.key]);
    assert.ok(/Sales file says/.test(after2[2]));
    assert.strictEqual(await pg.$('#monthfix'), null);
    ok('wrong month (' + wm.wrong + ') is offered as the month of the newest data and changes only on "Read them as ..."');
    await pg.click('[data-action="batch-clear"]'); await pg.waitForSelector('.modal'); await pg.click('.modal .foot .btn.danger, .modal .foot .btn.primary');

    // Settle a TID: the bank is typed by name; the code comes from the Swift list
    var c2 = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    var p2 = await c2.newPage();
    p2.on('pageerror', function (e) { errors.push(e.message); });
    await p2.goto(url);
    await p2.waitForSelector('tr.click');
    await p2.click('tr.click');
    await p2.waitForSelector('[data-bind="tid.bankName"]', { state: 'attached' });
    var tidNow = await p2.evaluate(function () { return document.querySelector('#tid-input').value; });
    await p2.evaluate(function () { document.querySelector('details.more-box').open = true; });
    var setField = async function (bind, v) { await p2.fill('[data-bind="' + bind + '"]', v); await p2.press('[data-bind="' + bind + '"]', 'Tab'); };
    await setField('tid.holder', 'Test Holder');
    await setField('tid.account', '1485010284738200019');
    await setField('tid.bankName', 'Abu Dhabi');
    assert.ok(/More than one bank fits/.test(await p2.textContent('#tid-bank-hint')));
    assert.ok(await p2.isDisabled('[data-action="tid-pay"]'), 'Mark paid is off while the bank is not clear');
    await setField('tid.bankName', 'الأهلي');
    var hint = await p2.textContent('#tid-bank-hint');
    assert.ok(/NBE/.test(hint) && /NBEGEGCXXXX/.test(hint), hint);
    assert.ok(await p2.evaluate(function () { return document.querySelectorAll('#banknames option').length > 80; }), 'bank name list');
    await p2.click('[data-action="tid-pay"]');
    await p2.waitForSelector('.modal');
    assert.ok(/الأهلي \(code NBE\)/.test(await p2.textContent('.modal')));
    var got2 = [];
    p2.on('download', function (d) { got2.push(d); });
    await p2.click('.modal .foot .btn.primary');
    for (var w2 = 0; w2 < 60 && got2.length < 2; w2++) await p2.waitForTimeout(100);
    var saved2 = [];
    for (var g2 = 0; g2 < got2.length; g2++) { var f2p = path.join(dir, 'single_' + got2[g2].suggestedFilename()); await got2[g2].saveAs(f2p); saved2.push(f2p); }
    var bf = saved2.filter(function (f) { return /_Batch_/.test(f); })[0], bdf = saved2.filter(function (f) { return /Event_Breakdown_/.test(f); })[0];
    assert.ok(bf && bdf, 'bank file and breakdown after Mark paid on one TID: ' + saved2.join(', '));
    var bdw = X.read(fs.readFileSync(bdf), { type: 'buffer' });
    assert.deepStrictEqual(bdw.SheetNames, ['Finance', tidNow]);
    var tab = X.utils.sheet_to_json(bdw.Sheets[tidNow], { header: 1, defval: '' });
    assert.ok(!JSON.stringify(tab).match(/\*\*\*\*/), 'no card numbers in the TID tab');
    var br = sheet(bf);
    var tabTotal = tab[tab.length - 1][12];
    assert.strictEqual(Math.round(tabTotal * 100), Math.round(br[1][7] * 100), 'TID tab total = bank amount');
    assert.strictEqual(br.length, 2);
    assert.strictEqual(br[1][3], 'Test Holder'); assert.strictEqual(String(br[1][4]), '1485010284738200019');
    assert.strictEqual(br[1][5], 'NBE'); assert.strictEqual(String(br[1][9]), tidNow);
    ok('Settle a TID: bank typed as "الأهلي" goes in the bank file as NBE, comment = TID ' + tidNow + '; "Abu Dhabi" (two banks) blocks Mark paid');
    await c2.close();

    await pg.setViewportSize({ width: 412, height: 900 });
    for (var v of ['tid', 'batch', 'payouts', 'import']) {
      await pg.click('[data-action="go"][data-view="' + v + '"]');
      var w = await pg.evaluate(function () { return document.documentElement.scrollWidth; });
      assert.ok(w <= 412, v + ' is ' + w + 'px wide on a phone');
    }
    ok('no sideways scroll at 412 px (phone)');
    // the real page: portal session only, no login of its own
    var real = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    var rp = await real.newPage();
    await rp.route('https://accounts.google.com/**', function (r) { return r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }); });
    await rp.goto(url.replace('demo.html', 'index.html'));
    await rp.waitForURL(/\/tools\/\?next=/, { timeout: 5000 });
    ok('without a portal session the page sends you to the portal sign-in');
    var sess = { v: 2, email: 'editor@example.com', exp: Date.now() + 3600e3, role: 'Editor', tools: ['event-settlement'] };
    await rp.evaluate(function (s) { localStorage.setItem('kfo.session', JSON.stringify(s)); localStorage.setItem('es.cfg', JSON.stringify({ sheetId: 'S1', logId: 'L1' })); }, sess);
    await rp.goto(url.replace('demo.html', 'index.html'));
    await rp.waitForSelector('[data-action="signin"]');
    var card = await rp.textContent('.card');
    assert.ok(/editor@example\.com/.test(card) && !/Sign in with Google|client ID/i.test(card));
    ok('with a portal session there is no login screen: one "Open the sheets" button for ' + sess.email);
    var seen = null;
    await rp.route('https://sheets.googleapis.com/**', function (r) { seen = r.request().headers().authorization; return r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"code":403,"message":"no access"}}' }); });
    await rp.evaluate(function () { sessionStorage.setItem('kfo.portal.tok', JSON.stringify({ token: 'portal-token', exp: Date.now() + 3600e3, scope: 'https://www.googleapis.com/auth/spreadsheets openid email profile' })); });
    await rp.goto(url.replace('demo.html', 'index.html'));
    for (var k = 0; k < 50 && !seen; k++) await rp.waitForTimeout(100);
    assert.strictEqual(seen, 'Bearer portal-token');
    ok('with the portal\'s Google token in the tab it opens the sheets straight away (no click)');
    await real.close();

    assert.deepStrictEqual(errors, []);
    ok('no page errors');
    console.log(n + ' browser checks passed');
  } catch (e) {
    console.error('FAIL', e && e.stack || e); process.exitCode = 1;
  } finally { await browser.close(); server.close(); }
});
