import test from 'node:test';
import assert from 'node:assert/strict';
import {
  onRequest,
  validateOrderPayload,
  formatAlgiersDate,
  ORDER_ID_RE
} from '../functions/api/order.js';
import { createTestDb } from './helpers/sqlite-d1.js';

const ORIGIN = 'https://vexnar.pages.dev';

let counter = 0;
function makePayload(overrides = {}) {
  counter += 1;
  return {
    submissionId: 'sub-test-' + String(counter).padStart(6, '0') + '-abcd',
    fullName: 'أمين تجريبي',
    phone: '0550' + String(100000 + counter).slice(-6),
    wilayaCode: '16',
    wilaya: 'الجزائر',
    commune: 'باب الزوار',
    notes: 'ملاحظة اختبار',
    consent: true,
    website: '',
    utmSource: 'facebook',
    utmMedium: 'cpc',
    utmCampaign: 'test',
    page: 'https://vexnar.pages.dev/',
    ...overrides
  };
}

function makeRequest(payload, options = {}) {
  const url = options.url || 'https://vexnar.pages.dev/api/order';
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (options.origin !== null && !('Origin' in headers)) {
    headers.Origin = options.origin || ORIGIN;
  }
  if (options.method === 'GET' || options.method === 'PUT') {
    return new Request(url, { method: options.method, headers });
  }
  return new Request(url, {
    method: 'POST',
    headers,
    body: options.rawBody !== undefined ? options.rawBody : JSON.stringify(payload)
  });
}

async function callOrder(payload, db, options = {}) {
  const request = options.request || makeRequest(payload, options);
  const env = options.env !== undefined ? options.env : { ORDERS_DB: db };
  const pending = [];
  const waitUntil = options.waitUntil || (promise => { pending.push(promise); });
  const response = await onRequest({ request, env, waitUntil });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch (_) {
    body = null;
  }
  return { status: response.status, body, text, pending };
}

test('formatAlgiersDate converts UTC to Algiers local time (UTC+1)', () => {
  const result = formatAlgiersDate(new Date('2026-12-18T23:30:05.000Z'));
  assert.equal(result.localTimestamp, '2026-12-19 00:30:05');
  assert.equal(result.yyMMdd, '261219');
});

test('validateOrderPayload accepts a valid payload and normalizes phone', () => {
  const payload = makePayload({ phone: '0550 12 34 56' });
  const result = validateOrderPayload(payload);
  assert.equal(result.ok, true);
  assert.equal(result.data.phone, '0550123456');
  assert.equal(result.data.submissionId, payload.submissionId);
});

test('validateOrderPayload rejects invalid inputs with existing error codes', () => {
  assert.equal(validateOrderPayload(makePayload({ submissionId: 'short' })).error, 'invalid_submission');
  assert.equal(validateOrderPayload(makePayload({ fullName: 'أب' })).error, 'invalid_name');
  assert.equal(validateOrderPayload(makePayload({ phone: '0450123456' })).error, 'invalid_phone');
  assert.equal(validateOrderPayload(makePayload({ wilayaCode: '99' })).error, 'invalid_wilaya');
  assert.equal(validateOrderPayload(makePayload({ commune: '' })).error, 'invalid_location');
  assert.equal(validateOrderPayload(makePayload({ consent: false })).error, 'consent_required');
  assert.equal(validateOrderPayload(makePayload({ website: 'http://spam.example' })).error, 'spam_detected');
});

test('POST /api/order stores an order and returns its ID', async () => {
  const { db, sqlite } = createTestDb();
  const payload = makePayload();
  const result = await callOrder(payload, db);
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.match(result.body.orderId, ORDER_ID_RE);
  assert.equal(result.body.duplicate, undefined);

  const row = sqlite.prepare('SELECT * FROM orders WHERE submission_id = ?').get(payload.submissionId);
  assert.ok(row);
  assert.equal(row.order_id, result.body.orderId);
  assert.equal(row.full_name, payload.fullName);
  assert.equal(row.phone, payload.phone);
  assert.equal(row.status, 'جديد');
  assert.equal(row.synced_at, null);
  assert.equal('daira' in row, false);
});

