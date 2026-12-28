/*!
 * Event Settlement - engine
 * Pure settlement logic: no DOM, no network. Runs in the browser and in Node tests.
 * Kashier Financial Operations
 *
 * RULES
 *  - A transaction counts on its own calendar date (no midnight cut-off).
 *  - A row whose "Settleted" cell is anything other than "0" / empty is PAID and is never counted again.
 *  - The same TRX ID (TX-...) on more than one row is counted once.
 *  - Only Approved PAYMENT and REFUND rows carry money. VOID, REVERSAL and anything not Approved are
 *    never counted (a REFUND always reduces the amount, whatever sign the export gives it).
 *  - Payout date written in "Settleted" as text "dd-Mon yyyy", e.g. "23-Nov 2026" (the team's format).
 */
(function (root) {
// == PURE START ==
var ES_EPOCH = Date.UTC(1899, 11, 30);
var ES_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var ES_MON_IDX = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
var ES_AR_MONTHS = [['يناير', 1], ['فبراير', 2], ['مارس', 3], ['ابريل', 4], ['مايو', 5], ['يونيو', 6],
  ['يوليو', 7], ['اغسطس', 8], ['سبتمبر', 9], ['اكتوبر', 10], ['نوفمبر', 11], ['ديسمبر', 12]];
// Seeded from the Event_01_Batch_23_Nov_2026 bank file. The Banks tab of the Payout Log adds more.
var ES_BANK_SEED = [
  ['NBE', 'NBE'], ['CIB', 'CIB'], ['Banque Misr', 'MISR'], ['bank masr', 'MISR'], ['MISR', 'MISR'],
  ['HSBC', 'HSBC'], ['vodafone cash', 'MIDG'], ['MIDG', 'MIDG'],
  ['البنك العربي الافريقي الدولي', 'AAIB'], ['البنك العربي الافريقي', 'AAIB'], ['AAIB', 'AAIB'],
  ['مصرف ابو ظبي الاسلامي', 'ADIB'], ['ADIB', 'ADIB'], ['Al Baraka Bank', 'ABRK'], ['ABRK', 'ABRK'],
  ['NBK', 'NBK'], ['فيصل الاسلامي', 'FAIB'], ['FAIB', 'FAIB'],
  ['BM', 'MISR'], ['بنك مصر', 'MISR'], ['البنك الاهلي', 'NBE'], ['البنك الاهلي المصري', 'NBE'],
  ['البنك التجاري الدولي', 'CIB'], ['فودافون كاش', 'MIDG']
];
// Wallets: Vodafone Cash, Etisalat (e&) Cash, Orange Cash, WE Pay ... all go through one code, MEEZA Digital (MIDG).
ES_BANK_SEED = ES_BANK_SEED.concat([
  ['etisalat cash', 'MIDG'], ['e& cash', 'MIDG'], ['e&cash', 'MIDG'], ['orange cash', 'MIDG'], ['we pay', 'MIDG'], ['wepay', 'MIDG'],
  ['vodafone', 'MIDG'], ['etisalat', 'MIDG'], ['orange', 'MIDG'], ['wallet', 'MIDG'], ['meeza digital', 'MIDG'], ['meeza', 'MIDG'],
  ['اتصالات كاش', 'MIDG'], ['اورنج كاش', 'MIDG'], ['وي باي', 'MIDG'], ['محفظه', 'MIDG'], ['محفظة', 'MIDG'], ['فودافون', 'MIDG'],
  ['العربي الافريقي', 'AAIB'], ['البنك العربي الأفريقي', 'AAIB'], ['arab african', 'AAIB'],
  ['banque du caire', 'BDC'], ['bank of alexandria', 'BOA'], ['alex bank', 'BOA'], ['alexbank', 'BOA'],
  ['first abu dhabi bank', 'FAB'], ['التجاري وفا', 'BBE'], ['التجاري وفا بنك', 'BBE'], ['attijariwafa', 'BBE'],
  ['arab investment bank', 'AIB'], ['ahly united bank', 'AUB'], ['misr iran development bank', 'MIDB'],
  ['الاهلي', 'NBE'], ['بنك الاهلي', 'NBE'], ['الاهلي المصري', 'NBE'], ['ahly', 'NBE'], ['al ahly', 'NBE'],
  ['banque misr', 'MISR'], ['bank misr', 'MISR'], ['qnb alahli', 'QNB'], ['adib', 'ADIB'], ['cib egypt', 'CIB']
]);

/** Banks in Egypt: [code used in the bank file, SWIFT BIC, English name, Arabic name] (CBE bank branches file). */
var ES_BANKS = [
["AAIB", "ARAIEGCXXXX", "Arab African International Bank", "البنك العربى الافريقى الدولى"],
["ABC", "EAABEGCXXXX", "Arab Banking Corporation - Egypt S.A.E", "بنك المؤسسة العربية المصرفية – مصر"],
["ABK", "ECBAEGCAXXX", "Al Ahli Bank of Kuwait – Egypt", "بنك الأهلي الكويتي - مصر"],
["ABRK", "ABRKEGCAXXX", "Al Baraka Bank Egypt B.S.C.", "بنك البركة - مصر"],
["ADCB", "ADCBEGCXXXX", "Abu Dhabi Commercial Bank - Egypt", "بنك ابو ظبى التجارى – مصر"],
["ADIB", "ABDIEGCAXXX", "Abu Dhabi Islamic Bank – Egypt", "بنك أبو ظبى الاسلامى - مصر"],
["AIB", "AINBEGCAXXX", "BANK NXT", "بنك نكست التجاري"],
["ARAB", "ARABEGCXXXX", "Arab Bank PLC", "البنك العربى"],
["ARIB", "ARIBEGCXXXX", "Arab International Bank", "المصرف العربي الدولي"],
["AUB", "DEIBEGCXXXX", "Ahli United Bank", "البنك الأهلي المتحد"],
["BBE", "BCBIEGCXXXX", "Attijariwafa Bank Egypt", "التجاري وفابنك إيجيبت ش.م.م"],
["BDC", "BCAIEGCXXXX", "Banque Du Caire", "بنك القاهرة"],
["BOA", "ALEXEGCXXXX", "Alex Bank Egypt", "بنك الأسكندرية"],
["CAE", "AGRIEGCXXXX", "Credit Agricole Egypt S.A.E", "بنك كريدى أجريكول"],
["CBE", "CBEGEGCXXXX", "Central Bank Of Egypt", "البنك المركزي المصري"],
["CIB", "CIBEEGCXXXX", "Commercial International Bank - Egypt S.A.E", "البنك التجارى الدولى"],
["CITI", "CITIEGCXXXX", "Citi Bank N.A. Egypt", "سيتي بنك ان ايه - مصر"],
["EALB", "ARLBEGCAXXX", "Egyptian Arab Land Bank", "البنك العقارى المصرى العربى"],
["EDBE", "EXDEEGCXXXX", "Export Development Bank of Egypt", "البنك المصرى لتنمية الصادرات"],
["EGB", "EGGBEGCAXXX", "Egyptian Gulf Bank", "البنك المصرى الخليجى"],
["ENBD", "EBILEGCXXXX", "Emirates National Bank of Dubai", "بنك الإمارات دبي الوطنى"],
["FAAE", "FAAEEGCXXXX", "Financial Affairs Authority", "هيئة الشئون المالية"],
["FAB", "NBADEGCAXXX", "FAB Misr S.A.E.", "بنك أبو ظبي الأول – مصر"],
["FAIB", "FIEGEGCXXXX", "Faisal Islamic Bank of Egypt", "بنك فيصل الإسلامى المصرى"],
["HDB", "HDBKEGCAXXX", "Housing And Development Bank", "بنك التعمير والإسكان"],
["HSBC", "EBBKEGCXXXX", "HSBC Bank Egypt S.A.E", "بنك اتش اس بى سى مصر"],
["IDB", "DIBBEGCAXXX", "Industrial Development Bank", "بنك التنمية الصناعية"],
["MASH", "MSHQEGCAXXX", "Mashreq Bank", "بنك المشرق"],
["MCDR", "MCSDEGCAXXX", "Misr for Central Clearing Depository and Registry", "شركه مصر المقاصه"],
["MIDB", "MIDBEGCXXXX", "MIDBANK", "ميد بنك"],
["MIDG", "MDIGEGCXXXX", "MEEZA Digital", "ميزه ديجيتال"],
["MISR", "BMISEGCXXXX", "Banque Misr", "بنك مصر"],
["NBE", "NBEGEGCXXXX", "National Bank of Egypt", "البنك الأهلي المصري"],
["NBG", "ETHNEGCAXXX", "National Bank of Greece", "البنك الأهلي اليوناني"],
["NBK", "WABAEGCXXXX", "National Bank of Kuwait – Egypt", "بنك الكويت الوطنى - مصر"],
["NIB", "NINBEGCAXXX", "National Investment Bank", "بنك الاستثمار القومى"],
["NSB", "NSOBEGC1XXX", "Nasser Social Bank", "بنك ناصر الاجتماعي"],
["PDAC", "BDACEGCAXXX", "Agricultural Bank of Egypt", "البنك الزراعي المصري"],
["POST", "PSTEEGCXXXX", "Egypt Post", "البريد المصري"],
["QNB", "QNBAEGCXXXX", "Qatar National Bank Alahli", "بنك قطر الوطنى الأهلى"],
["SAIB", "SBNKEGCXXXX", "Societe Arabe Internationale De Banque", "بنك الشركة العربية المصرفية الدولية"],
["SCB", "SUCAEGCXXXX", "Suez Canal Bank", "بنك قناة السويس"],
["SCBE", "SCBLEGCAXXX", "Standard Chartered", "ستاندرد تشارترد"],
["UB", "UBOEEGCXXXX", "The United Bank", "المصرف المتحد"]
];
ES_BANKS.forEach(function (b) { ES_BANK_SEED.push([b[0], b[0]], [b[2], b[0]], [b[3], b[0]]); });
// names Sales writes for these banks (Jimy, 14 Dec 2026)
ES_BANK_SEED.push(['EG bank', 'EGB'], ['E-Bank', 'EDBE'], ['E Bank', 'EDBE'], ['EBank', 'EDBE'], ['Arab Bank', 'ARAB'],
  ['Abu Dhabi Islamic Bank', 'ADIB']);
var ES_SWIFT = {};
ES_BANKS.forEach(function (b) { ES_SWIFT[b[0]] = b[1]; });

/** Bank file layout (Banque Misr bulk transfer template, yellow columns = the ones the tool fills). */
var ES_BANK_HEADERS = ['InstructionID', 'EndtoEndId', 'NationalID', 'CreditorName', 'CreditorAccountNumber',
  'CreditorBank', 'CreditorBankBranch', 'TransactionAmount', 'TransactionPurpose', 'Comments', 'Email'];
var ES_BANK_YELLOW = [3, 4, 5, 7];

/** Transaction types that carry money to the vendor. An empty Type (old rows) counts as PAYMENT. */
var ES_MONEY_TYPES = { '': 1, 'PAYMENT': 1, 'REFUND': 1 };
function esTypeOk_(type) { return !!ES_MONEY_TYPES[String(type || '').trim().toUpperCase()]; }
function esApproved_(status) { return /^approved/i.test(String(status || '').trim()); }
/** Counts toward a payout: Approved and PAYMENT/REFUND. */
function esCounts_(r) { return esApproved_(r.status) && esTypeOk_(r.type); }
/** Settlement amount in piasters, a refund always negative. */
function esSignedC_(type, c) { return String(type || '').trim().toUpperCase() === 'REFUND' ? -Math.abs(c) : c; }

/** Same day, `shift` months later or earlier; null if that day does not exist. */
function esShiftMonth_(k, shift) {
  if (!k) return null;
  var p = esKeyParts_(k), m = p.m + shift, y = p.y;
  if (m > 12) { m -= 12; y++; } else if (m < 1) { m += 12; y--; }
  return esValidYMD_(y, m, p.d) ? esKey_(y, m, p.d) : null;
}

function esIsDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }
function esKey_(y, m, d) { return y * 10000 + m * 100 + d; }
function esKeyParts_(k) { return { y: Math.floor(k / 10000), m: Math.floor(k / 100) % 100, d: k % 100 }; }
function esValidYMD_(y, m, d) {
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function esSerialToKey_(serial) {
  var dt = new Date(ES_EPOCH + Math.floor(serial) * 86400000);
  return esKey_(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
function esKeyToSerial_(k) {
  var p = esKeyParts_(k);
  return Math.round((Date.UTC(p.y, p.m - 1, p.d) - ES_EPOCH) / 86400000);
}
function esAddDays_(k, n) { return esSerialToKey_(esKeyToSerial_(k) + n); }
function esKeyLabel_(k) {
  if (!k) return '';
  var p = esKeyParts_(k);
  return ('0' + p.d).slice(-2) + '-' + ES_MON[p.m - 1] + '-' + p.y;
}
/** Payout label written in the Settleted column, in the team's format: "23-Nov 2026". */
function esPayLabel_(k) {
  var p = esKeyParts_(k);
  return ('0' + p.d).slice(-2) + '-' + ES_MON[p.m - 1] + ' ' + p.y;
}
/** dd/mm/yyyy, the way the Kashier export shows dates. */
function esKeyDMY_(k) {
  if (!k) return '';
  var p = esKeyParts_(k);
  return ('0' + p.d).slice(-2) + '/' + ('0' + p.m).slice(-2) + '/' + p.y;
}
/** yyyy-mm-dd for <input type="date">. */
function esKeyISO_(k) {
  if (!k) return '';
  var p = esKeyParts_(k);
  return p.y + '-' + ('0' + p.m).slice(-2) + '-' + ('0' + p.d).slice(-2);
}
function esISOToKey_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m && esValidYMD_(+m[1], +m[2], +m[3]) ? esKey_(+m[1], +m[2], +m[3]) : null;
}
function esFmtC_(c) {
  var neg = c < 0;
  c = Math.abs(Math.round(c));
  var s = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + s + '.' + ('0' + (c % 100)).slice(-2);
}
function esArDigits_(s) {
  return String(s)
    .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
    .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); });
}
function esNormText_(s) {
  return esArDigits_(s === null || s === undefined ? '' : s)
    .replace(/[\u00A0\u2007\u202F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' ')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}
function esNormTid_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') return isFinite(v) ? String(Math.round(v)) : '';
  return esArDigits_(v).replace(/\D/g, '');
}
function esNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : NaN;
  var s = esArDigits_(v === null || v === undefined ? '' : v).replace(/[,\s\u00A0]/g, '');
  if (s === '') return 0;
  var n = Number(s);
  return isFinite(n) ? n : NaN;
}

