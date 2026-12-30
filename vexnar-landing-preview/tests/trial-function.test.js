import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { onRequest as claimHandler } from '../functions/api/trial/claim.js';
import { onRequest as checkHandler } from '../functions/api/trial/check.js';
import { createTestDb } from './helpers/sqlite-d1.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' });
const PUBLIC_JWK = publicKey.export({ format: 'jwk' });

const HW = 'a'.repeat(64);
const GUID = 'b'.repeat(64);
const BASE = {
  v: 1,
  deviceKey: HW,
  hwHash: HW,
  guidHash: GUID,
  platform: 'win32'
};

function makeRequest(path, payload, method = 'POST') {
  return new Request('https://vexnar.pages.dev' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(payload)
  });
}

async function call(handler, path, payload, db, options = {}) {
  const env = options.env !== undefined
    ? options.env
    : { ORDERS_DB: db, TRIAL_SIGNING_KEY: PRIVATE_PEM, TRIAL_TOKEN_PUBLIC_JWK: PUBLIC_JWK };
  const response = await handler({
    request: options.request || makeRequest(path, payload, options.method || 'POST'),
    env
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch (_) {
    body = null;
  }
  return { status: response.status, body };
}

function verifyToken(token) {
  const parts = String(token).split('.');
  assert.equal(parts.length, 3);
  const verifier = createVerify('RSA-SHA256');
  verifier.update(parts[0] + '.' + parts[1]);
  verifier.end();
  const signature = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  assert.equal(verifier.verify(PUBLIC_PEM, signature), true);
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  return { header, payload };
}

test('first claim creates a 24-hour trial bound to the device and returns a signed token', async () => {
  const { db, sqlite } = createTestDb();
  const before = Date.now();
  const result = await call(claimHandler, '/api/trial/claim', BASE, db);
  const after = Date.now();
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.active, true);
  assert.equal(result.body.expiresAt - result.body.startedAt, 24 * 60 * 60 * 1000);

  const row = sqlite.prepare('SELECT * FROM trial_claims WHERE device_key = ?').get(HW);
  assert.ok(row);
  assert.equal(row.hw_hash, HW);
  assert.equal(row.guid_hash, GUID);
  assert.ok(row.started_at >= before && row.started_at <= after);
  assert.equal(row.expires_at - row.started_at, 24 * 60 * 60 * 1000);

  const { header, payload } = verifyToken(result.body.token);
  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'VXTR');
  assert.equal(payload.typ, 'vexnar-trial');
  assert.equal(payload.did, HW);
  assert.equal(payload.hw, HW);
  assert.equal(payload.guid, GUID);
  assert.equal(payload.exp - payload.iat, 24 * 60 * 60);
});

test('repeat claim on the same device never restarts or extends the trial', async () => {
  const { db, sqlite } = createTestDb();
  const first = await call(claimHandler, '/api/trial/claim', BASE, db);
  const row = sqlite.prepare('SELECT * FROM trial_claims WHERE device_key = ?').get(HW);
  sqlite.prepare('UPDATE trial_claims SET started_at = ?, expires_at = ? WHERE device_key = ?')
    .run(row.started_at - 1000, row.expires_at - 1000, HW);
  const second = await call(claimHandler, '/api/trial/claim', BASE, db);
  assert.equal(second.status, 200);
  assert.equal(second.body.startedAt, first.body.startedAt - 1000);
  assert.equal(second.body.expiresAt, first.body.expiresAt - 1000);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM trial_claims').get();
  assert.equal(Number(count.n), 1);
});

test('another computer gets an independent trial', async () => {
  const { db } = createTestDb();
  const otherHw = 'c'.repeat(64);
  const first = await call(claimHandler, '/api/trial/claim', BASE, db);
  const second = await call(claimHandler, '/api/trial/claim', { ...BASE, deviceKey: otherHw, hwHash: otherHw }, db);
  assert.equal(first.body.active, true);
  assert.equal(second.body.active, true);
  assert.notEqual(first.body.token, second.body.token);
});

test('guid fallback is accepted when the hardware hash is unavailable', async () => {
  const { db } = createTestDb();
  const result = await call(claimHandler, '/api/trial/claim', {
    ...BASE,
    deviceKey: GUID,
    hwHash: '',
    guidHash: GUID
  }, db);
  assert.equal(result.status, 200);
  assert.equal(result.body.active, true);
  const { payload } = verifyToken(result.body.token);
  assert.equal(payload.did, GUID);
  assert.equal(payload.hw, '');
});

test('concurrent first claims for one device create one row and one trial window', async () => {
  const { db, sqlite } = createTestDb();
  const results = await Promise.all(Array.from({ length: 6 }, () => call(claimHandler, '/api/trial/claim', BASE, db)));
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.equal(result.body.active, true);
  }
  const expires = new Set(results.map(result => result.body.expiresAt));
  assert.equal(expires.size, 1);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM trial_claims').get();
  assert.equal(Number(count.n), 1);
});