test('accepts payloads from cached old pages that still send a daira field, but never stores it', () => {
  const payload = makePayload({ daira: 'باب الزوار' });
  const result = validateOrderPayload(payload);
  assert.equal(result.ok, true);
  assert.equal('daira' in result.data, false);
});

test('duplicate submissionId returns the same order ID without adding another row', async () => {
  const { db, sqlite } = createTestDb();
  const payload = makePayload();
  const first = await callOrder(payload, db);
  const second = await callOrder(payload, db);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.ok, true);
  assert.equal(second.body.orderId, first.body.orderId);
  assert.equal(second.body.duplicate, true);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM orders').get();
  assert.equal(Number(count.n), 1);
});

test('same phone creates a new order each time with a new submissionId', async () => {
  const { db, sqlite } = createTestDb();
  const phone = '0661234567';
  const firstPayload = makePayload({ phone });
  const secondPayload = makePayload({ phone });
  const first = await callOrder(firstPayload, db);
  const second = await callOrder(secondPayload, db);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.ok, true);
  assert.notEqual(second.body.orderId, first.body.orderId);
  assert.equal(second.body.duplicate, undefined);
  assert.equal(second.body.resumeToken, undefined);
  assert.equal('trialDownloadUrl' in second.body, false);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM orders WHERE phone = ?').get(phone);
  assert.equal(Number(count.n), 2);

  const firstUrl = 'https://vexnar.pages.dev/api/order?token=' + encodeURIComponent(firstPayload.submissionId);
  const firstStatus = await callOrder(null, db, { request: makeRequest(null, { method: 'GET', url: firstUrl, origin: null }) });
  assert.equal(firstStatus.body.found, true);
  assert.equal(firstStatus.body.orderId, first.body.orderId);
  const secondUrl = 'https://vexnar.pages.dev/api/order?token=' + encodeURIComponent(secondPayload.submissionId);
  const secondStatus = await callOrder(null, db, { request: makeRequest(null, { method: 'GET', url: secondUrl, origin: null }) });
  assert.equal(secondStatus.body.found, true);
  assert.equal(secondStatus.body.orderId, second.body.orderId);
});

test('GET /api/order?token= returns the saved order for idempotency checks', async () => {
  const { db } = createTestDb();
  const payload = makePayload();
  const created = await callOrder(payload, db);
  const statusUrl = 'https://vexnar.pages.dev/api/order?token=' + encodeURIComponent(payload.submissionId);
  const found = await callOrder(null, db, { request: makeRequest(null, { method: 'GET', url: statusUrl, origin: null }) });
  assert.equal(found.status, 200);
  assert.equal(found.body.ok, true);
  assert.equal(found.body.found, true);
  assert.equal(found.body.orderId, created.body.orderId);

  const missingUrl = 'https://vexnar.pages.dev/api/order?token=does-not-exist-123456';
  const missing = await callOrder(null, db, { request: makeRequest(null, { method: 'GET', url: missingUrl, origin: null }) });
  assert.equal(missing.body.found, false);
  assert.equal(missing.body.orderId, '');
});

