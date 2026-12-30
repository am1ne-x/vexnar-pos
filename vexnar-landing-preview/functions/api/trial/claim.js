/**
 * Cloudflare Pages Function: POST /api/trial/claim
 *
 * Called by the Vexnar trial launcher on first run (and at later launches).
 * The first call for a device starts the 24-hour trial; later calls always return
 * the original claim, even when it has expired or after the app was reinstalled.
 */

import {
  claimState,
  jsonResponse,
  methodNotAllowed,
  readJsonBody,
  signTrialToken,
  trialEnv,
  TRIAL_DURATION_MS,
  validateClaimPayload
} from './_shared.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return methodNotAllowed();

  const ready = trialEnv(env);
  if (!ready.ok) return jsonResponse({ ok: false, error: ready.error }, ready.status);

  const body = await readJsonBody(request);
  if (!body.ok) return jsonResponse({ ok: false, error: body.error }, body.status);

  const parsed = validateClaimPayload(body.raw);
  if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400);
  const { deviceKey, hwHash, guidHash } = parsed.data;

  try {
    const db = env.ORDERS_DB;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // INSERT OR IGNORE makes concurrent first claims atomic on the primary key:
    // the first request creates the row, all others read it back unchanged.
    await db
      .prepare(
        `INSERT OR IGNORE INTO trial_claims
           (device_key, hw_hash, guid_hash, started_at, expires_at, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(deviceKey, hwHash, guidHash, nowMs, nowMs + TRIAL_DURATION_MS, nowMs, nowIso)
      .run();

    const row = await db
      .prepare('SELECT * FROM trial_claims WHERE device_key = ?')
      .bind(deviceKey)
      .first();
    if (!row) throw new Error('trial_claim_not_found');

    await db
      .prepare('UPDATE trial_claims SET last_seen_at = ? WHERE device_key = ?')
      .bind(nowMs, deviceKey)
      .run();

    const state = claimState(row, nowMs);
    const token = await signTrialToken(row, env.TRIAL_SIGNING_KEY);
    return jsonResponse({
      ok: true,
      active: state.active,
      reason: state.reason,
      token,
      startedAt: state.startedAt,
      expiresAt: state.expiresAt,
      serverNow: state.serverNow
    });
  } catch (error) {
    console.error('Vexnar trial claim error:', error && error.stack ? error.stack : error);
    return jsonResponse({ ok: false, error: 'server_error' }, 500);
  }
}
