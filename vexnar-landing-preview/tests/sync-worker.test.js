import test from 'node:test';
import assert from 'node:assert/strict';
import { syncPendingOrders, buildIngestPayload } from '../sync-worker/src/index.js';
import { createTestDb } from './helpers/sqlite-d1.js';

const ENDPOINT = 'https://script.google.com/macros/s/test/exec';

function seedOrder(sqlite, index, overrides = {}) {
  const order = {
    submission_id: 'sub-sync-' + String(index).padStart(6, '0'),
    order_id: 'VX-261218-' + String(index).padStart(4, '0'),
    created_at: '2026-12-18T10:0' + (index % 10) + ':00.000Z',
    created_at_local: '2026-12-18 11:0' + (index % 10) + ':00',
    status: 'جديد',
    full_name: 'زبون ' + index,
    phone: '0550' + String(100000 + index).slice(-6),
    wilaya_code: '16',
    wilaya: 'الجزائر',
    commune: 'باب الزوار',
    notes: '',
    utm_source: 'facebook',
    utm_medium: 'cpc',
    utm_campaign: 'camp',
    page_url: 'https://vexnar.pages.dev/',
    visitor_id: 'v_1234567890abcdef',
    session_id: 's_12345678',
    ...overrides
  };
  sqlite
    .prepare(
      `INSERT INTO orders (
         submission_id, order_id, created_at, created_at_local, status, full_name, phone,
         wilaya_code, wilaya, commune, notes, utm_source, utm_medium, utm_campaign,
         page_url, visitor_id, session_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      order.submission_id,
      order.order_id,
      order.created_at,
      order.created_at_local,
      order.status,
      order.full_name,
      order.phone,
      order.wilaya_code,
      order.wilaya,
      order.commune,
      order.notes,
      order.utm_source,
      order.utm_medium,
      order.utm_campaign,
      order.page_url,
      order.visitor_id,
      order.session_id
    );
  return order;
}

function makeEnv(db) {
  return { ORDERS_DB: db, APPS_SCRIPT_URL: ENDPOINT, SYNC_SECRET: 'test-secret' };
}

test('buildIngestPayload maps D1 rows to Apps Script ingest format', () => {
  const payload = buildIngestPayload(
    [
      {
        order_id: 'VX-261218-0001',
        submission_id: 'sub-000001',
        created_at_local: '2026-12-18 11:00:00',
        full_name: 'زبون',
        phone: '0550123456',
        wilaya_code: '16',
        wilaya: 'الجزائر',
        commune: 'باب الزوار',
        notes: 'ملاحظة',
        utm_source: 'facebook',
        utm_medium: 'cpc',
        utm_campaign: 'camp',
        page_url: 'https://vexnar.pages.dev/',
        visitor_id: '',
        session_id: ''
      }
    ],
    'test-secret'
  );
  assert.equal(payload.action, 'ingestOrders');
  assert.equal(payload.key, 'test-secret');
  assert.equal(payload.orders.length, 1);
  assert.equal(payload.orders[0].orderId, 'VX-261218-0001');
  assert.equal(payload.orders[0].submissionId, 'sub-000001');
  assert.equal(payload.orders[0].wilayaCode, '16');
  assert.equal(payload.orders[0].commune, 'باب الزوار');
  assert.equal('daira' in payload.orders[0], false);
  assert.equal(payload.orders[0].page, 'https://vexnar.pages.dev/');
});

test('no pending orders means no fetch call', async () => {
  const { db } = createTestDb();
  let calls = 0;
  const result = await syncPendingOrders(makeEnv(db), async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  });
  assert.deepEqual(result, { pending: 0, synced: 0, failed: 0 });
  assert.equal(calls, 0);
});

test('syncs accepted and duplicate orders and marks them synced', async () => {
  const { db, sqlite } = createTestDb();
  const first = seedOrder(sqlite, 1);
  const second = seedOrder(sqlite, 2);
  let captured = null;
  const fakeFetch = async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return new Response(
      JSON.stringify({ ok: true, accepted: [first.order_id], duplicates: [second.order_id], rejected: [] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const result = await syncPendingOrders(makeEnv(db), fakeFetch);
  assert.deepEqual(result, { pending: 2, synced: 2, failed: 0 });
  assert.equal(captured.url, ENDPOINT);
  assert.equal(captured.body.action, 'ingestOrders');
  assert.equal(captured.body.key, 'test-secret');
  assert.equal(captured.body.orders.length, 2);

  const rows = sqlite.prepare('SELECT order_id, synced_at, sync_error, sync_attempts FROM orders ORDER BY id').all();
  assert.ok(rows[0].synced_at);
  assert.ok(rows[1].synced_at);
  assert.equal(rows[0].sync_error, '');
  assert.equal(Number(rows[0].sync_attempts), 1);
});

test('failed sync keeps orders pending and records the error for retry', async () => {
  const { db, sqlite } = createTestDb();
  const order = seedOrder(sqlite, 1);
  const fakeFetch = async () => new Response(JSON.stringify({ ok: false, error: 'busy' }), { status: 200 });

  const firstRun = await syncPendingOrders(makeEnv(db), fakeFetch);
  assert.equal(firstRun.pending, 1);
  assert.equal(firstRun.synced, 0);
  assert.equal(firstRun.failed, 1);
  assert.equal(firstRun.error, 'busy');

  let row = sqlite.prepare('SELECT synced_at, sync_attempts, sync_error FROM orders WHERE order_id = ?').get(order.order_id);
  assert.equal(row.synced_at, null);
  assert.equal(Number(row.sync_attempts), 1);
  assert.equal(row.sync_error, 'busy');

  const okFetch = async () =>
    new Response(JSON.stringify({ ok: true, accepted: [order.order_id], duplicates: [], rejected: [] }), { status: 200 });
  const secondRun = await syncPendingOrders(makeEnv(db), okFetch);
  assert.equal(secondRun.synced, 1);
  row = sqlite.prepare('SELECT synced_at, sync_attempts, sync_error FROM orders WHERE order_id = ?').get(order.order_id);
  assert.ok(row.synced_at);
  assert.equal(Number(row.sync_attempts), 2);
  assert.equal(row.sync_error, '');
});

test('network failure increments attempts without marking orders synced', async () => {
  const { db, sqlite } = createTestDb();
  const order = seedOrder(sqlite, 1);
  const fakeFetch = async () => {
    throw new Error('network down');
  };
  const result = await syncPendingOrders(makeEnv(db), fakeFetch);
  assert.equal(result.error, 'network down');
  const row = sqlite.prepare('SELECT synced_at, sync_attempts, sync_error FROM orders WHERE order_id = ?').get(order.order_id);
  assert.equal(row.synced_at, null);
  assert.equal(Number(row.sync_attempts), 1);
  assert.equal(row.sync_error, 'network down');
});

test('rejected invalid orders are marked handled so they do not block the queue', async () => {
  const { db, sqlite } = createTestDb();
  const bad = seedOrder(sqlite, 1, { submission_id: 'sub-bad-000001' });
  seedOrder(sqlite, 2);
  const fakeFetch = async () =>
    new Response(
      JSON.stringify({
        ok: true,
        accepted: ['VX-261218-0002'],
        duplicates: [],
        rejected: [{ submissionId: bad.submission_id, error: 'invalid_phone' }]
      }),
      { status: 200 }
    );
  const result = await syncPendingOrders(makeEnv(db), fakeFetch);
  assert.equal(result.synced, 2);
  assert.equal(result.failed, 0);
  const row = sqlite.prepare('SELECT synced_at, sync_error FROM orders WHERE order_id = ?').get(bad.order_id);
  assert.ok(row.synced_at);
  assert.equal(row.sync_error, 'rejected:invalid_phone');
});

test('missing sync secret or endpoint records configuration error without calling fetch', async () => {
  const { db, sqlite } = createTestDb();
  const order = seedOrder(sqlite, 1);
  let calls = 0;
  const env = { ORDERS_DB: db, APPS_SCRIPT_URL: ENDPOINT, SYNC_SECRET: '' };
  const result = await syncPendingOrders(env, async () => {
    calls += 1;
    return new Response('{}');
  });
  assert.equal(calls, 0);
  assert.equal(result.error, 'sync_not_configured');
  const row = sqlite.prepare('SELECT synced_at, sync_error FROM orders WHERE order_id = ?').get(order.order_id);
  assert.equal(row.synced_at, null);
  assert.equal(row.sync_error, 'sync_not_configured');
});

test('only 50 pending orders are processed per run', async () => {
  const { db, sqlite } = createTestDb();
  const ids = [];
  for (let i = 1; i <= 55; i++) {
    ids.push(seedOrder(sqlite, i).order_id);
  }
  let captured = null;
  const fakeFetch = async (url, init) => {
    captured = JSON.parse(init.body);
    return new Response(JSON.stringify({ ok: true, accepted: captured.orders.map(o => o.orderId), duplicates: [], rejected: [] }), { status: 200 });
  };
  const firstRun = await syncPendingOrders(makeEnv(db), fakeFetch);
  assert.equal(firstRun.pending, 50);
  assert.equal(firstRun.synced, 50);
  const remaining = sqlite.prepare('SELECT COUNT(*) AS n FROM orders WHERE synced_at IS NULL').get();
  assert.equal(Number(remaining.n), 5);
});
