/**
 * Cloudflare Pages Function: POST /api/trial/check
 *
 * Silent revalidation used by the trial app when internet is available.
 * It never starts or extends a trial: the stored claim row is authoritative.
 */

import {
  claimState,
  jsonResponse,
  methodNotAllowed,
  readJsonBody,
  signTrialToken,
  trialEnv,
  TRIAL_PUBLIC_JWK,
  verifyTrialToken
} from './_shared.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return methodNotAllowed();

  const ready = trialEnv(env);
  if (!ready.ok) return jsonResponse({ ok: false, error: ready.error }, ready.status);

  const body = await readJsonBody(request);
  if (!body.ok) return jsonResponse({ ok: false, error: body.error }, body.status);

  const payload = await verifyTrialToken(body.raw.token, env.TRIAL_TOKEN_PUBLIC_JWK || TRIAL_PUBLIC_JWK);
  const deviceKey = String(body.raw.deviceKey || '').trim().toLowerCase();
  if (!payload || !deviceKey || payload.did !== deviceKey) {
    return jsonResponse({ ok: false, error: 'invalid_token' }, 400);
  }

  try {
    const db = env.ORDERS_DB;
    const row = await db
      .prepare('SELECT * FROM trial_claims WHERE device_key = ?')
      .bind(deviceKey)
      .first();
    if (!row) return jsonResponse({ ok: false, error: 'claim_not_found' }, 404);

    const nowMs = Date.now();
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
    console.error('Vexnar trial check error:', error && error.stack ? error.stack : error);
    return jsonResponse({ ok: false, error: 'server_error' }, 500);
  }
}
