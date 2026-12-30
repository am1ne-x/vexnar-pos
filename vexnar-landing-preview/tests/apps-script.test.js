import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const codeGsPath = path.resolve(currentDir, '../google-apps-script/Code.gs');
const codeGs = readFileSync(codeGsPath, 'utf8');

function makeRange(sheet, row, col, numRows = 1, numCols = 1) {
  const range = {
    getValue() {
      return sheet.cell(row, col);
    },
    getValues() {
      const out = [];
      for (let r = 0; r < numRows; r++) {
        const line = [];
        for (let c = 0; c < numCols; c++) line.push(sheet.cell(row + r, col + c));
        out.push(line);
      }
      return out;
    },
    setValues(values) {
      for (let r = 0; r < values.length; r++) {
        for (let c = 0; c < values[r].length; c++) {
          sheet.setCell(row + r, col + c, values[r][c]);
        }
      }
      return range;
    },
    setNumberFormat() { sheet.formats.push({ row, col, numRows, numCols }); return range; },
    setBackground() { return range; },
    setFontColor() { return range; },
    setFontWeight() { return range; },
    setHorizontalAlignment() { return range; },
    setVerticalAlignment() { return range; },
    setDataValidation() { return range; }
  };
  return range;
}

function makeSheet(initialRows) {
  const rows = initialRows.map(line => line.slice());
  let maxColumns = 15;
  const sheet = {
    formats: [],
    validations: [],
    cell(row, col) {
      if (!rows[row - 1]) return '';
      const value = rows[row - 1][col - 1];
      return value === undefined || value === null ? '' : value;
    },
    setCell(row, col, value) {
      while (rows.length < row) rows.push([]);
      const line = rows[row - 1];
      while (line.length < col) line.push('');
      line[col - 1] = value;
    },
    getLastRow() {
      return rows.length;
    },
    getLastColumn() {
      let last = 0;
      for (const line of rows) last = Math.max(last, line.length);
      return last;
    },
    getMaxColumns() {
      return Math.max(maxColumns, sheet.getLastColumn());
    },
    insertColumnsAfter(after, count) {
      maxColumns += Number(count) || 0;
    },
    deleteColumn(col) {
      for (const line of rows) line.splice(col - 1, 1);
      if (maxColumns > 14) maxColumns -= 1;
    },
    getRange(row, col, numRows, numCols) {
      return makeRange(sheet, row, col, numRows, numCols);
    },
    setRightToLeft() { return sheet; },
    setFrozenRows() { return sheet; },
    setRowHeight() { return sheet; },
    setColumnWidth() { return sheet; },
    insertSheet() { return sheet; },
    get rows() { return rows; }
  };
  return sheet;
}