/** Text date -> yyyymmdd key. order: 'DMY' (Kashier export) or 'MDY'. */
function esParseTextDate_(s, order) {
  s = esArDigits_(s === null || s === undefined ? '' : s).replace(/\u00A0/g, ' ').trim();
  if (!s) return null;
  var m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?:[\sT].*)?$/.exec(s);
  if (m) {
    var a = +m[1], b = +m[2], y = +m[3];
    if (y < 100) y += 2000;
    var d = order === 'MDY' ? b : a, mo = order === 'MDY' ? a : b;
    return esValidYMD_(y, mo, d) ? esKey_(y, mo, d) : null;
  }
  m = /^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})(?:[\sT].*)?$/.exec(s);
  if (m) return esValidYMD_(+m[1], +m[2], +m[3]) ? esKey_(+m[1], +m[2], +m[3]) : null;
  m = /^(\d{1,2})[\s\-.]*([A-Za-z]{3})[A-Za-z]*[\s\-.,]*(\d{4})/.exec(s);
  if (m) {
    var mo2 = ES_MON_IDX[m[2].toLowerCase()];
    return mo2 && esValidYMD_(+m[3], mo2, +m[1]) ? esKey_(+m[3], mo2, +m[1]) : null;
  }
  return null;
}

/** "h:mm:ss" (optionally AM/PM) -> day fraction, or null. */
function esParseTime_(v) {
  if (typeof v === 'number') return v >= 0 && v < 1 ? v : null;
  var m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(String(v));
  if (!m) return null;
  var h = +m[1], mi = +m[2], s = m[3] ? +m[3] : 0, ap = m[4] ? m[4].toLowerCase() : '';
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || mi > 59 || s > 59) return null;
  return (h * 3600 + mi * 60 + s) / 86400;
}
function esTimeLabel_(v) {
  var f = esParseTime_(v);
  if (f === null) return v === null || v === undefined ? '' : String(v);
  var t = Math.round(f * 86400), h = Math.floor(t / 3600), mi = Math.floor(t / 60) % 60, s = t % 60;
  return ('0' + h).slice(-2) + ':' + ('0' + mi).slice(-2) + ':' + ('0' + s).slice(-2);
}

/**
 * Sales "Days to settle" text -> {from, to} keys, or {error}.
 * Handles: "19-20-21-22 Novamber", "19-20 Nov", "from 13 till 21 november",
 * "19/11 - 22/11", "من 13 لحد 21 نوفمبر", "28 November till 2 December".
 * Non-consecutive day lists are rejected (one line per date range).
 */
function esParseDays_(text, todayKey) {
  var raw = String(text === null || text === undefined ? '' : text).trim();
  var s = esNormText_(raw);
  var fail = function (why) { return { error: why + ' in "' + raw + '": fill From and To' }; };
  if (!s) return { error: 'Days to settle is empty: fill From and To' };
  var m;

  // A) numeric day/month tokens: 19/11, 19/11/2026, 19.11
  var tok = [], re = /(\d{1,2})\s*[\/.]\s*(\d{1,2})(?:\s*[\/.]\s*(\d{4}|\d{2}))?/g;
  while ((m = re.exec(s)) !== null) {
    var yy = m[3] ? +m[3] : null;
    if (yy !== null && yy < 100) yy += 2000;
    tok.push({ d: +m[1], m: +m[2], y: yy, start: m.index, end: m.index + m[0].length });
  }
  if (tok.length) {
    var rest = s;
    for (var i = tok.length - 1; i >= 0; i--) rest = rest.slice(0, tok[i].start) + ' ' + rest.slice(tok[i].end);
    if (/\d/.test(rest)) return fail('Mixed day formats');
    return esDaysResult_(tok, tok.length === 2, raw, todayKey);
  }

  // B) month names (English, any spelling that starts right, or Arabic)
  var months = [], enRe = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/g;
  while ((m = enRe.exec(s)) !== null) {
    if (m.index > 0 && /[a-z]/.test(s.charAt(m.index - 1))) continue;
    months.push({ pos: m.index, end: m.index + m[0].length, m: ES_MON_IDX[m[1]] });
  }
  ES_AR_MONTHS.forEach(function (p) {
    var at = s.indexOf(p[0]);
    while (at >= 0) { months.push({ pos: at, end: at + p[0].length, m: p[1] }); at = s.indexOf(p[0], at + 1); }
  });
  if (!months.length) return fail('No month');
  months.sort(function (a, b) { return a.pos - b.pos; });

  var year = null, ym = /(^|\D)(20\d{2})(?!\d)/.exec(s);
  if (ym) year = +ym[2];
  var s2 = s.replace(/(^|\D)(20\d{2})(?!\d)/g, function (all, pre) { return pre + '    '; });
  var days = [], dRe = /\d+/g;
  while ((m = dRe.exec(s2)) !== null) {
    var dn = +m[0];
    if (m[0].length > 2 || dn < 1 || dn > 31) return fail('Unexpected number');
    days.push({ d: dn, start: m.index, end: m.index + m[0].length });
  }
  if (!days.length) return fail('No day numbers');
  // each day takes the closest month name ("19 Nov", "Nov 19"); on a tie, the one after it
  days.forEach(function (x) {
    var best = null, bestDist = Infinity;
    months.forEach(function (mo) {
      var dist = mo.pos >= x.end ? mo.pos - x.end : (mo.end <= x.start ? x.start - mo.end + 0.5 : 0);
      if (dist < bestDist) { bestDist = dist; best = mo; }
    });
    x.m = best.m;
    x.y = year;
  });
  var isRange = /(^|[^a-z])(from|till|til|until|to|thru|through)([^a-z]|$)|حتي|لحد|الي/.test(s);
  if (!isRange && days.length === 2 && /[-\u2013\u2014]/.test(s.slice(days[0].end, days[1].start))) isRange = true;
  return esDaysResult_(days, isRange, raw, todayKey);
}

function esDaysResult_(items, isRange, raw, todayKey) {
  var fail = function (why) { return { error: why + ' in "' + raw + '": fill From and To' }; };
  var ty = Math.floor(todayKey / 10000);
  var hasYear = items.some(function (it) { return !!it.y; });
  var build = function (baseYear) {
    var keys = [], yr = baseYear, prevM = 0;
    for (var i = 0; i < items.length; i++) {
      var it = items[i], y = it.y || yr;
      if (!it.y && prevM && it.m < prevM) { y = y + 1; yr = y; } // crossed year end (Dec -> Jan)
      if (!esValidYMD_(y, it.m, it.d)) return null;
      keys.push(esKey_(y, it.m, it.d));
      prevM = it.m;
    }
    return keys;
  };
  var keys = build(ty);
  if (!keys) return fail('Invalid date');
  if (!hasYear && keys[0] > todayKey) {
    var prev = build(ty - 1);
    if (prev) keys = prev;
  }
  var from, to;
  if (keys.length === 1) {
    from = to = keys[0];
  } else if (isRange && keys.length === 2) {
    from = keys[0]; to = keys[1];
  } else {
    var sorted = keys.slice().sort(function (a, b) { return a - b; });
    for (var j = 1; j < sorted.length; j++) {
      if (sorted[j] !== sorted[j - 1] && sorted[j] !== esAddDays_(sorted[j - 1], 1)) {
        return { error: 'Days are not consecutive in "' + raw + '": use one line per date range' };
      }
    }
    from = sorted[0]; to = sorted[sorted.length - 1];
  }
  if (from > to) return fail('From is after To');
  return { from: from, to: to };
}

/** Bank name -> code lookup state from [name, code] pairs. */
function esBankState_(pairs) {
  var st = { bankMap: {}, codes: {}, list: [] };
  (pairs || []).forEach(function (p) {
    var name = String(p[0] === null || p[0] === undefined ? '' : p[0]).trim();
    var code = String(p[1] === null || p[1] === undefined ? '' : p[1]).trim().toUpperCase();
    if (!name || !code) return;
    st.bankMap[esNormText_(name)] = code;
    if (!st.codes[code]) st.list.push(code);
    st.codes[code] = 1;
  });
  st.list.sort();
  return st;
}

function esBankCode_(name, st) {
  var n = esNormText_(name);
  if (!n) return '';
  if (st.bankMap[n]) return st.bankMap[n];
  var up = String(name).trim().toUpperCase();
  return st.codes[up] ? up : '';
}

var ES_BANK_STOP = { 'bank': 1, 'banque': 1, 'the': 1, 'of': 1, 'egypt': 1, 's': 1, 'a': 1, 'e': 1, 'sae': 1, 'plc': 1, 'bsc': 1,
  'بنك': 1, 'مصرف': 1, 'ش': 1, 'م': 1, 'ايجيبت': 1 };
