/* Event Settlement - browser checks on demo.html (invented data, nothing sent to Google).
   Run: node tests/ui.test.js   (needs Playwright; NODE_PATH may point at it) */
'use strict';
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
var { chromium } = require('playwright');
var X = require('../vendor/xlsx.full.min.js');
var ROOT = path.join(__dirname, '..');
var TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
var server = http.createServer(function (req, res) {
  var f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (f.indexOf(ROOT) !== 0 || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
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
  var url = 'http://localhost:' + server.address().port + '/demo.html', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-ui-'));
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
    var before = await pg.evaluate(function () { return document.documentElement.getAttribute('data-theme'); });
    await pg.click('[data-action="theme"]');
    var after = await pg.evaluate(function () { return [document.documentElement.getAttribute('data-theme'), JSON.parse(localStorage.getItem('kfo.ui')).theme]; });
    assert.notStrictEqual(before, after[0]); assert.strictEqual(after[0], after[1]);
    var bg = await pg.evaluate(function () { return getComputedStyle(document.body).backgroundColor; });
    ok('theme toggle switches ' + before + ' -> ' + after[0] + ' and is shared with the portal key (body ' + bg + ')');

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
    ok('the draft reminder is cleared after Settle');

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
    assert.deepStrictEqual(errors, []);
    ok('no page errors');
    console.log(n + ' browser checks passed');
  } catch (e) {
    console.error('FAIL', e && e.stack || e); process.exitCode = 1;
  } finally { await browser.close(); server.close(); }
});