function createAppsScriptHarness(options = {}) {
  const properties = { ...(options.properties || {}) };
  const cache = {};
  const sheet = makeSheet(options.rows || [options.headers || Array.from({ length: 14 }, (_, i) => 'H' + (i + 1))]);
  const calls = { fetch: [], consoleErrors: [] };
  let nextFetchResponse = options.fetchResponse || { code: 200, text: '{}' };

  const context = {
    console: {
      error(message) { calls.consoleErrors.push(String(message)); },
      log() {},
      warn() {}
    },
    PropertiesService: {
      getScriptProperties() {
        return { getProperty: key => (key in properties ? properties[key] : null) };
      }
    },
    LockService: {
      getScriptLock() {
        return { waitLock() {}, releaseLock() {} };
      }
    },
    CacheService: {
      getScriptCache() {
        return {
          get: key => cache[key] || null,
          put: (key, value) => { cache[key] = value; }
        };
      }
    },
    Utilities: {
      formatDate() { return '2026-12-18 12:00:00'; }
    },
    ContentService: {
      MimeType: { JSON: 'json', JAVASCRIPT: 'javascript' },
      createTextOutput(text) {
        return {
          text,
          mimeType: '',
          setMimeType(mimeType) { this.mimeType = mimeType; return this; }
        };
      }
    },
    SpreadsheetApp: {
      getActiveSpreadsheet() {
        return { getSheetByName: () => sheet, insertSheet: () => sheet };
      },
      newDataValidation() {
        const builder = {
          requireValueInList() { return builder; },
          setAllowInvalid() { return builder; },
          build() { return {}; }
        };
        return builder;
      }
    },
    UrlFetchApp: {
      fetch(url, params) {
        calls.fetch.push({ url, params });
        if (typeof options.fetchHandler === 'function') return options.fetchHandler(url, params);
        return {
          getResponseCode: () => nextFetchResponse.code,
          getContentText: () => nextFetchResponse.text
        };
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(codeGs, context);
  return {
    context,
    sheet,
    calls,
    setFetchResponse(response) { nextFetchResponse = response; }
  };
}

function makeExistingRow(overrides = {}) {
  const row = [
    '2026-12-17 10:00:00',
    'VX-261217-0001',
    'جديد',
    'زبون قديم',
    '0550111111',
    '16 — الجزائر',
    'باب الزوار',
    '',
    'مباشر',
    '',
    '',
    '',
    'https://vexnar.pages.dev/',
    'sub-existing-0001'
  ];
  for (const [index, value] of Object.entries(overrides)) row[Number(index)] = value;
  return row;
}

function makeIngestOrder(overrides = {}) {
  return {
    orderId: 'VX-261218-0001',
    submissionId: 'sub-new-00000001',
    timestamp: '2026-12-18 11:30:00',
    fullName: 'زبون جديد',
    phone: '0550222222',
    wilayaCode: '16',
    wilaya: 'الجزائر',
    commune: 'باب الزوار',
    notes: 'ملاحظة',
    utmSource: 'facebook',
    utmMedium: 'cpc',
    utmCampaign: 'camp',
    page: 'https://vexnar.pages.dev/',
    ...overrides
  };
}

test('Code.gs parses without syntax errors', () => {
  assert.doesNotThrow(() => new vm.Script(codeGs));
});

test('ingestOrders requires a configured matching secret', () => {
  const noSecret = createAppsScriptHarness();
  const r1 = noSecret.context.handleIngestOrders_({ key: 'x', orders: [] });
  assert.equal(JSON.parse(r1.text).error, 'sync_not_configured');

  const wrong = createAppsScriptHarness({ properties: { SYNC_SECRET: 'right-secret' } });
  const r2 = wrong.context.handleIngestOrders_({ key: 'wrong-secret', orders: [] });
  assert.equal(JSON.parse(r2.text).error, 'unauthorized');
});

test('ingestOrders appends new rows, deduplicates existing ones, and rejects invalid items', () => {
  const harness = createAppsScriptHarness({
    properties: { SYNC_SECRET: 'sync-secret' },
    rows: [Array.from({ length: 14 }, (_, i) => 'H' + (i + 1)), makeExistingRow()]
  });
  const payload = {
    action: 'ingestOrders',
    key: 'sync-secret',
    orders: [
      makeIngestOrder({ notes: '=1+1' }),
      makeIngestOrder({ orderId: 'VX-261217-0001', submissionId: 'sub-existing-0001' }),
      makeIngestOrder({ orderId: 'VX-261218-0002', submissionId: 'sub-bad-00000002', phone: '12345' })
    ]
  };
  const result = JSON.parse(harness.context.handleIngestOrders_(payload).text);
  assert.equal(result.ok, true);
  assert.deepEqual(result.accepted, ['VX-261218-0001']);
  assert.deepEqual(result.duplicates, ['VX-261217-0001']);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].error, 'invalid_phone');

  assert.equal(harness.sheet.rows.length, 3);
  const appended = harness.sheet.rows[2];
  assert.equal(appended.length, 14);
  assert.equal(appended[0], '2026-12-18 11:30:00');
  assert.equal(appended[1], 'VX-261218-0001');
  assert.equal(appended[2], 'جديد');
  assert.equal(appended[3], 'زبون جديد');
  assert.equal(appended[4], '0550222222');
  assert.equal(appended[5], '16 — الجزائر');
  assert.equal(appended[6], 'باب الزوار');
  assert.equal(appended[7], "'=1+1");
  assert.equal(appended[8], 'facebook');
  assert.equal(appended[13], 'sub-new-00000001');
});

test('migrates the legacy sheet layout once by deleting the daira column', () => {
  const legacyHeaders = [
    'التاريخ والوقت', 'رقم الطلب', 'الحالة', 'الاسم الكامل', 'رقم الهاتف', 'الولاية',
    'الدائرة', 'البلدية', 'الملاحظة', 'المصدر', 'UTM Source', 'UTM Medium',
    'UTM Campaign', 'رابط الصفحة', 'معرّف الإرسال'
  ];
  const legacyRow = ['2026-12-17 10:00:00', 'VX-261217-0001', 'جديد', 'زبون قديم', '0550111111',
    '16 — الجزائر', 'باب الزوار', 'باب الزوار', '', 'مباشر', '', '', '', 'https://vexnar.pages.dev/', 'sub-existing-0001'];
  const harness = createAppsScriptHarness({
    properties: { SYNC_SECRET: 'sync-secret' },
    rows: [legacyHeaders, legacyRow]
  });
  const payload = { key: 'sync-secret', orders: [makeIngestOrder()] };
  const result = JSON.parse(harness.context.handleIngestOrders_(payload).text);
  assert.equal(result.ok, true);
  assert.deepEqual(result.accepted, ['VX-261218-0001']);

  assert.equal(harness.sheet.rows[0].length, 14);
  assert.equal(harness.sheet.rows[0].includes('الدائرة'), false);
  assert.equal(harness.sheet.rows[0][6], 'البلدية');
  assert.equal(harness.sheet.rows[0][13], 'معرّف الإرسال');
  assert.equal(harness.sheet.rows[1].length, 14);
  assert.equal(harness.sheet.rows[1][6], 'باب الزوار');
  assert.equal(harness.sheet.rows[2].length, 14);
  assert.equal(harness.sheet.rows[2][13], 'sub-new-00000001');
});

test('retrying the same ingest batch does not duplicate rows', () => {
  const harness = createAppsScriptHarness({
    properties: { SYNC_SECRET: 'sync-secret' }
  });
  const payload = { key: 'sync-secret', orders: [makeIngestOrder()] };
  const first = JSON.parse(harness.context.handleIngestOrders_(payload).text);
  assert.deepEqual(first.accepted, ['VX-261218-0001']);
  assert.equal(harness.sheet.rows.length, 2);
  const second = JSON.parse(harness.context.handleIngestOrders_(payload).text);
  assert.deepEqual(second.accepted, []);
  assert.deepEqual(second.duplicates, ['VX-261218-0001']);
  assert.equal(harness.sheet.rows.length, 2);
});

test('regular order POST is forwarded to Cloudflare /api/order', () => {
  const harness = createAppsScriptHarness({
    fetchResponse: { code: 200, text: JSON.stringify({ ok: true, orderId: 'VX-261218-0005' }) }
  });
  const payload = { submissionId: 'sub-legacy-000001', fullName: 'زبون', phone: '0550333333' };
  const result = JSON.parse(harness.context.doPost({ postData: { contents: JSON.stringify(payload) } }).text);
  assert.equal(result.ok, true);
  assert.equal(result.orderId, 'VX-261218-0005');
  assert.equal(harness.calls.fetch.length, 1);
  assert.equal(harness.calls.fetch[0].url, 'https://vexnar.pages.dev/api/order');
  assert.equal(harness.calls.fetch[0].params.method, 'post');
  assert.deepEqual(JSON.parse(harness.calls.fetch[0].params.payload), payload);
});

test('order forwarding returns Cloudflare validation errors as-is', () => {
  const harness = createAppsScriptHarness({
    fetchResponse: { code: 429, text: JSON.stringify({ ok: false, error: 'rate_limited' }) }
  });
  const result = JSON.parse(harness.context.doPost({ postData: { contents: JSON.stringify({ submissionId: 'sub-x-00000001' }) } }).text);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'rate_limited');
});

test('status lookup checks Cloudflare and supports JSONP callback', () => {
  const harness = createAppsScriptHarness({
    fetchResponse: { code: 200, text: JSON.stringify({ ok: true, found: true, orderId: 'VX-261218-0009' }) }
  });
  const output = harness.context.doGet({
    parameter: { action: 'status', token: 'sub-legacy-000001', callback: 'myCallback' }
  });
  assert.equal(output.mimeType, 'javascript');
  assert.equal(output.text, 'myCallback({"ok":true,"found":true,"orderId":"VX-261218-0009"})');
  assert.equal(harness.calls.fetch[0].url, 'https://vexnar.pages.dev/api/order?token=sub-legacy-000001');
});