function esBankTokens_(name) {
  return esNormText_(name).replace(/[\-\u2013\u2014.,()\/&]+/g, ' ').split(' ').map(function (w) {
    return w.length > 3 && w.indexOf('ال') === 0 ? w.slice(2) : w;
  }).filter(function (w) { return w && !ES_BANK_STOP[w]; });
}
/**
 * A bank name that is not in the list exactly: the one bank whose name holds every word typed
 * ("Abu Dhabi Islamic Bank" -> ADIB). Two or more banks fit, or none: '' (the line is blocked).
 * Any name with cash / wallet / كاش / محفظه is a wallet (MIDG).
 */
function esBankGuess_(name) {
  var n = esNormText_(name);
  if (!n) return '';
  if (/(^|\s)(cash|wallet)(\s|$)|كاش|محفظ/.test(n)) return 'MIDG';
  var want = esBankTokens_(name);
  if (!want.length) return '';
  var hit = {};
  ES_BANKS.forEach(function (b) {
    [b[2], b[3]].forEach(function (full) {
      var have = esBankTokens_(full);
      if (want.every(function (w) { return have.indexOf(w) >= 0; })) hit[b[0]] = 1;
    });
  });
  var codes = Object.keys(hit);
  return codes.length === 1 ? codes[0] : '';
}

/** Every bank code whose English or Arabic name holds all the words typed. */
function esBankHits_(name) {
  var want = esBankTokens_(name), hit = {};
  if (!want.length) return [];
  ES_BANKS.forEach(function (b) {
    [b[2], b[3]].forEach(function (full) {
      var have = esBankTokens_(full);
      if (want.every(function (w) { return have.indexOf(w) >= 0; })) hit[b[0]] = 1;
    });
  });
  return Object.keys(hit).sort();
}

/** One bank by its file code: {code, swift, en, ar} or null. */
function esBankInfo_(code) {
  var c = String(code || '').trim().toUpperCase();
  for (var i = 0; i < ES_BANKS.length; i++) if (ES_BANKS[i][0] === c) return { code: c, swift: ES_BANKS[i][1], en: ES_BANKS[i][2], ar: ES_BANKS[i][3] };
  return null;
}

/**
 * A bank name as a person types it (English or Arabic, or the code itself) -> the code for the bank file.
 * {code, how: 'list' (Banks tab / known name or code) | 'name' (one bank's name holds every word) | '',
 *  matches: [codes] when more than one bank fits}. Nothing is guessed when two banks fit.
 */
function esBankResolve_(text, st) {
  var raw = String(text === null || text === undefined ? '' : text).trim();
  if (!raw) return { code: '', how: '', matches: [] };
  var n = esNormText_(raw);
  for (var i = 0; i < ES_BANKS.length; i++) {
    var b = ES_BANKS[i];
    if (n === esNormText_(b[2]) || n === esNormText_(b[3]) || n === b[0].toLowerCase() || n === b[1].toLowerCase()) return { code: b[0], how: 'list', matches: [b[0]] };
  }
  var known = st ? esBankCode_(raw, st) : '';
  if (known) return { code: known, how: 'list', matches: [known] };
  if (/(^|\s)(cash|wallet)(\s|$)|كاش|محفظ/.test(n)) return { code: 'MIDG', how: 'name', matches: ['MIDG'] };
  var hits = esBankHits_(raw);
  return hits.length === 1 ? { code: hits[0], how: 'name', matches: hits } : { code: '', how: '', matches: hits };
}

/** TRX ID as a key: no spaces, no leading apostrophe, upper case. Used for every duplicate check. */
function esTrxKey_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[\s\u00A0\u200B-\u200F\uFEFF]/g, '').replace(/^'+/, '').toUpperCase();
}

/**
 * lines: [{row, tid, from, to, done, dateError, manualDates, parsedDates, adjC, adjInvalid,
 *          adjReason, bankCode, bankName, account, accountIsNumber, holder, noBank}]
 * recs:  [{row, tid, mid, status, dateKey, dateObj, amtC, paid, paidLabel, batch, dupOf, dupRecs}]
 * ctx:   {todayKey, lastDataKey, paidAdj: {tid: [{batch, adjC}]} from the Payout Log}
 */
function esComputeLines_(lines, recs, ctx) {
  var byTid = {};
  for (var i = 0; i < recs.length; i++) {
    var r = recs[i];
    if (r.tid) (byTid[r.tid] = byTid[r.tid] || []).push(r);
  }
  var groups = {}, overlap = {}, sibling = {};
  lines.forEach(function (L) {
    if (!L.done && !L.coveredBy && L.tid && L.from && L.to) (groups[L.tid] = groups[L.tid] || []).push(L);
  });
  Object.keys(groups).forEach(function (t) {
    var g = groups[t];
    for (var a = 0; a < g.length; a++) {
      for (var b = a + 1; b < g.length; b++) {
        var A = g[a], B = g[b], bag = (A.from <= B.to && B.from <= A.to) ? overlap : sibling;
        (bag[A.row] = bag[A.row] || []).push(B.row);
        (bag[B.row] = bag[B.row] || []).push(A.row);
      }
    }
  });
  return lines.map(function (L) {
    return esComputeLine_(L, byTid[L.tid] || [], overlap[L.row], sibling[L.row], ctx);
  });
}

function esComputeLine_(L, list, overlapRows, siblingRows, ctx) {
  var res = { row: L.row, line: L, status: 'OK', cnt: 0, amtC: 0, finalC: 0, mid: '', rowsToStamp: [], recs: [],
    notesText: '', notes: [] };
  if (L.done) { res.status = 'DONE'; return res; }
  var B = [], W = [], I = [];
  if (!L.tid) B.push('TID missing');
  if (L.dateError) B.push(L.dateError);
  if (L.from && L.to && L.from > L.to) B.push('From is after To');
  if (L.to && L.to > ctx.todayKey) B.push('To date is in the future');
  if (overlapRows) B.push('Same TID with overlapping dates on line ' + overlapRows.join(', '));
  if (L.monthNote) W.push(L.monthNote);
  if (L.trimNote) W.push(L.trimNote);
  if (L.coveredBy) {
    res.status = 'ZERO';
    res.notes = [{ k: 'W', t: 'All these days are already in line ' + L.coveredBy + ' (same TID, same account): counted there, not here' }];
    res.notesText = '\u26A0 ' + res.notes[0].t;
    return res;
  }
  if (L.tid && !list.length) B.push('TID not found in RAW data');
  if (L.adjInvalid) B.push('Adjustment is not a number');
  else if (L.adjC !== 0 && !L.adjReason) B.push('Adjustment needs a reason');
  if (!L.adjInvalid && L.adjC !== 0 && ctx.paidAdj && ctx.paidAdj[L.tid]) {
    var same = ctx.paidAdj[L.tid].filter(function (a) { return a.adjC === L.adjC; });
    if (same.length) W.push('The same adjustment (' + esFmtC_(L.adjC) + ') for this TID was already paid in ' +
      same.map(function (a) { return a.batch; }).join(', ') + '. Make sure it is not a repeat');
  }
  if (L.manualDates) W.push('"Days to settle" not readable: using the From/To typed in the line');
  if (L.salesNotes && L.salesNotes.length) W.push('Note in the Sales file: ' + L.salesNotes.join(' | ') + '. Add it as an adjustment if it changes the amount');
  if (L.accountFixedFrom) W.push('Wallet number written as ' + L.accountFixedFrom + ' in the Sales file; using ' + L.account);
  else if (L.isWallet && L.account && !/^01\d{9}$/.test(L.account)) W.push('Wallet number should be 11 digits starting with 01');
  if (L.parsedDates) I.push('Dates read from "Days to settle"');
  if (L.bankGuessed) W.push('Bank "' + L.bankName + '" read as ' + L.bankCode + '. Check it, then add the name in the Banks tab');

  var mids = {};
  list.forEach(function (r) { if (r.mid) mids[r.mid] = 1; });
  res.mid = Object.keys(mids).join(' / ');
  if (Object.keys(mids).length > 1) W.push('TID appears under more than one MID');

  if (L.from && L.to && list.length) {
    var paid = {}, paidOrder = [], exN = 0, exC = 0, tyN = 0, ty = {}, swN = 0, swC = 0, sw = {}, dupN = 0, outN = 0, outC = 0, outD = {};
    list.forEach(function (r) {
      var inside = r.dateKey && r.dateKey >= L.from && r.dateKey <= L.to;
      if (r.dupOf) { if (inside) dupN++; return; }
      if (inside) {
        if (r.paid) {
          var g = r.paidLabel + (r.batch ? ' [' + r.batch + ']' : '');
          if (!paid[g]) { paid[g] = { n: 0, c: 0 }; paidOrder.push(g); }
          paid[g].n++; paid[g].c += r.amtC;
        } else if (!esCounts_(r)) {
          if (esApproved_(r.status)) { tyN++; ty[r.type.toUpperCase()] = (ty[r.type.toUpperCase()] || 0) + 1; }
          else { exN++; exC += r.amtC; }
        } else {
          res.cnt++; res.amtC += r.amtC; res.rowsToStamp.push(r.row); res.recs.push(r);
          if (r.dupRecs) r.dupRecs.forEach(function (d) { if (!d.paid) res.rowsToStamp.push(d.row); });
        }
      } else if (!r.paid) {
        if (r.dateKey && r.dateKey <= ctx.todayKey && esCounts_(r)) {
          outN++; outC += r.amtC; outD[r.dateKey] = 1;
        }
        if (r.dateObj && r.dateKey && !r.dateVerified && !r.dateFixed) {
          var p = esKeyParts_(r.dateKey);
          if (p.d <= 12 && p.d !== p.m) {
            var sk = esKey_(p.y, p.d, p.m);
            if (sk >= L.from && sk <= L.to) { swN++; swC += r.amtC; sw[esKeyLabel_(r.dateKey)] = 1; }
          }
        }
      }
    });
    paidOrder.forEach(function (g) {
      I.push('Already paid before: ' + paid[g].n + ' trx (' + esFmtC_(paid[g].c) + ') on ' + g);
    });
    if (exN) W.push(exN + ' non-approved trx skipped (' + esFmtC_(exC) + ')');
    if (tyN) I.push(tyN + ' approved ' + Object.keys(ty).join(' / ') + ' not counted (only PAYMENT and REFUND carry money)');
    if (dupN) W.push(dupN + ' duplicate row(s) with the same TRX ID as another row: counted once');
    if (swN) W.push(swN + ' unpaid trx (' + esFmtC_(swC) + ') dated ' + Object.keys(sw).join(', ') +
      ' look like day/month swapped into these dates. Fix the date in RAW data, then check again');
    if (!res.cnt) I.push(paidOrder.length ? 'Everything in these dates is already paid' : 'No transactions for this TID in these dates');
    if (!res.cnt && !paidOrder.length && L.parsedDates) {
      // Sales often types the wrong month ("3,4,5 Novamber" for December): show the same days one month on and back
      [1, -1].forEach(function (shift) {
        var f = esShiftMonth_(L.from, shift), t = esShiftMonth_(L.to, shift);
        if (!f || !t || t > ctx.todayKey) return;
        var n = 0, c = 0;
        list.forEach(function (r) { if (!r.paid && !r.dupOf && esCounts_(r) && r.dateKey >= f && r.dateKey <= t) { n++; c += r.amtC; } });
        if (n) W.push('Nothing in ' + esKeyLabel_(L.from) + ' to ' + esKeyLabel_(L.to) + ', but ' + esKeyLabel_(f) + ' to ' + esKeyLabel_(t) +
          ' has ' + n + ' unpaid trx (' + esFmtC_(c) + '). If Sales meant that month, fix the dates on the line');
      });
    }
    if (ctx.lastDataKey && L.to > ctx.lastDataKey) {
      W.push('RAW data ends on ' + esKeyLabel_(ctx.lastDataKey) + '. Import the missing days first');
    } else if (L.to === ctx.todayKey) {
      W.push('Includes today. Data may be incomplete');
    }
    if (outN) {
      var od = Object.keys(outD).map(Number).sort(function (a, b) { return a - b; });
      I.push('Also unpaid outside these dates: ' + outN + ' trx (' + esFmtC_(outC) + ') from ' +
        esKeyLabel_(od[0]) + (od.length > 1 ? ' to ' + esKeyLabel_(od[od.length - 1]) : ''));
    }
  }
  var badN = 0, badC = 0;
  list.forEach(function (r) {
    if (!r.paid && !r.dupOf && (!r.dateKey || r.dateKey > ctx.todayKey)) { badN++; badC += r.amtC; }
  });
  if (badN) W.push(badN + ' unpaid trx of this TID have a missing or future date (' + esFmtC_(badC) + ')');
  if (siblingRows) I.push('Same TID also on line ' + siblingRows.join(', ') + ' (other dates)');

  res.finalC = res.amtC + (L.adjInvalid ? 0 : L.adjC);
  if (L.salesAmtC !== null && L.salesAmtC !== undefined && L.from && L.to) {
    res.check = esCheckSales_(L, list, ctx.checkKey || ctx.todayKey);
    if (!res.check.ok) W.push('Sales amount check: ' + res.check.text);
  }
  if (!B.length && res.finalC > 0 && !L.noBank) {
    if (!L.bankCode) B.push('Bank "' + L.bankName + '" has no code. Pick the code or add it in the Banks tab');
    if (!L.account) B.push('Account number missing');
    if (!L.holder) B.push('Account holder name missing');
    if (L.accountIsNumber) W.push('Account number is stored as a number. Leading zeros may be lost');
  }
  if (res.finalC < 0) W.push('Final amount is negative: vendor owes ' + esFmtC_(-res.finalC) + '. Nothing will be marked');
  res.status = B.length ? 'BLOCK' : (res.finalC <= 0 ? 'ZERO' : (W.length ? 'WARN' : 'OK'));
  res.notes = B.map(function (x) { return { k: 'B', t: x }; })
    .concat(W.map(function (x) { return { k: 'W', t: x }; }), I.map(function (x) { return { k: 'I', t: x }; }));
  res.notesText = B.map(function (x) { return '\u26D4 ' + x; })
    .concat(W.map(function (x) { return '\u26A0 ' + x; }), I.map(function (x) { return '\u2139 ' + x; }))
    .join(' | ');
  return res;
}