test('rejects cross-origin, unsupported methods, oversized and invalid bodies', async () => {
  const { db } = createTestDb();
  const payload = makePayload();

  const foreign = await callOrder(payload, db, { origin: 'https://evil.example' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.body.error, 'forbidden_origin');

  const put = await callOrder(null, db, { request: makeRequest(null, { method: 'PUT' }) });
  assert.equal(put.status, 405);

  const badJson = await callOrder(null, db, { rawBody: '{broken' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error, 'invalid_json');

  const tooLarge = await callOrder(null, db, { rawBody: JSON.stringify({ ...payload, notes: 'x'.repeat(25000) }) });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.body.error, 'payload_too_large');
});

test('returns 503 when the D1 binding is missing', async () => {
  const result = await callOrder(makePayload(), null, { env: {} });
  assert.equal(result.status, 503);
  assert.equal(result.body.ok, false);
  assert.equal(result.body.error, 'database_not_configured');
});

test('20 simultaneous orders from different phones are all accepted with unique IDs', async () => {
  const { db, sqlite } = createTestDb();
  const payloads = Array.from({ length: 20 }, (_, i) => makePayload({ phone: '07' + String(10000000 + i) }));
  const results = await Promise.all(payloads.map(payload => callOrder(payload, db)));
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.match(result.body.orderId, ORDER_ID_RE);
  }
  const ids = new Set(results.map(result => result.body.orderId));
  assert.equal(ids.size, 20);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM orders').get();
  assert.equal(Number(count.n), 20);
});

test('simultaneous duplicate submissions create one row and return the same order ID', async () => {
  const { db, sqlite } = createTestDb();
  const payload = makePayload();
  const results = await Promise.all(Array.from({ length: 5 }, () => callOrder(payload, db)));
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
  }
  const orderIds = new Set(results.map(result => result.body.orderId));
  assert.equal(orderIds.size, 1);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM orders').get();
  assert.equal(Number(count.n), 1);
});

test('order responses never expose a trial download URL', async () => {
  const { db } = createTestDb();
  const first = await callOrder(makePayload(), db);
  assert.equal(first.status, 200);
  assert.equal('trialDownloadUrl' in first.body, false);

  // استجابة مكررة (نفس submissionId) لا تُرجع رابط تحميل
  const payload = makePayload();
  await callOrder(payload, db);
  const duplicate = await callOrder(payload, db);
  assert.equal(duplicate.body.ok, true);
  assert.equal('trialDownloadUrl' in duplicate.body, false);

  // متغير البيئة القديم لا يعيد إظهار الرابط
  const withOldEnv = await callOrder(makePayload(), db, {
    env: { ORDERS_DB: db, TRIAL_DOWNLOAD_URL: 'https://dl.example.test/Vexnar-Trial.exe' }
  });
  assert.equal(withOldEnv.status, 200);
  assert.equal('trialDownloadUrl' in withOldEnv.body, false);

  // الحالة (GET) لا تُظهر أي رابط تحميل
  const statusUrl = 'https://vexnar.pages.dev/api/order?token=' + encodeURIComponent(payload.submissionId);
  const found = await callOrder(null, db, { request: makeRequest(null, { method: 'GET', url: statusUrl, origin: null }) });
  assert.equal(found.body.found, true);
  assert.equal('trialDownloadUrl' in found.body, false);

  const missingUrl = 'https://vexnar.pages.dev/api/order?token=missing-token-123456';
  const missing = await callOrder(null, db, { request: makeRequest(null, { method: 'GET', url: missingUrl, origin: null }) });
  assert.equal(missing.body.found, false);
  assert.equal('trialDownloadUrl' in missing.body, false);

  // الهاتف المكرر يُسجَّل كطلب جديد مستقل بلا رابط تحميل
  const phone = '0661234567';
  const accepted = await callOrder(makePayload({ phone }), db);
  assert.equal('trialDownloadUrl' in accepted.body, false);
  const another = await callOrder(makePayload({ phone }), db);
  assert.equal(another.status, 200);
  assert.equal(another.body.ok, true);
  assert.notEqual(another.body.orderId, accepted.body.orderId);
  assert.equal('trialDownloadUrl' in another.body, false);
});

test('accepts orders from Tlemcen and from any other wilaya without rejection', async () => {
  const { db } = createTestDb();
  const cases = [
    { wilayaCode: '13', wilaya: 'تلمسان', commune: 'تلمسان' },
    { wilayaCode: '31', wilaya: 'وهران', commune: 'وهران' },
    { wilayaCode: '01', wilaya: 'أدرار', commune: 'أدرار' },
    { wilayaCode: '58', wilaya: 'المنيعة', commune: 'المنيعة' }
  ];
  for (const location of cases) {
    const result = await callOrder(makePayload(location), db);
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.match(result.body.orderId, ORDER_ID_RE);
  }
});

