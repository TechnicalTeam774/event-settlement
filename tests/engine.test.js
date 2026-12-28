/* Event Settlement - engine checks with invented data only. Run: node tests/engine.test.js */
'use strict';
var assert = require('assert');
var E = require('../js/engine.js');
var X = require('../js/xlsxw.js');
var FK = require('../js/fakesheets.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

var RH = FK.RAW_HEADER.map(E.normText);
var EXPORT_HEAD = ['Merchant ID', 'Store Name', 'Status', 'Transaction ID', 'Type', 'Date', 'Time', 'Currency', 'amount', 'Terminal ID',
  'Bank Terminal ID', 'Settled Amount', 'Card Number', 'Authorization ID', 'Payment Method', 'Captured Amount', 'channel', 'Settlement Status', 'Reference Number'];
function ex(trx, type, status, date, time, amt, settled, tid) {
  return ['MID-1', 'Shop', status, trx, type, date, time, 'EGP', amt, tid, '3001', settled, '4111****1111', '123456', 'card', amt, 'POS', 'On Hold', '633912000246'];
}

t('import keeps only Approved PAYMENT and REFUND, maps the Kashier headers, sorts by date and time', function () {
  var grid = [EXPORT_HEAD,
    ex('TX-1000005', 'PAYMENT', 'Approved', '05/12/2026', '10:00:00', 100, 98.5, '111'),
    ex('TX-1000001', 'PAYMENT', 'Approved', '03/12/2026', '20:00:00', 200, 197, '111'),
    ex('TX-1000002', 'PAYMENT', 'Approved', '03/12/2026', '09:00:00', 50, 49.25, '112'),
    ex('TX-1000003', 'REVERSAL', 'Approved', '03/12/2026', '09:10:00', 50, 0, '112'),
    ex('TX-1000004', 'VOID', 'Approved', '01/12/2026', '09:10:00', 1, -0.99, '112'),
    ex('TX-1000006', 'PAYMENT', 'Rejected', '04/12/2026', '11:00:00', 300, 0, '111'),
    ex('TX-1000007', 'REFUND', 'Approved', '04/12/2026', '12:00:00', 20, 19.7, '111')];
  var p = E.planImport(grid, RH, 20261211);
  assert.ok(!p.fatal, p.fatal);
  assert.deepStrictEqual(p.rows.map(function (x) { return x.trx; }), ['TX-1000002', 'TX-1000001', 'TX-1000007', 'TX-1000005']);
  assert.strictEqual(p.dropped.n, 3);
  assert.deepStrictEqual(p.dropped.byKind, { 'REVERSAL Approved': 1, 'VOID Approved': 1, 'PAYMENT Rejected': 1 });
  var k = function (name) { return RH.indexOf(name); };
  var first = p.rows[0].values;
  assert.strictEqual(first[k('tid')], 112);
  assert.strictEqual(first[k('settlement amount')], 49.25);
  assert.strictEqual(first[k('card num')], "'4111****1111");
  assert.strictEqual(first[k('terminalid')], 3001);
  assert.strictEqual(first[k('settleted')], '0');
  assert.ok(p.unmatched.indexOf('Reference Number') >= 0);
});

function recs(list) {
  var cols = {};
  E.RAW_FIELDS.forEach(function (f) { cols[f] = []; });
  list.forEach(function (r) {
    E.RAW_FIELDS.forEach(function (f) { cols[f].push(r[f] === undefined ? '' : r[f]); });
  });
  return E.recsFromColumns(cols, list.length, 20261211);
}
function rec(trx, tid, type, status, dk, amt, paid, mid) {
  return { mid: mid || 'MID-1', status: status, 'trx id': trx, type: type, date: E.keyToSerial(dk), 'settlement amount': amt, settleted: paid || '0', tid: tid };
}

t('a payout counts Approved PAYMENT and REFUND only; refunds always reduce', function () {
  var raw = recs([
    rec('TX-2000001', '111', 'PAYMENT', 'Approved', 20261203, 100),
    rec('TX-2000002', '111', 'PAYMENT', 'Approved', 20261204, 50.5),
    rec('TX-2000003', '111', 'VOID', 'Approved', 20261204, -0.99),
    rec('TX-2000004', '111', 'REVERSAL', 'Approved', 20261204, 0),
    rec('TX-2000005', '111', 'PAYMENT', 'Rejected', 20261204, 70),
    rec('TX-2000006', '111', 'REFUND', 'Approved', 20261205, 20),
    rec('TX-2000007', '111', 'PAYMENT', 'Approved', 20261205, 30, '06-Dec 2026')
  ]);
  var L = { row: 1, tid: '111', from: 20261203, to: 20261205, adjC: 0, bankCode: 'NBE', account: '1', holder: 'A' };
  var r = E.computeLines([L], raw.recs, { todayKey: 20261211, lastDataKey: raw.lastDataKey, paidAdj: {} })[0];
  assert.strictEqual(r.cnt, 3);
  assert.strictEqual(r.amtC, 10000 + 5050 - 2000);
  assert.ok(r.notes.some(function (x) { return /VOID \/ REVERSAL not counted|REVERSAL \/ VOID not counted/.test(x.t); }));
  assert.ok(r.notes.some(function (x) { return /1 non-approved/.test(x.t); }));
  assert.ok(r.notes.some(function (x) { return /Already paid before: 1 trx/.test(x.t); }));
});

t('wrong month in the Sales file is flagged with the month that has the money', function () {
  var raw = recs([rec('TX-3000001', '222', 'PAYMENT', 'Approved', 20261204, 500)]);
  var L = { row: 1, tid: '222', from: 20261103, to: 20261105, parsedDates: true, adjC: 0, bankCode: 'NBE', account: '1', holder: 'A', salesAmtC: 50000 };
  var r = E.computeLines([L], raw.recs, { todayKey: 20261211, lastDataKey: raw.lastDataKey, paidAdj: {} })[0];
  assert.strictEqual(r.finalC, 0);
  assert.ok(r.notes.some(function (x) { return x.k === 'W' && /03-Dec-2026 to 05-Dec-2026 has 1 unpaid trx \(500\.00\)/.test(x.t); }));
  assert.ok(r.notes.some(function (x) { return x.k === 'W' && /Sales amount check: Wrong: Sales wrote 500\.00, right amount is 0\.00/.test(x.t); }));
});

t('Sales sheet: banks in English or Arabic, wallets, amount column without a header', function () {
  var st = E.bankState(E.BANK_SEED);
  var grid = [['brand', 'TID', 'Bank Name/Wallet', 'Account Number/IBAN/Wallet Number', 'Bank Account Holder Name', 'DATE', 'MID', ''],
    ['A', 111, 'NBE', 'EG00 0001', 'Holder A', '3,4,5 December', 'MID-1', 100.5],
    ['B', 112, 'العربي الأفريقي', '1157', 'Holder B', '3,4,5 December', 'MID-1', 20],
    ['C', 113, 'Vodafone cash', '+201001234567', 'Holder C', '3,4,5 December', 'MID-1', 30],
    ['D', 114, 'Abu Dhabi Islamic Bank', '2000', 'Holder D', '3,4,5 December', 'MID-1', 40],
    ['E', 115, 'BM', '5230', 'Holder E', '3,4,5 December', 'MID-1', 50],
    ['F', 116, 'Etisalat cash', '01112223334', 'Holder F', '3,4,5 December', 'MID-1', 60],
    ['G', 117, 'الأهلي', '1', 'Holder G', '3,4,5 December', 'MID-1', 70],
    ['H', 118, 'عربي', '1', 'Holder H', '3,4,5 December', 'MID-1', 80]];
  var out = E.parseSalesGrid(grid, st, 20261211);
  var codes = out.lines.map(function (l) { return l.bankCode; });
  assert.deepStrictEqual(codes, ['NBE', 'AAIB', 'MIDG', 'ADIB', 'MISR', 'MIDG', 'NBE', '']);
  assert.ok(!out.lines[3].bankGuessed, 'Abu Dhabi Islamic Bank is a known name now');
  assert.strictEqual(out.lines[2].account, '01001234567');
  assert.strictEqual(out.lines[0].account, 'EG000001');
  assert.strictEqual(out.lines[0].salesAmtC, 10050);
  assert.strictEqual(out.lines[0].from, 20261203);
  assert.strictEqual(out.lines[0].to, 20261205);
  assert.deepStrictEqual(out.lines[0].salesNotes, []);
  assert.strictEqual(E.SWIFT.MIDG, 'MDIGEGCXXXX');
});

t('bank file rows: 11 columns, comment = TID, amounts in EGP', function () {
  var rows = E.bankRows([{ holder: ' Holder  A ', account: 'EG 0001\n', bankCode: 'NBE', finalC: 19179039, tid: '32036277170' }]);
  assert.strictEqual(E.BANK_HEADERS.length, 11);
  assert.deepStrictEqual(rows[0], ['', '', '', 'Holder A', 'EG0001', 'NBE', '', 191790.39, '', '32036277170', '']);
});

t('bank file: one row per line, same account rows under each other, nothing added up', function () {
  var rows = E.bankRows([
    { holder: 'Omar A', account: '100046481776', bankCode: 'CIB', finalC: 10000, tid: '111' },
    { holder: 'Sara B', account: 'EG98 0003', bankCode: 'NBE', finalC: 250, tid: '222' },
    { holder: 'Omar A', account: '1000 4648 1776', bankCode: 'cib', finalC: 5001, tid: '333' },
    { holder: 'Omar A', account: '100046481776', bankCode: 'CIB', finalC: 99, tid: '111' },
    { holder: 'Sara B', account: 'EG980003', bankCode: 'NBE', finalC: 1, tid: '444' },
    { holder: 'Other', account: '100046481776', bankCode: 'NBE', finalC: 7, tid: '555' }
  ]);
  assert.deepStrictEqual(rows.map(function (r) { return [r[4], r[9], r[7]]; }), [
    ['100046481776', '111', 100], ['100046481776', '333', 50.01], ['100046481776', '111', 0.99],
    ['EG980003', '222', 2.5], ['EG980003', '444', 0.01], ['100046481776', '555', 0.07]]);
});

t('bank names Sales writes: EG bank, E-Bank, Arab Bank', function () {
  var st = E.bankState(E.BANK_SEED);
  assert.deepStrictEqual(['EG bank', 'E-Bank', 'Arab Bank', 'ENBD\r\n', 'ABC'].map(function (n) { return E.bankCode(n, st); }), ['EGB', 'EDBE', 'ARAB', 'ENBD', 'ABC']);
});

t('same TID twice, same account, overlapping dates: the shared day is paid once; other account stays blocked', function () {
  var mk = function (row, tid, f, t, acc) { return { row: row, tid: tid, from: f, to: t, account: acc, bankCode: 'CIB', holder: 'H', adjC: 0 }; };
  var a = mk(16, '76', 20261210, 20261213, '100046481776'), b = mk(66, '76', 20261126, 20261210, '1000 4648 1776'),
    c = mk(70, '76', 20261201, 20261205, '100046481776'), d = mk(5, '99', 20261201, 20261205, '1'), e = mk(6, '99', 20261204, 20261206, '2');
  var lines = [a, b, c, d, e];
  E.trimOverlaps(lines);
  assert.deepStrictEqual([a.from, a.to], [20261211, 20261213]);
  assert.ok(/Starts 11-Dec-2026, not 10-Dec-2026.*line 66/.test(a.trimNote), a.trimNote);
  assert.deepStrictEqual([b.from, b.to, b.trimNote], [20261126, 20261210, undefined]);
  assert.strictEqual(c.coveredBy, 66);
  assert.deepStrictEqual([d.from, e.from, e.trimNote], [20261201, 20261204, undefined]);
  var recs = [];
  for (var k = 20261126; k <= 20261130; k++) recs.push({ row: k, tid: '76', dateKey: k, amtC: 100, status: 'Approved', type: 'PAYMENT' });
  for (k = 20261201; k <= 20261213; k++) recs.push({ row: k, tid: '76', dateKey: k, amtC: 100, status: 'Approved', type: 'PAYMENT' });
  var res = E.computeLines(lines, recs, { todayKey: 20261214, lastDataKey: 20261213, paidAdj: {} });
  assert.deepStrictEqual(res.slice(0, 3).map(function (r) { return [r.status, r.cnt]; }), [['WARN', 3], ['OK', 15], ['ZERO', 0]]);
  assert.strictEqual(res[0].cnt + res[1].cnt, 18, '26 Nov to 13 Dec = 18 days, each once');
  assert.strictEqual(res[3].status, 'BLOCK'); assert.strictEqual(res[4].status, 'BLOCK');
});

t('"10,11,12,13 September" with money only in December: offered as December, nothing changed by itself', function () {
  var lines = E.parseSalesGrid([['brand', 'TID', 'Bank', 'Account', 'Holder', 'DATE'],
    ['A', 1, 'CIB', '9', 'H', '10,11,12,13 September'], ['B', 2, 'CIB', '9', 'H', '10,11,12,13 September'], ['C', 3, 'CIB', '9', 'H', '5 till 13 December']],
    E.bankState(E.BANK_SEED), 20261214).lines;
  var recs = [{ tid: '1', dateKey: 20261211, amtC: 5, status: 'Approved', type: 'PAYMENT' }, { tid: '2', dateKey: 20260911, amtC: 5, status: 'Approved', type: 'PAYMENT' },
    { tid: '2', dateKey: 20261211, amtC: 5, status: 'Approved', type: 'PAYMENT' }, { tid: '3', dateKey: 20261206, amtC: 5, status: 'Approved', type: 'PAYMENT' }];
  var fx = E.monthFixes(lines, recs, 20261213);
  assert.deepStrictEqual(fx.map(function (x) { return [x.line.tid, x.from, x.to]; }), [['1', 20261210, 20261213]]);
  assert.strictEqual(lines[0].from, 20260910);
});

t('Sales amount check: money paid before the check date never counts; paid that day (even typed "21-Dec-26") + unpaid does', function () {
  var mk = function (k, c, lab) { return { tid: '76', dateKey: k, amtC: c, status: 'Approved', type: 'PAYMENT', paid: !!lab, paidLabel: lab || '', paidKey: lab ? E.parseTextDate(lab, 'DMY') : null }; };
  var list = [mk(20261126, 10000, '30-Nov 2026'), mk(20261210, 5000, '14-Dec 2026'), mk(20261218, 700, '21-Dec 2026'), mk(20261219, 300, '21-Dec-26'),
    mk(20261219, 50, '21-Dec 206'), mk(20261220, 25), mk(20261221, 999)];
  var L = { from: 20261126, to: 20261220, salesAmtC: 16075, adjC: 0 };
  var c = E.checkSales(L, list, 20261221);
  assert.deepStrictEqual([c.ok, c.rightC, c.sameDayC, c.unpaidC, c.earlierC], [false, 1075, 1050, 25, 15000]);
  assert.ok(/Sales wrote 160\.75, right amount is 10\.75 \(difference 150\.00\)\. 150\.00 was already paid on 30-Nov 2026, 14-Dec 2026; 0\.25 is still unpaid/.test(c.text), c.text);
  L.salesAmtC = 1075;
  c = E.checkSales(L, list, 20261221);
  assert.ok(c.ok && /^OK, but 0\.25/.test(c.text), c.text);
  assert.strictEqual(E.looseKey('21-Dec 206', 20261221), 20261221);
  assert.strictEqual(E.looseKey('30-Dec', 20261221), 20251230);
});

t('Finance breakdown per MID equals the bank total', function () {
  var m = E.midTotals([
    { finalC: 17000037, mid: 'MID-22915-309', trx: [{ mid: 'MID-22915-309', amtC: 17000037 }] },
    { finalC: 9771807, mid: 'MID-32036-277', trx: [{ mid: 'MID-32036-277', amtC: 9771807 }] },
    { finalC: 1500, mid: 'MID-A / MID-B', trx: [{ mid: 'MID-A', amtC: 400 }, { mid: 'MID-B', amtC: 1000 }] }
  ]);
  assert.strictEqual(m.totalC, 17000037 + 9771807 + 1500);
  assert.deepStrictEqual(m.rows, [{ mid: 'MID-22915-309', c: 17000037 }, { mid: 'MID-32036-277', c: 9771807 }, { mid: 'MID-A', c: 400 }, { mid: 'MID-B', c: 1100 }]);
});

t('xlsx writer: a real zip with the yellow fill and text columns', function () {
  var u8 = X.build([{ name: 'Sheet1', rows: [E.BANK_HEADERS, ['', '', '', 'A & B', '0012', 'NBE', '', 10.5, '', 111, '']], yellow: E.BANK_YELLOW, text: [3, 4, 5], money: [7] }]);
  assert.strictEqual(u8[0], 0x50); assert.strictEqual(u8[1], 0x4B);
  var s = Buffer.from(u8).toString('utf8');
  assert.ok(s.indexOf('FFFFFF00') > 0);
  assert.ok(s.indexOf('<t xml:space="preserve">0012</t>') > 0);
  assert.ok(s.indexOf('A &amp; B') > 0);
});


t('bank name -> bank file code: English, Arabic, wallets, codes; two banks that fit give no code', function () {
  var st = E.bankState(E.BANK_SEED);
  var want = { 'National Bank of Egypt': 'NBE', 'البنك الأهلي المصري': 'NBE', 'الاهلي': 'NBE', 'NBE': 'NBE', 'Banque Misr': 'MISR', 'بنك مصر': 'MISR',
    'التجاري الدولي': 'CIB', 'Vodafone Cash': 'MIDG', 'اورنج كاش': 'MIDG', 'Alex Bank': 'BOA', 'MDIGEGCXXXX': 'MIDG' };
  Object.keys(want).forEach(function (k) { assert.strictEqual(E.bankResolve(k, st).code, want[k], k); });
  var amb = E.bankResolve('Abu Dhabi', st);
  assert.strictEqual(amb.code, ''); assert.deepStrictEqual(amb.matches, ['ADCB', 'ADIB']);
  assert.strictEqual(E.bankResolve('xyz bank', st).code, '');
  assert.strictEqual(E.bankInfo('NBE').swift, 'NBEGEGCXXXX');
});

t('TRX ID key ignores spaces, a leading apostrophe and letter case', function () {
  assert.strictEqual(E.trxKey(" 'tx-1000 005 "), 'TX-1000005');
  var grid = [EXPORT_HEAD,
    ex('TX-2000001', 'PAYMENT', 'Approved', '05/12/2026', '10:00:00', 100, 98.5, '111'),
    ex(' tx-2000001', 'PAYMENT', 'Approved', '05/12/2026', '10:00:00', 100, 98.5, '111')];
  var p = E.planImport(grid, RH, 20261211);
  assert.strictEqual(p.rows.length, 1); assert.strictEqual(p.dupInside, 1);
});

var asyncTests = [];
function ta(name, fn) { asyncTests.push([name, fn]); }

function demoStore() {
  var SH = require('../js/sheets.js');
  var fake = new FK.FakeSheets({ user: 'you@example.com' });
  var books = FK.demoBooks(E, 20261211, { seed: 7 });
  fake.addBook('raw', books.raw); fake.addBook('log', books.log);
  var client = new SH.SheetsClient({ fetch: fake.fetch, getToken: function () { return 't'; } });
  return { fake: fake, store: new SH.Store(client, { sheetId: 'raw', logId: 'log', rawTab: 'RAW data' }, function () { return 'you@example.com'; }) };
}
function trxCount(fake, trx) {
  var sh = fake.books.raw.sheets[0], c = FK.RAW_HEADER.indexOf('TRX ID'), n = 0;
  sh.cells.forEach(function (row) { if (row && row[c] && E.trxKey(row[c].v) === E.trxKey(trx)) n++; });
  return n;
}

ta('Import never adds a TRX ID that RAW data has, even written differently, and checks after writing', function () {
  var d = demoStore();
  return d.store.loadRaw().then(function (raw) {
    var old = raw.recs[3].trx;
    var grid = [EXPORT_HEAD,
      ex(' ' + old.toLowerCase(), 'PAYMENT', 'Approved', '10/12/2026', '10:00:00', 100, 98.5, '111'),
      ex('TX-9900001', 'PAYMENT', 'Approved', '10/12/2026', '11:00:00', 100, 98.5, '111'),
      ex('TX-9900001', 'PAYMENT', 'Approved', '10/12/2026', '11:00:00', 100, 98.5, '111'),
      ex('TX-9900002', 'REFUND', 'Approved', '10/12/2026', '12:00:00', 10, 9.85, '111')];
    var p = E.planImport(grid, RH, 20261211);
    return d.store.importRows(p).then(function (out) {
      assert.strictEqual(out.added, 2);
      assert.deepStrictEqual(out.check, { dup: [], missing: 0 });
      assert.strictEqual(trxCount(d.fake, old), 1);
      assert.strictEqual(trxCount(d.fake, 'TX-9900001'), 1);
      return d.store.importRows(p);
    }).then(function (again) {
      assert.strictEqual(again.added, 0, 'importing the same file twice adds nothing');
      assert.strictEqual(trxCount(d.fake, 'TX-9900002'), 1);
    });
  });
});

ta('Import stops and writes nothing when someone pastes the same TRX ID while it runs', function () {
  var d = demoStore(), sh = d.fake.books.raw.sheets[0], c = FK.RAW_HEADER.indexOf('TRX ID');
  var realFetch = d.fake.fetch, pasted = false;
  d.store.client.fetch = function (url, init) {
    var m = /ranges='RAW data'!A(\d+):[A-Z]+\d+&ranges='RAW data'!A\d+:[A-Z]+\d+&/.exec(decodeURIComponent(url));
    if (!pasted && m && +m[1] > 2) {   // the tool is checking that its target rows are empty: it has read RAW data already
      pasted = true;   // someone pastes TX-9900003 further down, after the tool read RAW data
      var r = sh.cells.length + 40; sh.cells[r] = []; sh.cells[r][c] = { v: 'TX-9900003' };
    }
    return realFetch(url, init);
  };
  var grid = [EXPORT_HEAD, ex('TX-9900003', 'PAYMENT', 'Approved', '10/12/2026', '10:00:00', 100, 98.5, '111')];
  var before = sh.cells.length;
  return d.store.importRows(E.planImport(grid, RH, 20261211)).then(function () { throw new Error('should stop'); }, function (e) {
    assert.ok(pasted, 'the paste was simulated');
    assert.ok(/added to RAW data by someone else/.test(e.message), e.message);
    assert.strictEqual(trxCount(d.fake, 'TX-9900003'), 1);
  });
});

t('Kashier fee columns go to Rate % and VAT on import', function () {
  var head = EXPORT_HEAD.concat(['PCC Selling Rate', 'PCC Vat']);
  var p = E.planImport([head, ex('TX-3000001', 'PAYMENT', 'Approved', '05/12/2026', '10:00:00', 1350, 1326.91, '111').concat([1.5, 2.84])], RH, 20261211);
  assert.strictEqual(p.rows[0].values[RH.indexOf('rate %')], 1.5);
  assert.strictEqual(p.rows[0].values[RH.indexOf('vat')], 2.84);
  assert.strictEqual(p.unmatched.indexOf('PCC Selling Rate'), -1);
});

t('Sales file with an "ACCOUNT OWNER NAME" header reads it as the account holder', function () {
  var g = [['Brand name', 'TID', 'BANK NAME', 'ACCOUNT NUMBER', 'ACCOUNT OWNER NAME', 'Date range', ''],
    ['Demo Shop', '11112222333', 'NBE', '0001112223334445', 'Demo Owner', '14 to 27 December', ''],
    ['Other Shop', '11112222444', 'CIB', '100000000001', 'Second Owner', '17 to 20 December', 'Returned amounts']];
  var p = E.parseSalesGrid(g, E.bankState([]), 20261228);
  assert.strictEqual(p.lines.length, 2);
  assert.strictEqual(p.lines[0].holder, 'Demo Owner');
  assert.strictEqual(p.lines[0].account, '0001112223334445');
  assert.strictEqual(p.lines[1].from, 20261217); assert.strictEqual(p.lines[1].to, 20261220);
});

t('Rate % worked out from amount, VAT and Settlement Amount when the export leaves it empty; Rate EGP = amount x Rate %', function () {
  // real 20-Dec rows: 36 / VAT 0.08 / 35.38 -> 1.5; 55 / 0.20 / 53.37 -> 2.6; 25 / 0.05 / 24.57 ties to several rates
  assert.strictEqual(E.deriveRate(36, 0.08, 35.38), 1.5);
  assert.strictEqual(E.deriveRate(55, 0.2, 53.37), 2.6);
  assert.ok(isNaN(E.deriveRate(25, 0.05, 24.57)), 'small amount: more than one rate ties');
  assert.strictEqual(E.deriveRate(25, 0.05, 24.57, { 1.5: 1, 2.6: 1 }), 1.5, 'the one rate the sheet uses wins');
  assert.ok(isNaN(E.deriveRate(100, 0.2, 80)), 'a 19.8% "rate" is not a card rate: kept only in (0, 10]');
  assert.ok(isNaN(E.deriveRate(100, '', 98.3)), 'no VAT, no rate');
  assert.strictEqual(E.rateEgp(123, 1.5), 1.84); assert.strictEqual(E.rateEgp(4800, 1.5), 72); assert.strictEqual(E.rateEgp(55, 2.6), 1.43);
  var head = EXPORT_HEAD.concat(['PCC Selling Rate', 'PCC Vat']);
  var p = E.planImport([head,
    ex('TX-3000001', 'PAYMENT', 'Approved', '05/12/2026', '10:00:00', 1350, 1326.91, '111').concat([1.5, 2.84]),
    ex('TX-3000002', 'PAYMENT', 'Approved', '05/12/2026', '11:00:00', 36, 35.38, '111').concat(['', 0.08]),
    ex('TX-3000003', 'PAYMENT', 'Approved', '05/12/2026', '12:00:00', 50, 40, '111').concat(['', 0.1])], RH, 20261211);
  var v = function (i, c) { return p.rows[i].values[RH.indexOf(c)]; };
  assert.strictEqual(v(0, 'rate %'), 1.5); assert.strictEqual(v(0, 'rate egp'), 20.25);
  assert.strictEqual(v(1, 'rate %'), 1.5); assert.strictEqual(v(1, 'rate egp'), 0.54);
  assert.strictEqual(v(2, 'rate %'), '', 'does not tie: stays empty'); assert.strictEqual(v(2, 'rate egp'), '');
  assert.strictEqual(p.rateDerived, 1); assert.strictEqual(p.rateEmpty, 1); assert.strictEqual(p.egpFilled, 2);
});

ta('Fill Rate % and Rate EGP from the sheet itself: only empty cells, only when it ties, checked after writing', function () {
  var d = demoStore(), sh = d.fake.books.raw.sheets[0], H = FK.RAW_HEADER;
  var cT = H.indexOf('TRX ID'), cR = H.indexOf('Rate %'), cE = H.indexOf('Rate EGP'), cV = H.indexOf('VAT'), cA = H.indexOf('amount'), cS = H.indexOf('Settlement Amount');
  var picked = [];
  for (var r = 1; r < sh.cells.length && picked.length < 5; r++) {
    var row = sh.cells[r];
    if (row && row[cT] && /^TX-/.test(row[cT].v) && row[cV] && row[cA].v > 0) picked.push(r);
  }
  picked.forEach(function (r, i) { delete sh.cells[r][cR]; if (i === 4) sh.cells[r][cS] = { v: sh.cells[r][cS].v - 5 }; });
  sh.cells[picked[3]][cE] = { v: 9.99 };   // a Rate EGP someone typed stays as it is
  var before = JSON.stringify(sh.cells.map(function (row) { return row && [row[cA], row[cV], row[cS], row[H.indexOf('Settleted')]]; }));
  return d.store.fillFromSheet().then(function (out) {
    assert.deepStrictEqual(out.bad, []);
    assert.ok(out.written > 100, 'every row with a rate gets Rate EGP (' + out.written + ')');
    assert.ok(out.skip.some(function (x) { return x.row === picked[4] + 1; }), 'the row that does not tie is left empty');
    picked.slice(0, 4).forEach(function (r) { assert.strictEqual(sh.cells[r][cR].v, 1.5); });
    assert.ok(!sh.cells[picked[4]][cR], 'no Rate % where the amounts do not tie');
    assert.strictEqual(sh.cells[picked[0]][cE].v, E.rateEgp(sh.cells[picked[0]][cA].v, 1.5));
    assert.strictEqual(sh.cells[picked[3]][cE].v, 9.99);
    assert.strictEqual(JSON.stringify(sh.cells.map(function (row) { return row && [row[cA], row[cV], row[cS], row[H.indexOf('Settleted')]]; })), before, 'amounts, VAT and Settleted untouched');
    return d.store.fillFromSheet();
  }).then(function (again) { assert.strictEqual(again.written, 0, 'second run writes nothing'); });
});

ta('Fill Rate % and VAT: only empty cells, only rows whose amounts tie, checked after writing', function () {
  var d = demoStore(), sh = d.fake.books.raw.sheets[0], H = FK.RAW_HEADER;
  var cT = H.indexOf('TRX ID'), cR = H.indexOf('Rate %'), cV = H.indexOf('VAT'), cA = H.indexOf('amount'), cS = H.indexOf('Settlement Amount');
  var head = EXPORT_HEAD.concat(['PCC Selling Rate', 'PCC Vat']), grid = [head], picked = [];
  for (var r = 1; r < sh.cells.length && picked.length < 6; r++) {
    var row = sh.cells[r];
    if (!row || !row[cT] || !/^TX-/.test(row[cT].v) || !row[cV]) continue;
    picked.push({ r: r, trx: row[cT].v, rate: row[cR].v, vat: row[cV].v });
  }
  // rows 0-3 lose Rate % and VAT; row 4 keeps them; row 5 loses them but the file has a wrong VAT (does not tie)
  picked.forEach(function (x, i) { if (i !== 4) { delete sh.cells[x.r][cR]; delete sh.cells[x.r][cV]; } });
  picked.forEach(function (x, i) {
    grid.push(ex(x.trx, 'PAYMENT', 'Approved', '05/12/2026', '10:00:00', 1, 1, '111').concat([x.rate, i === 5 ? x.vat + 1 : x.vat]));
  });
  var before = JSON.stringify(sh.cells.map(function (row) { return row && [row[cA], row[cS], row[H.indexOf('Settleted')]]; }));
  return d.store.fillRates(E.planImport(grid, RH, 20261211)).then(function (out) {
    assert.strictEqual(out.written, 4); assert.strictEqual(out.done, 1); assert.strictEqual(out.skip.length, 1);
    assert.ok(/not the Settlement Amount/.test(out.skip[0].why), out.skip[0].why);
    assert.deepStrictEqual(out.bad, []);
    picked.forEach(function (x, i) {
      var row = sh.cells[x.r];
      if (i < 5) { assert.strictEqual(row[cR].v, x.rate); assert.strictEqual(row[cV].v, x.vat); }
      else assert.ok(!row[cR] && !row[cV], 'the row that does not tie stays empty');
    });
    assert.strictEqual(JSON.stringify(sh.cells.map(function (row) { return row && [row[cA], row[cS], row[H.indexOf('Settleted')]]; })), before, 'amounts and Settleted untouched');
    return d.store.fillRates(E.planImport(grid, RH, 20261211));
  }).then(function (again) { assert.strictEqual(again.written, 0, 'second run writes nothing'); });
});

ta('Mark paid with hundreds of scattered rows: short URLs only, all rows stamped; Undo of a stopped payout', function () {
  var SH = require('../js/sheets.js');
  var fake = new FK.FakeSheets({ user: 'you@example.com', maxUrl: 450 });
  var books = FK.demoBooks(E, 20261211, { seed: 7 });
  fake.addBook('raw', books.raw); fake.addBook('log', books.log);
  var client = new SH.SheetsClient({ fetch: fake.fetch, getToken: function () { return 't'; }, rangeChars: 250 });
  var store = new SH.Store(client, { sheetId: 'raw', logId: 'log', rawTab: 'RAW data' }, function () { return 'you@example.com'; });
  return store.loadRaw().then(function (raw) {
    var idx = E.tidIndex(raw.recs, raw.todayKey), tid = Object.keys(idx).filter(function (t) { return idx[t].unpaidN; })
      .sort(function (a, b) { return idx[b].unpaidN - idx[a].unpaidN; })[0];
    var L = { row: 1, tid: tid, from: idx[tid].firstUnpaid, to: idx[tid].lastUnpaid, adjC: 0, adjInvalid: false, adjReason: '', brand: 'B',
      bankName: 'NBE', bankCode: 'NBE', account: '123', holder: 'H', accountIsNumber: false, noBank: false, done: false };
    var ctx = { todayKey: raw.todayKey, lastDataKey: raw.lastDataKey, paidAdj: {} };
    var res = E.computeLines([L], raw.recs, ctx);
    var runs = E.rowRuns(res[0].rowsToStamp).length;
    assert.ok(runs > 5, 'rows are scattered (' + runs + ' runs)');
    return store.settle({ lines: [L], expected: res, payKey: raw.todayKey, source: 'test' }).then(function (out) {
      assert.strictEqual(out.notConfirmed, 0);
      assert.ok(fake.calls.every(function (c) { return c.url.length <= 450 || c.method !== 'GET'; }), 'no long URL');
      return store.loadRaw().then(function (r2) {
        var still = r2.recs.filter(function (x) { return res[0].rowsToStamp.indexOf(x.row) >= 0 && !x.paid; });
        assert.strictEqual(still.length, 0, 'every row stamped');
        return store.loadLog();
      });
    }).then(function (log) {
      assert.strictEqual(log.payouts[log.payouts.length - 1].status, 'PAID');
    });
  });
});

ta('A payout that stopped before marking rows (like 13 Dec) can be undone: log says REVERSED, RAW data untouched', function () {
  var SH = require('../js/sheets.js');
  var fake = new FK.FakeSheets({ user: 'you@example.com', maxUrl: 450 });
  var books = FK.demoBooks(E, 20261211, { seed: 7 });
  fake.addBook('raw', books.raw); fake.addBook('log', books.log);
  var client = new SH.SheetsClient({ fetch: fake.fetch, getToken: function () { return 't'; }, rangeChars: 250 });
  var store = new SH.Store(client, { sheetId: 'raw', logId: 'log', rawTab: 'RAW data' }, function () { return 'you@example.com'; });
  var res, L, before;
  return store.loadRaw().then(function (raw) {
    var idx = E.tidIndex(raw.recs, raw.todayKey), tid = Object.keys(idx).filter(function (t) { return idx[t].unpaidN; })
      .sort(function (a, b) { return idx[b].unpaidN - idx[a].unpaidN; })[0];
    L = { row: 1, tid: tid, from: idx[tid].firstUnpaid, to: idx[tid].lastUnpaid, adjC: 0, adjInvalid: false, adjReason: '', brand: 'B',
      bankName: 'NBE', bankCode: 'NBE', account: '123', holder: 'H', accountIsNumber: false, noBank: false, done: false };
    res = E.computeLines([L], raw.recs, { todayKey: raw.todayKey, lastDataKey: raw.lastDataKey, paidAdj: {} });
    before = JSON.stringify(fake.books.raw.sheets[0].cells);
    // the read before marking fails like Jimy's long URL did (a bare network error, every retry)
    for (var k = 0; k < 6; k++) fake.failNext.push({ match: /valueRenderOption=FORMULA/, network: true });
    return store.settle({ lines: [L], expected: res, payKey: raw.todayKey, source: 'test' }).then(function () { throw new Error('should stop'); }, function (e) {
      assert.ok(/No connection/.test(e.message));
    });
  }).then(function () {
    assert.strictEqual(JSON.stringify(fake.books.raw.sheets[0].cells), before, 'RAW data not touched');
    fake.failNext = [];
    return store.loadLog();
  }).then(function (log) {
    var p = log.payouts[log.payouts.length - 1];
    assert.strictEqual(p.status, 'STAMPING');
    return store.reverse(p.batch, null, 'Stopped: no connection').then(function (rv) {
      assert.strictEqual(rv.trx, 0); assert.strictEqual(rv.never, res[0].rowsToStamp.length); assert.strictEqual(rv.skipped.length, 0);
      assert.strictEqual(JSON.stringify(fake.books.raw.sheets[0].cells), before, 'still not touched');
      return store.loadLog();
    });
  }).then(function (log) {
    assert.strictEqual(log.payouts[log.payouts.length - 1].status, 'REVERSED');
  });
});

asyncTests.reduce(function (p, x) {
  return p.then(function () { return x[1](); }).then(function () { n++; console.log('ok  ' + x[0]); });
}, Promise.resolve()).then(function () { console.log(n + ' engine checks passed'); }, function (e) { console.error('FAIL', e && e.stack || e); process.exitCode = 1; });