function esEligible_(r) { return (r.status === 'OK' || r.status === 'WARN') && r.finalC > 0; }

function esSummary_(results) {
  var s = { OK: 0, WARN: 0, BLOCK: 0, ZERO: 0, DONE: 0, payN: 0, payC: 0, trx: 0 };
  results.forEach(function (r) {
    s[r.status]++;
    if (esEligible_(r)) { s.payN++; s.payC += r.finalC; s.trx += r.cnt; }
  });
  return s;
}

function esFingerprint_(arr) {
  return arr.map(function (r) { return r.row + ':' + r.finalC + ':' + r.cnt + ':' + r.rowsToStamp.join(','); }).join('|');
}

function esA1Runs_(col, rows) {
  var r = rows.slice().sort(function (a, b) { return a - b; }), out = [], s = null, p = null;
  for (var i = 0; i < r.length; i++) {
    if (s === null) { s = p = r[i]; } else if (r[i] === p + 1) { p = r[i]; } else if (r[i] !== p) {
      out.push(col + s + ':' + col + p); s = p = r[i];
    }
  }
  if (s !== null) out.push(col + s + ':' + col + p);
  return out;
}

/** Same as esA1Runs_ but as {start, end} row pairs. */
function esRowRuns_(rows) {
  var r = rows.slice().sort(function (a, b) { return a - b; }), out = [], s = null, p = null;
  for (var i = 0; i < r.length; i++) {
    if (s === null) { s = p = r[i]; } else if (r[i] === p + 1) { p = r[i]; } else if (r[i] !== p) {
      out.push({ start: s, end: p }); s = p = r[i];
    }
  }
  if (s !== null) out.push({ start: s, end: p });
  return out;
}

function esColLetter_(c) {
  var s = '';
  while (c > 0) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s;
}

function esEsc_(s) {
  return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/** One imported cell -> value written to RAW data. Strings come back with a leading ' (forced text). */
function esImportCell_(v, order) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && !esIsDate_(v) && 'dateSerial' in v) return v.dateSerial;
  if (typeof v !== 'string') return v;
  var s = v.replace(/\u00A0/g, ' ').trim();
  if (s === '') return '';
  if (/^\d{1,2}[\/.\-]\d{1,2}[\/.\-](\d{4}|\d{2})(\s.*)?$/.test(s)) {
    var k = esParseTextDate_(s, order);
    return k ? esKeyToSerial_(k) : "'" + s;
  }
  var num = s.replace(/,/g, '');
  if (/^-?\d+(\.\d+)?$/.test(num) && !/^-?0\d/.test(num) && num.replace(/\D/g, '').length <= 15) return Number(num);
  return "'" + s; // force text: no auto dates, booleans or formulas
}

/**
 * Plans an import of a Kashier export grid (first row = header). Pure: no writes.
 * Cells are strings/numbers; a real date cell from an .xlsx file comes as {dateSerial: n}.
 */
/** Kashier transactions export header -> RAW data header (both normalized). */
var ES_IMPORT_ALIASES = {
  'merchant id': 'mid', 'store name': 'storename', 'transaction id': 'trx id', 'terminal id': 'tid',
  'bank terminal id': 'terminalid', 'settled amount': 'settlement amount', 'card number': 'card num',
  'authorization id': 'auth id', 'payment method': 'captured method', 'captured amount': 'transaction amount',
  // fees: the Kashier export calls them PCC ...; RAW data keeps the rate in "Rate %" (1.5 = 1.5%) and the VAT on the fee in "VAT"
  'pcc selling rate': 'rate %', 'pcc vat': 'vat'
};

function esPlanImport_(all, rhdr, todayKey, ambiguousOrder) {
  var ihdr = all[0].map(esNormText_);
  var skip = { 'settleted': 1, 'settled': 1, 'settlement status': 1, 'batch id': 1, 'paid to': 1 };
  var map = {}, unmatched = [], direct = {};
  ihdr.forEach(function (h) { if (h && rhdr.indexOf(h) >= 0) direct[h] = 1; });
  ihdr.forEach(function (h, j) {
    if (!h) return;
    var k = rhdr.indexOf(h);
    if (k < 0 && ES_IMPORT_ALIASES[h] && !direct[ES_IMPORT_ALIASES[h]]) k = rhdr.indexOf(ES_IMPORT_ALIASES[h]);
    if (k < 0) { unmatched.push(String(all[0][j]).trim()); return; }
    if (skip[h] || map[k] !== undefined) return;
    map[k] = j;
  });
  var jStatus = ihdr.indexOf('status'), jType = ihdr.indexOf('type');
  var kTrx = rhdr.indexOf('trx id'), kDate = rhdr.indexOf('date'), kTid = rhdr.indexOf('tid'),
    kAmt = rhdr.indexOf('settlement amount'), kTime = rhdr.indexOf('time'), kAA = rhdr.indexOf('settleted');
  var miss = [];
  [['TRX ID', kTrx], ['Date', kDate], ['TID', kTid], ['Settlement Amount', kAmt]].forEach(function (p) {
    if (p[1] < 0 || map[p[1]] === undefined) miss.push(p[0]);
  });
  if (miss.length) {
    return { fatal: 'These columns are missing in the file header: ' + miss.join(', ') +
      '.\nUse the Kashier export WITH its header row.' };
  }
  var data = [], dropped = { n: 0, byKind: {} };
  for (var i = 1; i < all.length; i++) {
    var rowI = all[i];
    if (!rowI.some(function (c) { return c !== '' && c !== null && c !== undefined; })) continue;
    var stI = jStatus >= 0 ? String(rowI[jStatus] === null || rowI[jStatus] === undefined ? '' : rowI[jStatus]).trim() : 'Approved';
    var tyI = jType >= 0 ? String(rowI[jType] === null || rowI[jType] === undefined ? '' : rowI[jType]).trim().toUpperCase() : '';
    if (!esApproved_(stI) || !esTypeOk_(tyI)) {
      var kind = (tyI || 'NO TYPE') + ' ' + (stI || 'no status');
      dropped.n++; dropped.byKind[kind] = (dropped.byKind[kind] || 0) + 1;
      continue;
    }
    data.push({ r: rowI, line: i + 1 });
  }
  if (!data.length) return { fatal: dropped.n ? 'No Approved PAYMENT or REFUND rows in the file (' + dropped.n + ' other rows left out).' : 'No transaction rows under the header.' };
  if (data.some(function (d) { return d.r.some(esIsDate_); })) {
    return { fatal: 'Google Sheets turned some cells into dates while pasting, so day and month may be swapped.\n\n' +
      '1) Delete everything in the Import tab\n2) Paste again with Ctrl+Shift+V (values only)' };
  }
  var jd = map[kDate], dmy = false, mdy = false, re = /^\s*(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})/;
  var isText = function (v) { return typeof v === 'string'; };
  data.forEach(function (d) {
    if (!isText(d.r[jd])) return;
    var m = re.exec(d.r[jd]);
    if (m) { if (+m[1] > 12) dmy = true; if (+m[2] > 12) mdy = true; }
  });
  if (dmy && mdy) return { fatal: 'The Date column mixes day/month and month/day formats. Check the export.' };
  var order = dmy ? 'DMY' : (mdy ? 'MDY' : null), ambiguous = false;
  if (!order) {
    var fD = 0, fM = 0, anyText = false;
    data.forEach(function (d) {
      if (!isText(d.r[jd])) return;
      anyText = true;
      var s = d.r[jd], a = esParseTextDate_(s, 'DMY'), b = esParseTextDate_(s, 'MDY');
      if (a && a > todayKey) fD++;
      if (b && b > todayKey) fM++;
    });
    if (fD && !fM) order = 'MDY';
    else if (fM && !fD) order = 'DMY';
    else { order = ambiguousOrder || 'DMY'; ambiguous = anyText; }
  }
  var cellKey = function (v) {
    if (v && typeof v === 'object' && 'dateSerial' in v) return v.dateSerial > 20000 && v.dateSerial < 80000 ? esSerialToKey_(v.dateSerial) : null;
    if (typeof v === 'number') return v > 20000 && v < 80000 ? esSerialToKey_(v) : null;
    return esParseTextDate_(v, order);
  };
  var errs = [], seen = {}, rows = [], dupInside = 0, width = rhdr.length;
  var rateDerived = 0, rateEmpty = 0, egpFilled = 0;
  var known = map[rhdr.indexOf('rate %')] !== undefined ? esKnownRates_(data.map(function (d) { return d.r[map[rhdr.indexOf('rate %')]]; })) : {};
  data.forEach(function (d) {
    var trx = String(d.r[map[kTrx]] === undefined || d.r[map[kTrx]] === null ? '' : d.r[map[kTrx]]).trim();
    if (!trx) { errs.push('Row ' + d.line + ': TRX ID is empty'); return; }
    if (seen[esTrxKey_(trx)]) { dupInside++; return; }
    var dk = cellKey(d.r[jd]);
    if (!dk) { errs.push('Row ' + d.line + ': date not readable "' + (typeof d.r[jd] === 'object' ? JSON.stringify(d.r[jd]) : d.r[jd]) + '"'); return; }
    if (dk > todayKey) { errs.push('Row ' + d.line + ': date in the future ' + esKeyLabel_(dk)); return; }
    if (!esNormTid_(d.r[map[kTid]])) { errs.push('Row ' + d.line + ': TID is empty'); return; }
    seen[esTrxKey_(trx)] = 1;
    var vals = [];
    for (var c = 0; c < width; c++) vals.push('');
    Object.keys(map).forEach(function (ks) {
      var k = +ks, v = d.r[map[k]];
      if (k === kDate) vals[k] = esKeyToSerial_(dk);
      else if (k === kTime) {
        var tv = v && typeof v === 'object' && 'dateSerial' in v ? v.dateSerial % 1 : v;
        var t = esParseTime_(tv);
        vals[k] = t === null ? esImportCell_(v, order) : t;
      }
      else vals[k] = esImportCell_(v, order);
    });
    if (kAA >= 0) vals[kAA] = '0';
    var kRate = rhdr.indexOf('rate %'), kVat = rhdr.indexOf('vat'), kEgp = rhdr.indexOf('rate egp'), kAmount = rhdr.indexOf('amount');
    var rateCell = kRate >= 0 && map[kRate] !== undefined ? d.r[map[kRate]] : '';
    var fileRate = rateCell === '' || rateCell === null || rateCell === undefined || String(rateCell).trim() === '' ? NaN : esNum_(rateCell);
    var rowRate = fileRate;
    if (kRate >= 0 && kVat >= 0 && kAmount >= 0) {
      if (isNaN(fileRate) && typeof vals[kVat] === 'number') {
        // the export left the rate empty: work it out from amount - amount x rate% - VAT = Settlement Amount
        rowRate = esDeriveRate_(vals[kAmount], vals[kVat], vals[kAmt], known);
        if (!isNaN(rowRate)) { vals[kRate] = rowRate; rateDerived++; } else rateEmpty++;
      } else if (isNaN(fileRate)) rateEmpty++;
      if (kEgp >= 0 && map[kEgp] === undefined && !isNaN(rowRate)) {
        var egp = esRateEgp_(vals[kAmount], rowRate);
        if (!isNaN(egp)) { vals[kEgp] = egp; egpFilled++; }
      }
    }
    rows.push({ trx: trx, dk: dk, tid: esNormTid_(d.r[map[kTid]]), values: vals,
      rate: kRate >= 0 && map[kRate] !== undefined ? esNum_(d.r[map[kRate]]) : NaN,
      vat: kVat >= 0 && map[kVat] !== undefined ? esNum_(d.r[map[kVat]]) : NaN,
      tm: kTime >= 0 && typeof vals[kTime] === 'number' ? vals[kTime] : 0, seq: esTrxSeq_(trx) || 0 });
  });
  rows.sort(function (a, b) { return (a.dk - b.dk) || (a.tm - b.tm) || (a.seq - b.seq); });
  if (errs.length) {
    return { fatal: errs.slice(0, 12).join('\n') + (errs.length > 12 ? '\n... and ' + (errs.length - 12) + ' more' : '') };
  }
  return { rows: rows, order: order, ambiguous: ambiguous, dupInside: dupInside, unmatched: unmatched, dropped: dropped,
    jStatus: jStatus, jType: jType, mappedCols: map, kDate: kDate, kTime: kTime, kAA: kAA,
    rateDerived: rateDerived, rateEmpty: rateEmpty, egpFilled: egpFilled,
    filledCols: [rhdr.indexOf('rate %'), rhdr.indexOf('rate egp')].filter(function (k) { return k >= 0; }) };
}

