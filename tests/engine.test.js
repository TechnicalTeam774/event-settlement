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
  assert.ok(r.notes.some(function (x) { return x.k === 'W' && /Sales file says 500\.00, the tool counts 0\.00/.test(x.t); }));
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
  assert.strictEqual(out.lines[3].bankGuessed, true);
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

console.log(n + ' engine checks passed');