test('new order sends a Meta Conversions API Lead with the same event ID and is queued with waitUntil', async () => {
  const { db } = createTestDb();
  const payload = makePayload({
    fbp: 'fb.1.1798576000000.1234567890',
    fbc: 'fb.1.1798576000000.IwAR1234567890abcdef'
  });
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const result = await callOrder(payload, db, {
      env: { ORDERS_DB: db, META_CAPI_TOKEN: 'test-token' },
      headers: { 'CF-Connecting-IP': '203.0.113.7', 'User-Agent': 'VexnarTest/1.0' }
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.equal(result.pending.length, 1);
    await Promise.all(result.pending);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://graph.facebook.com/v23.0/1568977221735281/events');
    assert.equal(calls[0].init.method, 'POST');
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.access_token, 'test-token');
    assert.equal(sent.test_event_code, undefined);
    assert.equal(sent.data.length, 1);
    const event = sent.data[0];
    assert.equal(event.event_name, 'Lead');
    assert.equal(event.event_id, result.body.orderId);
    assert.equal(event.action_source, 'website');
    assert.equal(event.event_source_url, payload.page);
    assert.deepEqual(event.custom_data, {
      value: 19900,
      currency: 'DZD',
      content_name: 'Vexnar Order',
      content_category: 'Landing Page'
    });
    assert.equal(event.user_data.client_ip_address, '203.0.113.7');
    assert.equal(event.user_data.client_user_agent, 'VexnarTest/1.0');
    assert.equal(event.user_data.fbp, payload.fbp);
    assert.equal(event.user_data.fbc, payload.fbc);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('duplicate submission does not send a second Meta Conversions API Lead', async () => {
  const { db } = createTestDb();
  const payload = makePayload();
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
  };
  try {
    const env = { ORDERS_DB: db, META_CAPI_TOKEN: 'test-token' };
    const first = await callOrder(payload, db, { env });
    await Promise.all(first.pending);
    const second = await callOrder(payload, db, { env });
    await Promise.all(second.pending);
    assert.equal(second.body.duplicate, true);
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Meta Conversions API includes the optional test event code and tolerates failures', async () => {
  const { db } = createTestDb();
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  console.error = () => {};
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response('{"error":{"message":"test"}}', { status: 500 });
  };
  try {
    const first = await callOrder(makePayload(), db, {
      env: { ORDERS_DB: db, META_CAPI_TOKEN: 'test-token', META_CAPI_TEST_EVENT_CODE: 'TEST12345' }
    });
    await Promise.all(first.pending);
    assert.equal(first.status, 200);
    assert.equal(first.body.ok, true);
    assert.equal(JSON.parse(calls[0].init.body).test_event_code, 'TEST12345');

    const second = await callOrder(makePayload(), db, {
      env: { ORDERS_DB: db, META_CAPI_TOKEN: 'test-token' }
    });
    await Promise.all(second.pending);
    assert.equal(second.status, 200);
    assert.equal(second.body.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
  }
});

test('invalid fbp and fbc values are discarded from the payload', () => {
  const result = validateOrderPayload(makePayload({ fbp: 'not-a-cookie', fbc: 'javascript:alert(1)' }));
  assert.equal(result.ok, true);
  assert.equal(result.data.fbp, '');
  assert.equal(result.data.fbc, '');
});

test('simultaneous orders from the same phone get unique order IDs and separate rows', async () => {
  const { db, sqlite } = createTestDb();
  const phone = '0770123456';
  const payloads = [makePayload({ phone }), makePayload({ phone }), makePayload({ phone })];
  const results = await Promise.all(payloads.map(payload => callOrder(payload, db)));
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
  }
  const orderIds = new Set(results.map(result => result.body.orderId));
  assert.equal(orderIds.size, 3);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM orders WHERE phone = ?').get(phone);
  assert.equal(Number(count.n), 3);
});