/* ------------------------------------------------------------------ */
/*  Web tool additions                                                  */
/* ------------------------------------------------------------------ */


/**
 * Fill Rate % and VAT on rows already in RAW data, from the same transactions in a Kashier export.
 * sheet: {rows: [{row, trx, rate, vat, amount, settle}]} (cells as read), plan: esPlanImport_ result.
 * A cell is written only when it is empty; a row is used only when its TRX ID is on that one row and
 * |amount| - |amount| x rate% - |VAT| = |Settlement Amount| (within 0.015). Returns {fill: [{row, trx, rate, vat, setRate, setVat}], skip: [{trx, why}], done}.
 */
function esPlanRateFill_(sheetRows, plan) {
  var at = {}, out = { fill: [], skip: [], done: 0 };
  sheetRows.forEach(function (r) { var k = esTrxKey_(r.trx); if (k) (at[k] = at[k] || []).push(r); });
  var empty = function (v) { return v === '' || v === null || v === undefined; };
  plan.rows.forEach(function (x) {
    var hits = at[esTrxKey_(x.trx)];
    if (!hits) return;
    if (hits.length > 1) { out.skip.push({ trx: x.trx, why: 'on ' + hits.length + ' rows (' + hits.map(function (h) { return h.row; }).join(', ') + ')' }); return; }
    var r = hits[0], eR = empty(r.rate), eV = empty(r.vat);
    if (!eR && !eV) { out.done++; return; }
    if (isNaN(x.rate) || isNaN(x.vat)) { out.skip.push({ trx: x.trx, why: 'no rate or VAT in the file' }); return; }
    if (!eR && Math.abs(esNum_(r.rate) - x.rate) > 1e-9) { out.skip.push({ trx: x.trx, why: 'row ' + r.row + ' already has Rate % ' + r.rate + ', the file says ' + x.rate }); return; }
    if (!eV && Math.abs(Math.abs(esNum_(r.vat)) - Math.abs(x.vat)) > 0.005) { out.skip.push({ trx: x.trx, why: 'row ' + r.row + ' already has VAT ' + r.vat + ', the file says ' + x.vat }); return; }
    var a = Math.abs(esNum_(r.amount)), s = Math.abs(esNum_(r.settle));
    if (isNaN(a) || isNaN(s) || Math.abs(a - a * x.rate / 100 - Math.abs(x.vat) - s) > 0.015) {
      out.skip.push({ trx: x.trx, why: 'row ' + r.row + ': ' + a + ' - ' + x.rate + '% - VAT ' + (+x.vat.toFixed(2)) + ' = ' + (+(a - a * x.rate / 100 - Math.abs(x.vat)).toFixed(2)) + ', not the Settlement Amount ' + s });
      return;
    }
    out.fill.push({ row: r.row, trx: x.trx, rate: x.rate, vat: x.vat, setRate: eR, setVat: eV });
  });
  out.fill.sort(function (p, q) { return p.row - q.row; });
  return out;
}

/**
 * Rate % from the amounts alone: amount - amount x rate% - VAT = Settlement Amount.
 * The result is rounded to 0.05 and kept only when it ties back within 0.015 and lies in (0, 10]. Else NaN.
 */
function esDeriveRate_(amount, vat, settle, known) {
  var a = Math.abs(esNum_(amount)), v = Math.abs(esNum_(vat)), s = Math.abs(esNum_(settle));
  if (isNaN(a) || isNaN(v) || isNaN(s) || a < 1 || amount === '' || vat === '' || settle === '') return NaN;
  var mid = Math.round((a - v - s) / a * 100 * 20), ties = [];
  for (var k = mid - 20; k <= mid + 20; k++) {
    var r = k / 20;
    if (r > 0 && r <= 10 && Math.abs(a - a * r / 100 - v - s) <= 0.015) ties.push(Number(r.toFixed(2)));
  }
  if (ties.length === 1) return ties[0];
  // small amounts: several rates give the same cents; keep the one rate this sheet or file already uses, if only one does
  var hit = ties.filter(function (r) { return known && known[r]; });
  return hit.length === 1 ? hit[0] : NaN;
}

/** Rates (Rate %) used at least 5 times in a list of values -> {rate: 1}. */
function esKnownRates_(list) {
  var n = {}, out = {};
  list.forEach(function (v) { var r = esNum_(v); if (v !== '' && v !== null && v !== undefined && r > 0 && r <= 10) n[r] = (n[r] || 0) + 1; });
  Object.keys(n).forEach(function (r) { if (n[r] >= 5) out[Number(r)] = 1; });
  return out;
}

/** Rate EGP = |amount| x Rate % / 100, two decimals (same rounding as the rows already in RAW data). */
function esRateEgp_(amount, rate) {
  var a = Math.abs(esNum_(amount)), r = esNum_(rate);
  if (isNaN(a) || isNaN(r) || amount === '' || rate === '') return NaN;
  return Number((a * r / 100).toFixed(2));
}

/**
 * Fill empty Rate % and Rate EGP cells on rows already in RAW data, from the row itself (no export file).
 * rows: [{row, trx, rate, egp, vat, amount, settle}]. Rate % is written only when it ties back (esDeriveRate_);
 * Rate EGP only when Rate % is there (or was just worked out). Returns {fill: [{row, trx, rate, egp, setRate, setEgp}], skip, done}.
 */
function esPlanSheetFill_(rows) {
  var out = { fill: [], skip: [], done: 0 }, known = esKnownRates_(rows.map(function (r) { return r.rate; }));
  var empty = function (v) { return v === '' || v === null || v === undefined; };
  rows.forEach(function (r) {
    if (!r.trx) return;
    var eR = empty(r.rate), eE = empty(r.egp);
    if (!eR && !eE) { out.done++; return; }
    var rate = eR ? esDeriveRate_(r.amount, r.vat, r.settle, known) : esNum_(r.rate);
    if (isNaN(rate)) {
      out.skip.push({ row: r.row, trx: r.trx, why: empty(r.vat) ? 'VAT is empty too' :
        'amount ' + r.amount + ', VAT ' + r.vat + ' and Settlement Amount ' + r.settle + ' do not give a clear Rate %' });
      return;
    }
    var egp = eE ? esRateEgp_(r.amount, rate) : NaN;
    if (eE && isNaN(egp)) { if (!eR) { out.skip.push({ row: r.row, trx: r.trx, why: 'amount is empty' }); return; } eE = false; }
    out.fill.push({ row: r.row, trx: r.trx, rate: rate, egp: egp, setRate: eR, setEgp: eE });
  });
  return out;
}

/** Column names (normalized header text) the tool reads from RAW data. */
var ES_RAW_FIELDS = ['mid', 'storename', 'status', 'trx id', 'type', 'date', 'time', 'amount', 'card type',
  'card num', 'auth id', 'settlement amount', 'settleted', 'settlement status', 'terminalid', 'tid',
  'currency', 'captured method', 'transaction amount', 'channel', 'rate %', 'vat', 'rate egp'];
var ES_RAW_REQUIRED = ['mid', 'status', 'trx id', 'date', 'settlement amount', 'settleted', 'tid'];

/** Header row (array of cell values) -> {name: 1-based column index}. Missing required names -> {missing}. */
function esHeaderMap_(hdrRow) {
  var norm = hdrRow.map(esNormText_), out = {}, missing = [];
  ES_RAW_FIELDS.forEach(function (n) {
    var i = norm.indexOf(n);
    if (i < 0 && n === 'settleted') i = norm.indexOf('settled');
    if (i >= 0) out[n] = i + 1;
    else if (ES_RAW_REQUIRED.indexOf(n) >= 0) missing.push(n);
  });
  out.missing = missing;
  out.width = norm.length;
  return out;
}

/** "TX-3203627714348" -> 3203627714348 (number) or null. */
function esTrxSeq_(trx) {
  var m = /^TX-?(\d{6,16})$/i.exec(String(trx || '').trim());
  return m ? Number(m[1]) : null;
}

/**
 * RAW data columns (Sheets API: UNFORMATTED_VALUE + SERIAL_NUMBER) -> records.
 * cols: {fieldName: [values of rows 2..]}; n: number of rows read.
 */
