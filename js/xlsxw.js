/*!
 * Event Settlement - small .xlsx writer with cell colours (SheetJS Community cannot write fills).
 * Used for the bank bulk file (yellow columns, like the Banque Misr template) and the Finance breakdown.
 *   ESXlsx.build(sheets) -> Uint8Array (a real .xlsx, stored ZIP)
 *   ESXlsx.save(name, sheets)
 * sheet: { name, rows: [[cell]], cols: [width], yellow: [col index], text: [col index], money: [col index], bold: [row index] }
 * A cell is a string, a number, '' / null (empty).
 */
(function (root) {
'use strict';
var CRC = (function () {
  var t = new Int32Array(256);
  for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(u8) { var c = -1; for (var i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function utf8(s) { return new TextEncoder().encode(s); }

function zip(files) {
  var parts = [], central = [], off = 0;
  files.forEach(function (f) {
    var name = utf8(f.name), data = utf8(f.data), crc = crc32(data);
    var lh = new Uint8Array(30 + name.length), d = new DataView(lh.buffer);
    d.setUint32(0, 0x04034B50, true); d.setUint16(4, 20, true); d.setUint16(6, 0x0800, true); d.setUint16(8, 0, true);
    d.setUint16(10, 0, true); d.setUint16(12, 0x21, true); d.setUint32(14, crc, true);
    d.setUint32(18, data.length, true); d.setUint32(22, data.length, true); d.setUint16(26, name.length, true); d.setUint16(28, 0, true);
    lh.set(name, 30);
    var ch = new Uint8Array(46 + name.length), e = new DataView(ch.buffer);
    e.setUint32(0, 0x02014B50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint16(10, 0, true);
    e.setUint16(12, 0, true); e.setUint16(14, 0x21, true); e.setUint32(16, crc, true); e.setUint32(20, data.length, true); e.setUint32(24, data.length, true);
    e.setUint16(28, name.length, true); e.setUint32(42, off, true);
    ch.set(name, 46);
    parts.push(lh, data); central.push(ch);
    off += lh.length + data.length;
  });
  var cs = central.reduce(function (s, c) { return s + c.length; }, 0);
  var end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054B50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true);
  v.setUint32(12, cs, true); v.setUint32(16, off, true);
  var all = parts.concat(central, [end]), len = all.reduce(function (s, p) { return s + p.length; }, 0);
  var out = new Uint8Array(len), at = 0;
  all.forEach(function (p) { out.set(p, at); at += p.length; });
  return out;
}

function x(s) {
  return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function colName(c) { var s = ''; c++; while (c) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; }

/* style ids: 0 plain, 1 text, 2 money, 3 yellow, 4 yellow text, 5 yellow money, 6 bold, 7 bold money */
var STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="8">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>' +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function sheetXml(sh) {
  var yellow = {}, text = {}, money = {}, bold = {};
  (sh.yellow || []).forEach(function (c) { yellow[c] = 1; });
  (sh.text || []).forEach(function (c) { text[c] = 1; });
  (sh.money || []).forEach(function (c) { money[c] = 1; });
  (sh.bold || []).forEach(function (r) { bold[r] = 1; });
  var out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
  if (sh.cols && sh.cols.length) {
    out += '<cols>' + sh.cols.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>';
  }
  out += '<sheetData>';
  sh.rows.forEach(function (row, r) {
    out += '<row r="' + (r + 1) + '">';
    var width = Math.max(row.length, sh.yellow ? Math.max.apply(null, sh.yellow.concat([0])) + 1 : 0);
    for (var c = 0; c < width; c++) {
      var v = row[c], ref = colName(c) + (r + 1), head = r === 0;
      var isNum = typeof v === 'number' && isFinite(v);
      var st = 0;
      if (bold[r]) st = isNum && money[c] ? 7 : 6;
      else if (yellow[c]) st = head ? 3 : (isNum && money[c] ? 5 : (text[c] ? 4 : 3));
      else if (!head && isNum && money[c]) st = 2;
      else if (!head && text[c]) st = 1;
      if (v === null || v === undefined || v === '') { if (st) out += '<c r="' + ref + '" s="' + st + '"/>'; continue; }
      if (isNum && !(text[c] && !head)) out += '<c r="' + ref + '"' + (st ? ' s="' + st + '"' : '') + '><v>' + v + '</v></c>';
      else out += '<c r="' + ref + '"' + (st ? ' s="' + st + '"' : '') + ' t="inlineStr"><is><t xml:space="preserve">' + x(v) + '</t></is></c>';
    }
    out += '</row>';
  });
  return out + '</sheetData></worksheet>';
}

function build(sheets) {
  var files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') +
      '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      sheets.map(function (s, i) { return '<sheet name="' + x(String(s.name).replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31)) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') +
      '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
      '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: STYLES }
  ];
  sheets.forEach(function (s, i) { files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s) }); });
  return zip(files);
}

function save(name, sheets) {
  var blob = new Blob([build(sheets)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = String(name).replace(/[\\/:*?"<>|]+/g, '_') + '.xlsx';
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

var api = { build: build, save: save };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.ESXlsx = api;
})(typeof self !== 'undefined' ? self : this);
