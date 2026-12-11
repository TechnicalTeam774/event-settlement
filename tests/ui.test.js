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
    assert.strictEqual(draft.length, 2, 'draft gives bank file and finance breakdown');
    assert.ok(draft.every(function (f) { return /DRAFT_/.test(path.basename(f)); }));
    assert.ok(/nothing is marked paid/i.test(await pg.textContent('.alert')));
    var paidBefore = await pg.evaluate(function () { return document.querySelectorAll('.chip.DONE').length; });
    assert.strictEqual(paidBefore, 0);
    ok('Download files (not settled) gives two DRAFT files and marks nothing');

    await pg.click('[data-action="batch-pay"]');
    await pg.waitForSelector('.modal');
    var files = await save(function () { return pg.click('.modal .foot .btn.primary'); });
    var bank = files.filter(function (f) { return /_Batch_/.test(f); })[0], fin = files.filter(function (f) { return /Event_Breakdown_/.test(f); })[0];
    assert.ok(bank && fin, 'bank file and finance breakdown after Settle: ' + files.join(', '));
    var b = sheet(bank), f = sheet(fin);
    assert.strictEqual(b[0].length, 11);
    var bankC = b.slice(1).reduce(function (s, r) { return s + Math.round(r[7] * 100); }, 0);
    var finRows = f.slice(1).filter(function (r) { return /^MID-/.test(r[0]); });
    var finC = finRows.reduce(function (s, r) { return s + Math.round(r[2] * 100); }, 0);
    assert.strictEqual(bankC, finC);
    assert.strictEqual(Math.round(Number(String(ready).replace(/[^\d.]/g, '')) * 100), bankC);
    var raw = fs.readFileSync(bank).toString('latin1');
    assert.ok(raw.indexOf('FFFFFF00') > 0, 'yellow columns');
    ok('Settle: bank file (11 columns, yellow) ' + (bankC / 100) + ' = Finance breakdown ' + (finC / 100) + ' over ' + finRows.length + ' MIDs = screen total');
    assert.strictEqual(await pg.evaluate(function () { return localStorage.getItem('es.draft'); }), null);
    var kept = await pg.evaluate(function () { return localStorage.getItem('es.batch.demo'); });
    assert.ok(kept === null || JSON.parse(kept).lines.every(function (l) { return !l.done; }), 'settled lines are not kept in the browser copy');
    ok('the draft reminder is cleared after Settle, and settled lines are not kept for the database copy');

    await pg.click('[data-action="go"][data-view="payouts"]');
    await pg.click('[data-action="payout-open"]');
    var again = await save(function () { return pg.click('[data-action="payout-finance"]'); });
    var f2 = sheet(again[0]);
    assert.strictEqual(JSON.stringify(f2), JSON.stringify(f));
    ok('Finance breakdown from Payouts is the same file');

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