function esRecsFromColumns_(cols, n, todayKey) {
  var col = function (name) { return cols[name] || []; };
  var A = {};
  ES_RAW_FIELDS.forEach(function (f) { A[f] = col(f); });
  var val = function (f, i) { var v = A[f][i]; return v === undefined || v === null ? '' : v; };
  var recs = [], lastDataKey = 0;
  for (var i = 0; i < n; i++) {
    var trx = String(val('trx id', i)).trim(), tidV = val('tid', i), dv = val('date', i),
      pv = val('settleted', i), av = val('settlement amount', i), midV = String(val('mid', i)).trim();
    if (trx === '' && tidV === '' && dv === '' && av === '' && midV === '') continue;
    var dk = null, dObj = false;
    if (typeof dv === 'number') { if (dv > 20000 && dv < 80000) { dk = esSerialToKey_(dv); dObj = true; } }
    else if (String(dv).trim() !== '') dk = esParseTextDate_(String(dv), 'DMY');
    var paid = !(pv === '' || pv === 0 || String(pv).trim() === '0');
    var plabel = '', pkey = null;
    if (paid) {
      if (typeof pv === 'number') {
        pkey = pv > 20000 && pv < 80000 ? esSerialToKey_(pv) : null;
        plabel = pkey ? esPayLabel_(pkey) : String(pv);
      } else { plabel = String(pv).trim(); pkey = esParseTextDate_(plabel, 'DMY'); }
    }
    var a = esNum_(av), amt = esNum_(val('amount', i));
    var r = {
      row: i + 2, tid: esNormTid_(tidV), mid: midV, status: String(val('status', i)).trim(), trx: trx,
      type: String(val('type', i)).trim(), dateKey: dk, dateObj: dObj, dateRaw: dv, time: val('time', i),
      amount: isNaN(amt) ? null : amt, amtC: isNaN(a) ? 0 : esSignedC_(val('type', i), Math.round(a * 100)), amtBad: isNaN(a),
      paid: paid, paidLabel: plabel, paidKey: pkey, batch: '',
      store: String(val('storename', i)).trim(), cardType: String(val('card type', i)).trim(),
      card: String(val('card num', i)).trim(), auth: String(val('auth id', i)).trim(),
      currency: String(val('currency', i)).trim(), method: String(val('captured method', i)).trim(),
      trxAmount: val('transaction amount', i), channel: String(val('channel', i)).trim(),
      rate: val('rate %', i), vat: val('vat', i), rateEgp: val('rate egp', i),
      termId: String(val('terminalid', i)).trim(), stLabel: String(val('settlement status', i)).trim().toUpperCase()
    };
    recs.push(r);
  }
  var dups = esMarkDuplicates_(recs);
  var fixes = esApplyDateFixes_(recs, todayKey);
  recs.forEach(function (r) { if (r.dateKey && r.dateKey <= todayKey && r.dateKey > lastDataKey) lastDataKey = r.dateKey; });
  return { recs: recs, lastDataKey: lastDataKey, dupTrx: dups.trx, dupRows: dups.rows, datesFixed: fixes.fixed, datesOdd: fixes.odd };
}

/** Same TRX ID (TX-...) on more than one row: the paid copy (or the first) counts, the others get dupOf. */
function esMarkDuplicates_(recs) {
  var groups = {}, out = { trx: 0, rows: 0 };
  for (var i = 0; i < recs.length; i++) {
    var r = recs[i];
    var k = esTrxKey_(r.trx);
    if (esTrxSeq_(k) === null) continue;
    (groups[k] = groups[k] || []).push(r);
  }
  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    if (g.length < 2) return;
    var canon = g.filter(function (r) { return r.paid; })[0] || g[0];
    canon.dupRecs = [];
    g.forEach(function (r) { if (r !== canon) { r.dupOf = canon.row; canon.dupRecs.push(r); } });
    out.trx++; out.rows += g.length - 1;
  });
  return out;
}

/** Per-TID summary for pickers and the Unpaid view. */
function esTidIndex_(recs, todayKey) {
  var idx = {};
  recs.forEach(function (r) {
    if (!r.tid) return;
    var t = idx[r.tid] || (idx[r.tid] = { tid: r.tid, mids: {}, stores: {}, n: 0, unpaidN: 0, unpaidC: 0, paidN: 0, paidC: 0,
      first: 0, last: 0, firstUnpaid: 0, lastUnpaid: 0, lastPaidKey: 0, lastPaidLabel: '', badN: 0, badC: 0, dupN: 0, negN: 0, negC: 0 });
    if (r.mid) t.mids[r.mid] = 1;
    if (r.dupOf) { t.dupN++; return; }
    t.n++;
    if (r.dateKey) { if (!t.first || r.dateKey < t.first) t.first = r.dateKey; if (r.dateKey > t.last) t.last = r.dateKey; }
    if (r.paid) {
      t.paidN++; t.paidC += r.amtC;
      if (r.paidKey && r.paidKey > t.lastPaidKey) { t.lastPaidKey = r.paidKey; t.lastPaidLabel = r.paidLabel; }
      else if (!t.lastPaidLabel) t.lastPaidLabel = r.paidLabel;
      return;
    }
    if (!esCounts_(r)) return;
    t.unpaidN++; t.unpaidC += r.amtC;
    if (r.amtC < 0) { t.negN++; t.negC += r.amtC; }
    if (!r.dateKey || r.dateKey > todayKey) { t.badN++; t.badC += r.amtC; return; }
    if (!t.firstUnpaid || r.dateKey < t.firstUnpaid) t.firstUnpaid = r.dateKey;
    if (r.dateKey > t.lastUnpaid) t.lastUnpaid = r.dateKey;
  });
  Object.keys(idx).forEach(function (k) {
    var t = idx[k];
    t.mid = Object.keys(t.mids).join(' / ');
    delete t.stores;
  });
  return idx;
}

/** One TID, grouped by transaction date: what is paid (and when) and what is not. */
function esTidDays_(recs, tid) {
  var by = {};
  recs.forEach(function (r) {
    if (r.tid !== tid || r.dupOf) return;
    var k = r.dateKey || 0;
    var d = by[k] || (by[k] = { dk: k, n: 0, c: 0, paidN: 0, paidC: 0, unpaidN: 0, unpaidC: 0, labels: {}, otherN: 0, fixed: 0 });
    d.n++; d.c += r.amtC;
    if (r.dateFixed) d.fixed++;
    if (r.paid) { d.paidN++; d.paidC += r.amtC; d.labels[r.paidLabel] = (d.labels[r.paidLabel] || 0) + 1; }
    else if (!esCounts_(r)) d.otherN++;
    else { d.unpaidN++; d.unpaidC += r.amtC; }
  });
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.dk - b.dk; });
}

/** Unpaid money per TID (the Unpaid view). */
function esUnpaidOverview_(recs, todayKey) {
  var idx = esTidIndex_(recs, todayKey), rows = [], totN = 0, totC = 0;
  Object.keys(idx).forEach(function (k) {
    var t = idx[k];
    if (!t.unpaidN) return;
    rows.push(t); totN += t.unpaidN; totC += t.unpaidC;
  });
  rows.sort(function (a, b) { return b.unpaidC - a.unpaidC; });
  return { rows: rows, totN: totN, totC: totC, tids: rows.length };
}

/**
 * Real dates (not text) whose day is 1-12 may have been swapped when the export was pasted
 * into the en_US sheet ("08/11/2026" became 11-Aug). Kashier TX numbers grow with time inside
 * a MID, so each such date is checked against the nearest unambiguous dates before and after it:
 *   ok    - the stored date fits between them
 *   swap  - only the swapped date fits (suggest = the swapped date)
 *   odd   - neither fits
 * The newest rows have no later neighbour: today is their upper limit. The oldest rows (no earlier
 * neighbour) are judged on the upper limit only. Rows without a TX number are not classified.
 */
function esCheckDates_(recs, todayKey) {
  var byMid = {};
  recs.forEach(function (r) {
    var seq = esTrxSeq_(r.trx);
    if (seq === null || !r.dateKey) return;
    (byMid[r.mid] = byMid[r.mid] || []).push({ r: r, seq: seq });
  });
  var out = [];
  Object.keys(byMid).forEach(function (mid) {
    var arr = byMid[mid].sort(function (a, b) { return a.seq - b.seq; });
    var anchor = arr.map(function (x) {
      var k = x.r.dateStored || x.r.dateKey;
      if (!x.r.dateObj) return k;
      var p = esKeyParts_(k);
      return p.d > 12 || p.d === p.m ? k : 0;
    });
    var prev = [], next = [], last = 0;
    for (var i = 0; i < arr.length; i++) { prev.push(last); if (anchor[i]) last = anchor[i]; }
    last = 0;
    for (var j = arr.length - 1; j >= 0; j--) { next[j] = last; if (anchor[j]) last = anchor[j]; }
    for (var k = 0; k < arr.length; k++) {
      if (anchor[k]) continue;
      var r = arr[k].r, stored = r.dateStored || r.dateKey;
      var lo = prev[k], hi = next[k] || todayKey || 0;
      if (!hi) continue;
      var p2 = esKeyParts_(stored), sk = esKey_(p2.y, p2.d, p2.m);
      var fitsA = stored <= hi && (!lo || stored >= lo);
      var fitsB = esValidYMD_(p2.y, p2.d, p2.m) && sk <= hi && (!lo || sk >= lo);
      if (fitsA && fitsB && !lo) continue; // the oldest rows: only an upper limit, both dates possible
      out.push({ r: r, kind: fitsA ? 'ok' : (fitsB ? 'swap' : 'odd'), stored: stored, suggest: fitsB && !fitsA ? sk : 0, lo: lo, hi: hi });
    }
  });
  return out.sort(function (a, b) { return a.r.row - b.r.row; });
}

/** Swapped dates only (kept for the Data check list). */
function esSwapSuspects_(recs, onlyUnpaid, todayKey) {
  return esCheckDates_(recs, todayKey).filter(function (x) { return x.kind === 'swap' && !(onlyUnpaid && x.r.paid); });
}

/**
 * Uses the transaction order to correct swapped dates in memory (the sheet is not changed):
 * r.dateKey becomes the real date, r.dateStored keeps what the sheet says, r.dateFixed = true.
 * Dates confirmed by their neighbours get r.dateVerified = true.
 */
function esApplyDateFixes_(recs, todayKey) {
  var n = 0, odd = 0;
  esCheckDates_(recs, todayKey).forEach(function (x) {
    if (x.kind === 'swap') { x.r.dateStored = x.stored; x.r.dateKey = x.suggest; x.r.dateFixed = true; n++; }
    else if (x.kind === 'ok') x.r.dateVerified = true;
    else { x.r.dateOdd = true; odd++; }
  });
  return { fixed: n, odd: odd };
}

/** Problems that can make a payout wrong, for the Data check list (unpaid rows only). */
function esIssues_(recs, todayKey) {
  var out = [], byRow = {};
  recs.forEach(function (r) { byRow[r.row] = r; });
  recs.forEach(function (r) {
    if (r.dupOf) {
      var c = byRow[r.dupOf];
      if (!r.paid) {
        out.push({ r: r, kind: c && c.paid ? 'DUP_PAID' : 'DUP',
          text: c && c.paid ? 'Same TRX ID as row ' + r.dupOf + ', which is already paid (' + c.paidLabel + '). Not counted. Delete this row.'
            : 'Same TRX ID as row ' + r.dupOf + '. Counted once.' });
      }
      return;
    }
    if (r.stLabel && (r.stLabel === 'SETTLED') !== r.paid && (r.stLabel === 'SETTLED' || r.stLabel === 'NOTSETTLED')) {
      out.push({ r: r, kind: 'STATUS', text: 'Settlement Status says ' + r.stLabel + ' but Settleted is "' + (r.paid ? r.paidLabel : '0') +
        '". The tool goes by Settleted' });
    }
    if (r.paid) return;
    if (!r.dateKey) out.push({ r: r, kind: 'NO_DATE', text: 'Date missing or not readable: "' + r.dateRaw + '"' });
    else if (r.dateKey > todayKey) out.push({ r: r, kind: 'FUTURE', text: 'Date ' + esKeyLabel_(r.dateKey) + ' is in the future' });
    if (r.dateFixed) out.push({ r: r, kind: 'FIXED', suggest: r.dateKey,
      text: 'The sheet says ' + esKeyLabel_(r.dateStored) + ' (day and month swapped). The tool uses ' + esKeyLabel_(r.dateKey) + ', from the transaction order' });
    else if (r.dateOdd) out.push({ r: r, kind: 'ODD', text: 'Date ' + esKeyLabel_(r.dateKey) + ' does not fit the transactions around it. Check it' });
    if (r.amtBad) out.push({ r: r, kind: 'AMOUNT', text: 'Settlement Amount is not a number' });
    if (!r.tid) out.push({ r: r, kind: 'NO_TID', text: 'TID missing' });
  });
  return out.sort(function (a, b) { return a.r.row - b.r.row; });
}