test('expired claim stays expired and can never be restarted from the client', async () => {
  const { db, sqlite } = createTestDb();
  await call(claimHandler, '/api/trial/claim', BASE, db);
  const past = Date.now() - 25 * 60 * 60 * 1000;
  sqlite.prepare('UPDATE trial_claims SET started_at = ?, expires_at = ? WHERE device_key = ?')
    .run(past, past + 24 * 60 * 60 * 1000, HW);
  const again = await call(claimHandler, '/api/trial/claim', BASE, db);
  assert.equal(again.status, 200);
  assert.equal(again.body.active, false);
  assert.equal(again.body.reason, 'expired');
  assert.equal(again.body.expiresAt, past + 24 * 60 * 60 * 1000);
  const { payload } = verifyToken(again.body.token);
  const expectedExpiresSec = Math.floor((past + 24 * 60 * 60 * 1000) / 1000);
  assert.equal(payload.exp, expectedExpiresSec);
});

test('revoked claim is reported inactive', async () => {
  const { db, sqlite } = createTestDb();
  await call(claimHandler, '/api/trial/claim', BASE, db);
  sqlite.prepare('UPDATE trial_claims SET revoked_at = ? WHERE device_key = ?').run(Date.now(), HW);
  const result = await call(claimHandler, '/api/trial/claim', BASE, db);
  assert.equal(result.status, 200);
  assert.equal(result.body.active, false);
  assert.equal(result.body.reason, 'revoked');
});

test('check revalidates an active claim and returns a freshly signed token', async () => {
  const { db } = createTestDb();
  const claimed = await call(claimHandler, '/api/trial/claim', BASE, db);
  const checked = await call(checkHandler, '/api/trial/check', { deviceKey: HW, token: claimed.body.token }, db);
  assert.equal(checked.status, 200);
  assert.equal(checked.body.active, true);
  assert.equal(checked.body.expiresAt, claimed.body.expiresAt);
  verifyToken(checked.body.token);
});

test('check refuses malformed tokens and unknown claims', async () => {
  const { db } = createTestDb();
  const invalid = await call(checkHandler, '/api/trial/check', { deviceKey: HW, token: 'bad.token.value' }, db);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error, 'invalid_token');

  const claimed = await call(claimHandler, '/api/trial/claim', BASE, db);
  const parts = claimed.body.token.split('.');
  const forged = `${parts[0]}.${parts[1]}.${'A'.repeat(parts[2].length)}`;
  const badSignature = await call(checkHandler, '/api/trial/check', { deviceKey: HW, token: forged }, db);
  assert.equal(badSignature.status, 400);
  assert.equal(badSignature.body.error, 'invalid_token');
  const otherHw = 'd'.repeat(64);
  const mismatch = await call(checkHandler, '/api/trial/check', { deviceKey: otherHw, token: claimed.body.token }, db);
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error, 'invalid_token');

  const missing = await call(checkHandler, '/api/trial/check', {
    deviceKey: 'e'.repeat(64),
    token: claimed.body.token
  }, db);
  assert.equal(missing.status, 400);

  const { db: emptyDb } = createTestDb();
  const unknown = await call(checkHandler, '/api/trial/check', { deviceKey: HW, token: claimed.body.token }, emptyDb);
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error, 'claim_not_found');
});

test('claim validation rejects malformed hashes, mismatched keys, bad JSON and oversized bodies', async () => {
  const { db } = createTestDb();
  for (const payload of [
    { ...BASE, deviceKey: 'short' },
    { ...BASE, hwHash: 'z'.repeat(64) },
    { ...BASE, deviceKey: GUID },
    { ...BASE, deviceKey: '', hwHash: '', guidHash: '' },
    { ...BASE, hwHash: 'c'.repeat(64), guidHash: 'd'.repeat(64) }
  ]) {
    const result = await call(claimHandler, '/api/trial/claim', payload, db);
    assert.equal(result.status, 400);
    assert.equal(result.body.ok, false);
  }

  const badJson = await claimHandler({
    request: new Request('https://vexnar.pages.dev/api/trial/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{broken'
    }),
    env: { ORDERS_DB: db, TRIAL_SIGNING_KEY: PRIVATE_PEM }
  });
  assert.equal(badJson.status, 400);

  const tooLarge = await claimHandler({
    request: new Request('https://vexnar.pages.dev/api/trial/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...BASE, padding: 'x'.repeat(5000) })
    }),
    env: { ORDERS_DB: db, TRIAL_SIGNING_KEY: PRIVATE_PEM }
  });
  assert.equal(tooLarge.status, 413);
});

test('missing D1, missing signing key and unsupported methods return clear errors', async () => {
  const { db } = createTestDb();
  const noDb = await call(claimHandler, '/api/trial/claim', BASE, db, { env: { TRIAL_SIGNING_KEY: PRIVATE_PEM } });
  assert.equal(noDb.status, 503);
  assert.equal(noDb.body.error, 'database_not_configured');

  const noKey = await call(claimHandler, '/api/trial/claim', BASE, db, { env: { ORDERS_DB: db } });
  assert.equal(noKey.status, 503);
  assert.equal(noKey.body.error, 'signing_key_not_configured');

  const get = await call(claimHandler, '/api/trial/claim', null, db, { method: 'GET' });
  assert.equal(get.status, 405);
  const put = await call(checkHandler, '/api/trial/check', null, db, { method: 'PUT' });
  assert.equal(put.status, 405);
});
