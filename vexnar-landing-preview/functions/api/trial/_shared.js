/**
 * Shared logic for the Vexnar trial endpoints (/api/trial/claim and /api/trial/check).
 *
 * A trial is bound to one computer through a one-way hardware hash. The server is the
 * source of truth for the 24-hour window and signs the returned token with an RSA
 * private key (Cloudflare secret TRIAL_SIGNING_KEY). Clients only embed the public key.
 */

export const TRIAL_DURATION_MS = 24 * 60 * 60 * 1000;
export const TRIAL_TOKEN_HEADER = { alg: 'RS256', typ: 'VXTR' };
export const TRIAL_TOKEN_TYPE = 'vexnar-trial';
export const TRIAL_TOKEN_VERSION = 1;
/** المفتاح العام فقط؛ يطابق المفتاح المضمّن في المشغّل والتطبيق. */
export const TRIAL_PUBLIC_JWK = {
  kty: 'RSA',
  n: 'zF4etF60KkN2wSs-Zc2AJn4xvgAQIRqwxI_uuqfjpnG0XY38jKwcaT_e1vNzGTTk8NxuJSR_Cj3avVPgtWusHWJXrvek9rt3eiFM8Mdx5TinCpiiipxmd1KdydSQge_K8ixujtQ7YbUywjMYcLJDXc_INAj9pqYk1sa7zFn6zUmXCFOAS9OFCez_FOAMdcCp2KJH7TxZb2QX6Fn-C9tNCJqEZzA-flc-VQRyENPew2IdqJSIuMecIvFGB-VdNNyTbEYm0VZ9t247T9c7UwRtWOeEDvb9Rdgonu0Qe4u6q6dCdipHSzi1ouf9aRYTzVRWlid-Nn6eebaUjEHL4TkL4Q',
  e: 'AQAB',
  ext: true
};

const HASH_RE = /^[a-f0-9]{64}$/;
const MAX_BODY_BYTES = 4096;

export function cleanString(value, maxLength = 200) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function base64UrlEncode(bytes) {
  let binary = '';
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(text) {
  const normalized = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeJson(value) {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeJson(part) {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
  } catch (_) {
    return null;
  }
}

const keyCache = new Map();

async function importSigningKey(pem) {
  const text = String(pem || '').trim();
  if (!text) throw new Error('trial_signing_key_missing');
  if (keyCache.has(text)) return keyCache.get(text);
  const body = text
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const der = base64UrlDecode(body);
  const key = await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  keyCache.set(text, key);
  return key;
}

export async function signTrialToken(row, privateKeyPem) {
  const startedSec = Math.floor(Number(row.started_at) / 1000);
  const expiresSec = Math.floor(Number(row.expires_at) / 1000);
  const header = encodeJson(TRIAL_TOKEN_HEADER);
  const payload = encodeJson({
    v: TRIAL_TOKEN_VERSION,
    typ: TRIAL_TOKEN_TYPE,
    did: row.device_key,
    hw: row.hw_hash || '',
    guid: row.guid_hash || '',
    iat: startedSec,
    exp: expiresSec
  });
  const signingInput = `${header}.${payload}`;
  const key = await importSigningKey(privateKeyPem);
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/** Extract the payload of a well-formed token. */
export function readTrialTokenPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
  if (!header || header.alg !== 'RS256' || header.typ !== 'VXTR') return null;
  if (!payload || payload.v !== TRIAL_TOKEN_VERSION || payload.typ !== TRIAL_TOKEN_TYPE) return null;
  if (!HASH_RE.test(String(payload.did || ''))) return null;
  if (!Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) return null;
  if (payload.exp - payload.iat !== Math.floor(TRIAL_DURATION_MS / 1000)) return null;
  return payload;
}

/** يتحقق من بنية التصريح وتوقيعه بالمفتاح العام قبل قبول أي طلب فحص. */
export async function verifyTrialToken(token, publicJwk = TRIAL_PUBLIC_JWK) {
  const payload = readTrialTokenPayload(token);
  if (!payload) return null;
  const parts = String(token).split('.');
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      publicJwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      base64UrlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    return valid ? payload : null;
  } catch (_) {
    return null;
  }
}

export function validateClaimPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'invalid_payload' };
  }
  const hwHash = cleanString(raw.hwHash, 64).toLowerCase();
  const guidHash = cleanString(raw.guidHash, 64).toLowerCase();
  const deviceKey = cleanString(raw.deviceKey, 64).toLowerCase();
  if (hwHash && !HASH_RE.test(hwHash)) return { ok: false, error: 'invalid_hw_hash' };
  if (guidHash && !HASH_RE.test(guidHash)) return { ok: false, error: 'invalid_guid_hash' };
  if (!HASH_RE.test(deviceKey)) return { ok: false, error: 'invalid_device_key' };
  const expectedKey = hwHash || guidHash;
  if (!expectedKey || deviceKey !== expectedKey) {
    return { ok: false, error: 'invalid_device_key' };
  }
  return { ok: true, data: { deviceKey, hwHash, guidHash } };
}

export async function readJsonBody(request) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' };
  let text;
  try {
    text = await request.text();
  } catch (_) {
    return { ok: false, status: 400, error: 'invalid_request' };
  }
  if (text.length > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (_) {
    return { ok: false, status: 400, error: 'invalid_json' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, status: 400, error: 'invalid_payload' };
  }
  return { ok: true, raw };
}

export function claimState(row, serverNowMs) {
  const expiresAt = Number(row.expires_at);
  const revoked = row.revoked_at != null && Number(row.revoked_at) > 0;
  const active = !revoked && serverNowMs < expiresAt;
  return {
    active,
    reason: active ? null : revoked ? 'revoked' : 'expired',
    startedAt: Number(row.started_at),
    expiresAt,
    serverNow: serverNowMs
  };
}

export function trialEnv(env) {
  if (!env || !env.ORDERS_DB) return { ok: false, status: 503, error: 'database_not_configured' };
  if (!env.TRIAL_SIGNING_KEY) return { ok: false, status: 503, error: 'signing_key_not_configured' };
  return { ok: true };
}

export function methodNotAllowed() {
  return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405);
}