/** Lower-case text used by Search. */
function esSearchText_(r) {
  return [r.trx, r.tid, r.card, r.auth, r.mid, r.store, r.termId, r.type, r.status,
    r.amount === null ? '' : String(r.amount), (r.amtC / 100).toFixed(2), esKeyDMY_(r.dateKey), esKeyLabel_(r.dateKey),
    r.dateFixed ? esKeyDMY_(r.dateStored) + ' ' + esKeyLabel_(r.dateStored) : '',
    r.paid ? r.paidLabel : 'unpaid', 'row' + r.row].join(' ').toLowerCase();
}

/** Every word of the query must appear. filter: 'all' | 'unpaid' | 'paid'. */
function esSearch_(recs, q, filter, limit) {
  var words = esArDigits_(String(q || '')).toLowerCase().split(/\s+/).filter(Boolean);
  var out = [], total = 0, totC = 0;
  if (!words.length) return { rows: out, total: 0, totC: 0 };
  for (var i = 0; i < recs.length; i++) {
    var r = recs[i];
    if (filter === 'unpaid' && (r.paid || r.dupOf)) continue;
    if (filter === 'paid' && !r.paid) continue;
    var s = r._s || (r._s = esSearchText_(r)), ok = true;
    for (var w = 0; w < words.length; w++) { if (s.indexOf(words[w]) < 0) { ok = false; break; } }
    if (!ok) continue;
    total++;
    if (!r.dupOf) totC += r.amtC;
    if (out.length < (limit || 500)) out.push(r);
  }
  out.sort(function (a, b) { return (b.dateKey || 0) - (a.dateKey || 0) || b.row - a.row; });
  return { rows: out, total: total, totC: totC };
}

/** Next batch id for a payout date: EVT-20261123-01, -02 ... */
function esNextBatchId_(ids, payKey) {
  var prefix = 'EVT-' + payKey + '-', max = 0;
  (ids || []).forEach(function (s) {
    s = String(s || '');
    if (s.indexOf(prefix) === 0) { var n = parseInt(s.slice(prefix.length), 10); if (n > max) max = n; }
  });
  return prefix + ('0' + (max + 1)).slice(-2);
}

/** Payout date of a Settleted label, also when typed loosely ("21-Dec-26", "21-Dec 206"): day + month, year guessed. */
function esLooseKey_(label, refKey) {
  var k = esParseTextDate_(String(label || ''), 'DMY');
  if (k) return k;
  var m = /(\d{1,2})[\s\-\/.]*([A-Za-z]{3})/.exec(String(label || ''));
  if (!m) return null;
  var mi = ES_MON.map(function (x) { return x.toLowerCase(); }).indexOf(m[2].toLowerCase());
  if (mi < 0) return null;
  var ref = esKeyParts_(refKey), y = ref.y, d = Number(m[1]);
  if (!esValidYMD_(y, mi + 1, d)) return null;
  var k2 = esKey_(y, mi + 1, d);
  return k2 > refKey ? (esValidYMD_(y - 1, mi + 1, d) ? esKey_(y - 1, mi + 1, d) : null) : k2;
}

/**
 * Is the amount Sales wrote right for the line's dates on the check date (the payout date)? The right amount is the
 * money in these dates that was NOT paid before that date: paid on the check date + still unpaid. Money paid earlier
 * never counts again. Returns {ok, salesC, rightC, sameDayC, unpaidC, earlierC, earlier: ['14-Dec 2026', ...], text}.
 */
function esCheckSales_(L, list, checkKey) {
  var out = { salesC: L.salesAmtC, rightC: 0, sameDayC: 0, unpaidC: 0, earlierC: 0, earlier: [], ok: false, text: '' }, lab = {};
  list.forEach(function (r) {
    if (r.dupOf || !esCounts_(r) || !(r.dateKey >= L.from && r.dateKey <= L.to)) return;
    if (!r.paid) { out.unpaidC += r.amtC; return; }
    var pk = r.paidKey || esLooseKey_(r.paidLabel, checkKey);
    if (pk === checkKey) out.sameDayC += r.amtC;
    else { out.earlierC += r.amtC; lab[r.paidLabel] = 1; }
  });
  out.earlier = Object.keys(lab);
  out.rightC = out.sameDayC + out.unpaidC + (L.adjInvalid ? 0 : (L.adjC || 0));
  out.ok = out.salesC === out.rightC;
  var parts = [];
  if (out.earlierC) parts.push(esFmtC_(out.earlierC) + ' was already paid on ' + out.earlier.join(', '));
  if (out.unpaidC) parts.push(esFmtC_(out.unpaidC) + ' is still unpaid (0)');
  out.text = out.ok ? 'OK' : 'Wrong: Sales wrote ' + esFmtC_(out.salesC) + ', right amount is ' + esFmtC_(out.rightC) +
    ' (difference ' + esFmtC_(out.salesC - out.rightC) + ')' + (parts.length ? '. ' + parts.join('; ') : '');
  if (out.ok && out.unpaidC) out.text = 'OK, but ' + esFmtC_(out.unpaidC) + ' of it is still unpaid (0)';
  return out;
}

/**
 * Same TID on two lines whose dates overlap, paid to the same account: the line that starts first keeps the shared
 * days, the later line starts the day after (10-13 Dec next to 26 Nov-10 Dec -> 11-13 Dec). A line fully inside
 * another gets coveredBy and pays nothing. Different accounts are left alone (they stay blocked). Changes the lines;
 * returns how many changed.
 */
function esTrimOverlaps_(lines) {
  var by = {}, changed = 0;
  lines.forEach(function (L) {
    if (L.done || L.removed || L.coveredBy || !L.tid || !L.from || !L.to || L.from > L.to) return;
    (by[L.tid] = by[L.tid] || []).push(L);
  });
  Object.keys(by).forEach(function (t) {
    var g = by[t];
    if (g.length < 2) return;
    var acc = function (L) { return String(L.bankCode || '').toUpperCase() + '|' + esAccKey_(L.account); };
    if (g.some(function (L) { return acc(L) !== acc(g[0]); })) return;
    g.sort(function (a, b) { return (a.from - b.from) || (b.to - a.to) || (a.row - b.row); });
    var maxTo = g[0].to, owner = g[0];
    for (var i = 1; i < g.length; i++) {
      var L = g[i];
      if (L.from <= maxTo) {
        changed++;
        if (L.to <= maxTo) { L.coveredBy = owner.row; continue; }
        L.trimNote = 'Starts ' + esKeyLabel_(esAddDays_(maxTo, 1)) + ', not ' + esKeyLabel_(L.from) + ': ' + esKeyLabel_(L.from) +
          (L.from === maxTo ? '' : ' to ' + esKeyLabel_(maxTo)) + ' is paid in line ' + owner.row + ' (same TID, same account)';
        L.from = esAddDays_(maxTo, 1);
      }
      if (L.to > maxTo) { maxTo = L.to; owner = L; }
    }
  });
  return changed;
}

/**
 * Lines whose written month has no transactions for their TID, while the same days in the month of the newest data
 * have some ("10,11,12,13 September" meant December). Returns [{line, from, to, cnt}]; nothing is changed here.
 */
function esMonthFixes_(lines, recs, lastDataKey) {
  if (!lastDataKey) return [];
  var ld = esKeyParts_(lastDataKey), byTid = {};
  recs.forEach(function (r) { if (r.tid && esCounts_(r) && !r.dupOf) (byTid[r.tid] = byTid[r.tid] || []).push(r); });
  var out = [];
  lines.forEach(function (L) {
    if (L.done || L.removed || !L.parsedDates || !L.from || !L.to) return;
    var f = esKeyParts_(L.from), t = esKeyParts_(L.to);
    if (f.y === ld.y && f.m === ld.m) return;
    if (f.y !== t.y || f.m !== t.m) return;
    if (!esValidYMD_(ld.y, ld.m, f.d) || !esValidYMD_(ld.y, ld.m, t.d)) return;
    var nf = esKey_(ld.y, ld.m, f.d), nt = esKey_(ld.y, ld.m, t.d);
    if (nt > lastDataKey) return;
    var list = byTid[L.tid] || [], now = 0, then = 0;
    list.forEach(function (r) {
      if (r.dateKey >= L.from && r.dateKey <= L.to) now++;
      if (r.dateKey >= nf && r.dateKey <= nt) then++;
    });
    if (!now && then) out.push({ line: L, from: nf, to: nt, cnt: then });
  });
  return out;
}

/** Bank bulk file name, e.g. Event_01_Batch_23_Nov_2026. */
function esBankFileName_(prefix, batchId, payKey) {
  var seq = String(batchId).split('-').pop(), p = esKeyParts_(payKey);
  return (prefix || 'Event') + '_' + seq + '_Batch_' + ('0' + p.d).slice(-2) + '_' + ES_MON[p.m - 1] + '_' + p.y;
}

/**
 * Bank file rows (without header): one row per line (TID + its period), Comments = that TID. Rows of the same account
 * (same bank code + account number, spaces and case ignored) sit under each other, in the order the account first
 * appears (Jimy, 14 Dec). Returns rows [_, _, _, holder, account, code, _, amount, _, tid, _].
 */
function esBankRows_(lines) {
  return esBankOrder_(lines).map(function (i) {
    var x = lines[i];
    return ['', '', '', String(x.holder || '').replace(/\s+/g, ' ').trim(), String(x.account).replace(/[\s\u00A0]/g, ''), x.bankCode, '',
      Math.round(x.finalC) / 100, '', x.tid, ''];
  });
}
/** Line indexes in bank file order: grouped by account, first appearance first. */
function esBankOrder_(lines) {
  var out = [];
  esBankGroups_(lines).forEach(function (g) { out.push.apply(out, g.lines); });
  return out;
}
function esAccKey_(a) { return String(a || '').replace(/[\s\u00A0\-]/g, '').toUpperCase(); }
/** Groups for the bank file: [{bankCode, account, holder, holders[], tids[], finalC, lines[] (index into lines)}]. */
function esBankGroups_(lines) {
  var by = {}, out = [];
  (lines || []).forEach(function (x, i) {
    var acc = String(x.account).replace(/[\s\u00A0]/g, ''), k = String(x.bankCode || '').toUpperCase() + '|' + esAccKey_(acc);
    var holder = String(x.holder || '').replace(/\s+/g, ' ').trim(), tid = String(x.tid || '');
    var g = by[k];
    if (!g) { g = by[k] = { bankCode: x.bankCode, account: acc, holder: holder, holders: [], tids: [], finalC: 0, lines: [] }; out.push(g); }
    if (holder && g.holders.indexOf(holder) < 0) g.holders.push(holder);
    if (!g.holder) g.holder = holder;
    if (tid && g.tids.indexOf(tid) < 0) g.tids.push(tid);
    g.finalC += Math.round(x.finalC);
    g.lines.push(i);
  });
  return out;
}

/**
 * Finance breakdown: money per MID. Finance books by MID, the bank pays by TID; both must give the same total.
 * lines: [{finalC, mid (fallback, "A / B" allowed), trx: [{mid, amtC}]}]. A line's adjustment (finalC minus its
 * transactions) goes to the MID that carries most of the line's money. Returns {rows: [{mid, c}], totalC}.
 */
function esMidTotals_(lines) {
  var by = {}, order = [], total = 0;
  var add = function (mid, c) { mid = mid || '(no MID)'; if (!(mid in by)) { by[mid] = 0; order.push(mid); } by[mid] += c; };
  lines.forEach(function (L) {
    var parts = {}, sum = 0, top = '', topC = -Infinity;
    (L.trx || []).forEach(function (t) { var m = t.mid || String(L.mid || '').split(' / ')[0]; parts[m] = (parts[m] || 0) + t.amtC; sum += t.amtC; });
    Object.keys(parts).forEach(function (m) { if (parts[m] > topC) { topC = parts[m]; top = m; } add(m, parts[m]); });
    var rest = L.finalC - sum;
    if (rest) add(top || String(L.mid || '').split(' / ')[0], rest);
    total += L.finalC;
  });
  order.sort();
  return { rows: order.map(function (m) { return { mid: m, c: by[m] }; }), totalC: total };
}

/** Payout Log adjustments already paid, per TID, to flag a repeated manual adjustment. */
function esPaidAdj_(logRows) {
  var out = {};
  (logRows || []).forEach(function (x) {
    if ((x.status === 'PAID' || x.status === 'STAMPING') && x.adjC) {
      (out[x.tid] = out[x.tid] || []).push({ batch: x.batch, adjC: x.adjC });
    }
  });
  return out;
}

/**
 * Sales request grid (first sheet of the Sales file) -> lines.
 * Finds the header row by the "TID" cell; without a header uses the first 6 columns
 * (Brand, TID, Account, Holder, Bank, Days).
 */
function esParseSalesGrid_(grid, bankSt, todayKey) {
  var hdrAt = -1, cols = null;
  for (var i = 0; i < Math.min(grid.length, 10); i++) {
    var row = (grid[i] || []).map(esNormText_);
    if (row.some(function (c) { return /(^|\s)tid$|^tid|terminal id/.test(c); })) { hdrAt = i; cols = row; break; }
  }
  var idx = { brand: 0, tid: 1, acc: 2, holder: 3, bank: 4, days: 5, mid: -1, amount: -1, from: -1, to: -1 };
  if (cols) {
    var find = function (test) { for (var j = 0; j < cols.length; j++) if (test(cols[j])) return j; return -1; };
    idx = {
      brand: find(function (c) { return /brand|merchant name|store/.test(c); }),
      tid: find(function (c) { return /(^|\s)tid$|^tid|terminal id/.test(c); }),
      acc: find(function (c) { return /account (number|no)|iban|acc(oun)?t? ?(no|num)/.test(c) || c === 'account'; }),
      holder: find(function (c) { return /holder|beneficiary|creditor name|owner|^account name$|^name on (the )?account/.test(c); }),
      bank: find(function (c) { return /^bank( name)?$|bank name/.test(c); }),
      days: (function () { var d = find(function (c) { return /day/.test(c); }); return d >= 0 ? d : find(function (c) { return /^dates?$|^date /.test(c); }); })(),
      mid: find(function (c) { return /^mid$/.test(c); }),
      amount: find(function (c) { return /amount/.test(c); }),
      from: find(function (c) { return /^from/.test(c); }),
      to: find(function (c) { return /^to$|^to date/.test(c); })
    };
  }
  if (cols && idx.amount < 0) {
    // an amount column without a header: the first unnamed column that holds numbers on most lines
    for (var cj = 0; cj < 30 && idx.amount < 0; cj++) {
      if (cols[cj]) continue;
      var nums = 0, filled = 0;
      for (var rr = hdrAt + 1; rr < grid.length; rr++) {
        var cv = (grid[rr] || [])[cj];
        if (cv === '' || cv === null || cv === undefined) continue;
        filled++;
        if (typeof cv === 'number' || !isNaN(esNum_(cv))) nums++;
      }
      if (filled >= 2 && nums / filled >= 0.8) { idx.amount = cj; idx.amountGuessed = true; }
    }
  }
  var used = {};
  Object.keys(idx).forEach(function (k) { if (typeof idx[k] === 'number' && idx[k] >= 0) used[idx[k]] = 1; });
  var lines = [], start = hdrAt + 1;
  for (var r = start; r < grid.length; r++) {
    var v = grid[r] || [];
    var cell = function (j) { return j >= 0 && v[j] !== undefined && v[j] !== null ? v[j] : ''; };
    var tid = esNormTid_(cell(idx.tid)), brand = String(cell(idx.brand)).replace(/[\s\u00A0]+/g, ' ').trim();
    if (!tid && !brand) continue;
    if (!tid && /tid/i.test(String(cell(idx.tid)))) continue;
    var dcell = cell(idx.days), dkey = typeof dcell === 'number' || (dcell && typeof dcell === 'object') ? esCellKey_(dcell) : null;
    var L = { row: lines.length + 1, srcRow: r + 1, brand: brand, tid: tid, daysText: dkey ? esKeyLabel_(dkey) : String(dcell).replace(/\s+/g, ' ').trim() };
    var pr = dkey ? { from: dkey, to: dkey } : esParseDays_(dcell, todayKey);
    var fk = esCellKey_(cell(idx.from)), tk = esCellKey_(cell(idx.to));
    if (!pr.error) { L.from = pr.from; L.to = pr.to; L.parsedDates = true; }
    else if (fk && tk) { L.from = fk; L.to = tk; L.manualDates = true; }
    else { L.dateError = pr.error; L.from = null; L.to = null; }
    L.adjC = 0; L.adjInvalid = false; L.adjReason = '';
    L.bankName = String(cell(idx.bank)).replace(/[\s\u00A0]+/g, ' ').trim();
    L.bankCode = esBankCode_(L.bankName, bankSt);
    if (!L.bankCode && L.bankName) { L.bankCode = esBankGuess_(L.bankName); L.bankGuessed = !!L.bankCode; }
    var acc = cell(idx.acc);
    L.accountIsNumber = typeof acc === 'number';
    L.account = typeof acc === 'number' ? esNumToPlain_(acc) : String(acc).replace(/[\s\u00A0]/g, '');
    L.holder = String(cell(idx.holder)).replace(/[\s\u00A0]+/g, ' ').trim();
    var bn = esNormText_(L.bankName);
    L.isWallet = L.bankCode === 'MIDG' || /cash|wallet|كاش|محفظه/.test(bn);
    if (L.isWallet && L.account) {
      var dg = L.account.replace(/\D/g, ''), fixed = dg;
      if (/^20\d{10}$/.test(dg)) fixed = '0' + dg.slice(2);
      else if (/^0020\d{10}$/.test(dg)) fixed = '0' + dg.slice(4);
      else if (/^1\d{9}$/.test(dg)) fixed = '0' + dg;
      if (fixed !== L.account) { L.accountFixedFrom = L.account; L.account = fixed; L.accountIsNumber = false; }
    }
    var notes = [];
    for (var j = 0; j < v.length; j++) {
      if (used[j]) continue;
      var nv = v[j];
      if (nv === '' || nv === null || nv === undefined) continue;
      var txt = typeof nv === 'number' ? esFmtC_(Math.round(nv * 100)) : (typeof nv === 'object' ? '' : String(nv).replace(/\s+/g, ' ').trim());
      if (!txt) continue;
      var hh = cols && cols[j] ? String(grid[hdrAt][j]).trim() : '';
      notes.push(hh ? hh + ': ' + txt : txt);
    }
    L.salesNotes = notes;
    L.salesMid = String(cell(idx.mid)).trim();
    var sa = idx.amount >= 0 && cell(idx.amount) !== '' ? esNum_(cell(idx.amount)) : NaN;
    L.salesAmtC = isNaN(sa) ? null : Math.round(sa * 100);
    lines.push(L);
  }
  return { lines: lines, headerRow: hdrAt + 1, mapped: idx };
}

/** Number -> plain digits without exponent (account numbers stored as numbers). */
function esNumToPlain_(n) {
  if (!isFinite(n)) return '';
  var s = String(n);
  if (!/e/i.test(s)) return s.replace(/\.0+$/, '');
  return Number(n).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 });
}

/** A cell that should hold a date: serial number, {dateSerial}, dd/mm/yyyy text or yyyy-mm-dd. */
function esCellKey_(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object' && !esIsDate_(v) && 'dateSerial' in v) return v.dateSerial > 20000 && v.dateSerial < 80000 ? esSerialToKey_(v.dateSerial) : null;
  if (typeof v === 'number') return v > 20000 && v < 80000 ? esSerialToKey_(v) : null;
  return esParseTextDate_(String(v), 'DMY');
}

/** Today in Cairo as yyyymmdd. */
function esTodayKey_(now) {
  var d = now || new Date();
  try {
    var s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    var k = esISOToKey_(s);
    if (k) return k;
  } catch (e) { /* fall back to the device date */ }
  return esKey_(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
// == PURE END ==

var api = {
  EPOCH: ES_EPOCH, MON: ES_MON, BANK_SEED: ES_BANK_SEED, IMPORT_ALIASES: ES_IMPORT_ALIASES, typeOk: esTypeOk_, approved: esApproved_, counts: esCounts_, signedC: esSignedC_, BANK_HEADERS: ES_BANK_HEADERS, BANK_YELLOW: ES_BANK_YELLOW, BANKS: ES_BANKS, SWIFT: ES_SWIFT, bankGuess: esBankGuess_, bankHits: esBankHits_, bankInfo: esBankInfo_, bankResolve: esBankResolve_, trxKey: esTrxKey_, planRateFill: esPlanRateFill_, planSheetFill: esPlanSheetFill_, deriveRate: esDeriveRate_, rateEgp: esRateEgp_, midTotals: esMidTotals_, shiftMonth: esShiftMonth_,
  RAW_FIELDS: ES_RAW_FIELDS, RAW_REQUIRED: ES_RAW_REQUIRED,
  isDate: esIsDate_, key: esKey_, keyParts: esKeyParts_, validYMD: esValidYMD_, serialToKey: esSerialToKey_,
  keyToSerial: esKeyToSerial_, addDays: esAddDays_, keyLabel: esKeyLabel_, payLabel: esPayLabel_, keyDMY: esKeyDMY_,
  keyISO: esKeyISO_, isoToKey: esISOToKey_, fmtC: esFmtC_, normText: esNormText_, normTid: esNormTid_, num: esNum_,
  parseTextDate: esParseTextDate_, parseTime: esParseTime_, timeLabel: esTimeLabel_, parseDays: esParseDays_,
  bankState: esBankState_, bankCode: esBankCode_, computeLines: esComputeLines_, eligible: esEligible_,
  summary: esSummary_, fingerprint: esFingerprint_, a1Runs: esA1Runs_, rowRuns: esRowRuns_, colLetter: esColLetter_,
  esc: esEsc_, importCell: esImportCell_, planImport: esPlanImport_, headerMap: esHeaderMap_, trxSeq: esTrxSeq_,
  recsFromColumns: esRecsFromColumns_, markDuplicates: esMarkDuplicates_, tidIndex: esTidIndex_, tidDays: esTidDays_,
  unpaidOverview: esUnpaidOverview_, swapSuspects: esSwapSuspects_, checkDates: esCheckDates_, applyDateFixes: esApplyDateFixes_,
  issues: esIssues_, search: esSearch_, searchText: esSearchText_,
  nextBatchId: esNextBatchId_, bankFileName: esBankFileName_, bankRows: esBankRows_, bankGroups: esBankGroups_, bankOrder: esBankOrder_, trimOverlaps: esTrimOverlaps_, checkSales: esCheckSales_, looseKey: esLooseKey_, monthFixes: esMonthFixes_, accKey: esAccKey_, paidAdj: esPaidAdj_,
  parseSalesGrid: esParseSalesGrid_, numToPlain: esNumToPlain_, cellKey: esCellKey_, todayKey: esTodayKey_
};
if (typeof module === 'object' && module.exports) module.exports = api;
else root.ESEngine = api;
})(typeof self !== 'undefined' ? self : this);
