/**
 * Cloudflare Pages Function: /api/order
 *
 * POST /api/order  -> validate and store a new order in Cloudflare D1, returning the order ID.
 * GET  /api/order?token=<submissionId> -> check whether an order was saved (idempotency helper).
 *
 * Orders are accepted concurrently in D1. A scheduled Worker (sync-worker) copies pending
 * orders to Google Sheets through Google Apps Script a minute or so later.
 */

const MAX_BODY_BYTES = 24000;
const TIME_ZONE = 'Africa/Algiers';
const SUBMISSION_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const PHONE_RE = /^0[567]\d{8}$/;
const WILAYA_RE = /^(0[1-9]|[1-5][0-9]|58)$/;
const VISITOR_ID_RE = /^v_[A-Za-z0-9]{16,48}$/;
const SESSION_ID_RE = /^s_[A-Za-z0-9_-]{8,48}$/;
const FBP_RE = /^fb\.\d\.\d+\.\d+$/;
const FBC_RE = /^fb\.\d\.\d+\.[A-Za-z0-9._~-]{8,400}$/;
export const ORDER_ID_RE = /^VX-\d{6}-\d{4,}$/;
export const META_PIXEL_ID = '1568977221735281';
export const META_GRAPH_VERSION = 'v23.0';
const META_LEAD_VALUE = 19900;
const META_LEAD_CURRENCY = 'DZD';

function successResponse(orderId, extra = {}) {
  return jsonResponse({
    ok: true,
    orderId,
    ...extra
  });
}

export function cleanText(value, maxLength = 200) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function validateOrderPayload(raw) {
  const submissionId = cleanText(raw && raw.submissionId, 80);
  if (!SUBMISSION_ID_RE.test(submissionId)) {
    return { ok: false, error: 'invalid_submission' };
  }

  if (cleanText(raw && raw.website, 200)) {
    return { ok: false, error: 'spam_detected' };
  }

  const fullName = cleanText(raw.fullName, 80);
  if (fullName.length < 3) {
    return { ok: false, error: 'invalid_name' };
  }

  const phone = String(raw.phone == null ? '' : raw.phone).replace(/\D/g, '');
  if (!PHONE_RE.test(phone)) {
    return { ok: false, error: 'invalid_phone' };
  }

  const wilayaCode = String(raw.wilayaCode == null ? '' : raw.wilayaCode).trim().padStart(2, '0');
  if (!WILAYA_RE.test(wilayaCode)) {
    return { ok: false, error: 'invalid_wilaya' };
  }

  const wilaya = cleanText(raw.wilaya, 80);
  const commune = cleanText(raw.commune, 80);
  if (!wilaya || !commune) {
    return { ok: false, error: 'invalid_location' };
  }

  const notes = cleanText(raw.notes, 500);
  const consent = raw.consent === true || raw.consent === 'true';
  if (!consent) {
    return { ok: false, error: 'consent_required' };
  }

  const rawVisitorId = cleanText(raw.visitorId, 60);
  const rawSessionId = cleanText(raw.sessionId, 60);
  const visitorId = VISITOR_ID_RE.test(rawVisitorId) ? rawVisitorId : '';
  const sessionId = SESSION_ID_RE.test(rawSessionId) ? rawSessionId : '';
  const rawFbp = String(raw.fbp == null ? '' : raw.fbp).trim();
  const rawFbc = String(raw.fbc == null ? '' : raw.fbc).trim();
  const fbp = FBP_RE.test(rawFbp) ? rawFbp : '';
  const fbc = FBC_RE.test(rawFbc) ? rawFbc : '';

  return {
    ok: true,
    data: {
      submissionId,
      fullName,
      phone,
      wilayaCode,
      wilaya,
      commune,
      notes,
      utmSource: cleanText(raw.utmSource, 120),
      utmMedium: cleanText(raw.utmMedium, 120),
      utmCampaign: cleanText(raw.utmCampaign, 120),
      page: cleanText(raw.page, 500),
      visitorId,
      sessionId,
      fbp,
      fbc
    }
  };
}

export function formatAlgiersDate(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const values = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  const year = values.year || '1970';
  const month = values.month || '01';
  const day = values.day || '01';
  const hour = values.hour || '00';
  const minute = values.minute || '00';
  const second = values.second || '00';
  return {
    yyMMdd: year.slice(-2) + month + day,
    localTimestamp: `${year}-${month}-${day} ${hour}:${minute}:${second}`
  };
}

export function orderIdFromSequence(yyMMdd, sequence) {
  return 'VX-' + yyMMdd + '-' + String(sequence).padStart(4, '0');
}

export function buildMetaLeadEvent({ orderId, eventTimeMs, pageUrl, clientIp, userAgent, fbp, fbc }) {
  const userData = {};
  if (clientIp) userData.client_ip_address = clientIp;
  if (userAgent) userData.client_user_agent = userAgent;
  if (fbp) userData.fbp = fbp;
  if (fbc) userData.fbc = fbc;
  const sourceUrl = typeof pageUrl === 'string' && /^https:\/\//i.test(pageUrl)
    ? pageUrl.slice(0, 500)
    : 'https://vexnar.pages.dev/';
  return {
    event_name: 'Lead',
    event_time: Math.floor(eventTimeMs / 1000),
    event_id: orderId,
    action_source: 'website',
    event_source_url: sourceUrl,
    user_data: userData,
    custom_data: {
      value: META_LEAD_VALUE,
      currency: META_LEAD_CURRENCY,
      content_name: 'Vexnar Order',
      content_category: 'Landing Page'
    }
  };
}

async function postMetaLeadEvent(event, env) {
  const token = env && typeof env.META_CAPI_TOKEN === 'string' ? env.META_CAPI_TOKEN.trim() : '';
  if (!token) return;
  const body = { data: [event], access_token: token };
  const testCode = env && typeof env.META_CAPI_TEST_EVENT_CODE === 'string' ? env.META_CAPI_TEST_EVENT_CODE.trim() : '';
  if (testCode) body.test_event_code = testCode;
  const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${META_PIXEL_ID}/events`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.text()).slice(0, 300); } catch (_) {}
      console.error('Vexnar Meta CAPI error:', response.status, detail);
    } else {
      console.log('Vexnar Meta CAPI Lead sent:', event.event_id, response.status);
    }
  } catch (error) {
    console.error('Vexnar Meta CAPI request failed:', error && error.message ? error.message : error);
  }
}

function queueMetaLeadEvent(event, env, waitUntil) {
  if (!env || typeof env.META_CAPI_TOKEN !== 'string' || !env.META_CAPI_TOKEN.trim()) return;
  const work = postMetaLeadEvent(event, env);
  if (typeof waitUntil === 'function') waitUntil(work);
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function isAllowedOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);
    return originUrl.host === requestUrl.host;
  } catch (_) {
    return false;
  }
}

function isUniqueConstraintError(error, columnName) {
  const message = String(error && error.message ? error.message : error);
  return /unique/i.test(message) && message.includes(columnName);
}

async function handleStatus(request, env) {
  const url = new URL(request.url);
  const token = cleanText(url.searchParams.get('token'), 80);
  if (!SUBMISSION_ID_RE.test(token)) {
    return jsonResponse({ ok: true, found: false, orderId: '' });
  }
  if (!env || !env.ORDERS_DB) {
    return jsonResponse({ ok: false, error: 'database_not_configured' }, 503);
  }
  try {
    const row = await env.ORDERS_DB
      .prepare('SELECT order_id FROM orders WHERE submission_id = ?')
      .bind(token)
      .first();
    if (!row) return jsonResponse({ ok: true, found: false, orderId: '' });
    return jsonResponse({
      ok: true,
      found: true,
      orderId: String(row.order_id)
    });
  } catch (error) {
    console.error('Vexnar order status error:', error && error.stack ? error.stack : error);
    return jsonResponse({ ok: false, error: 'server_error' }, 500);
  }
}

async function handleCreateOrder(request, env, waitUntil) {
  if (!isAllowedOrigin(request)) {
    return jsonResponse({ ok: false, error: 'forbidden_origin' }, 403);
  }

  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
  }

  let text;
  try {
    text = await request.text();
  } catch (_) {
    return jsonResponse({ ok: false, error: 'invalid_request' }, 400);
  }
  if (text.length > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large' }, 413);
  }

  let raw;
  try {
    raw = JSON.parse(text);
  } catch (_) {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return jsonResponse({ ok: false, error: 'invalid_payload' }, 400);
  }

  const parsed = validateOrderPayload(raw);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, 400);
  }

  if (!env || !env.ORDERS_DB) {
    return jsonResponse({ ok: false, error: 'database_not_configured' }, 503);
  }
  const db = env.ORDERS_DB;
  const data = parsed.data;

  try {
    const existing = await db
      .prepare('SELECT order_id FROM orders WHERE submission_id = ?')
      .bind(data.submissionId)
      .first();
    if (existing) {
      return successResponse(String(existing.order_id), { duplicate: true });
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const { yyMMdd, localTimestamp } = formatAlgiersDate(new Date(nowMs));

    for (let attempt = 0; attempt < 3; attempt++) {
      const counter = await db
        .prepare(
          `INSERT INTO order_counters (day_key, last_seq) VALUES (?, 1)
           ON CONFLICT(day_key) DO UPDATE SET last_seq = last_seq + 1
           RETURNING last_seq`
        )
        .bind(yyMMdd)
        .first();
      const sequence = Number(counter && counter.last_seq);
      if (!Number.isFinite(sequence) || sequence < 1) {
        throw new Error('order_counter_failed');
      }
      const orderId = orderIdFromSequence(yyMMdd, sequence);

      let result;
      try {
        result = await db
          .prepare(
            `INSERT INTO orders (
               submission_id, order_id, created_at, created_at_local, status,
               full_name, phone, wilaya_code, wilaya, commune, notes,
               utm_source, utm_medium, utm_campaign, page_url, visitor_id, session_id
             )
             VALUES (?, ?, ?, ?, 'جديد', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            data.submissionId,
            orderId,
            nowIso,
            localTimestamp,
            data.fullName,
            data.phone,
            data.wilayaCode,
            data.wilaya,
            data.commune,
            data.notes,
            data.utmSource,
            data.utmMedium,
            data.utmCampaign,
            data.page,
            data.visitorId,
            data.sessionId
          )
          .run();
      } catch (error) {
        if (isUniqueConstraintError(error, 'submission_id')) {
          const duplicate = await db
            .prepare('SELECT order_id FROM orders WHERE submission_id = ?')
            .bind(data.submissionId)
            .first();
          if (duplicate) {
            return successResponse(String(duplicate.order_id), { duplicate: true });
          }
        }
        if (isUniqueConstraintError(error, 'order_id') && attempt < 2) {
          continue;
        }
        throw error;
      }

      const changes = Number(result && result.meta && result.meta.changes);
      if (!changes) {
        const duplicate = await db
          .prepare('SELECT order_id FROM orders WHERE submission_id = ?')
          .bind(data.submissionId)
          .first();
        if (duplicate) {
          return successResponse(String(duplicate.order_id), { duplicate: true });
        }
        throw new Error('order_insert_failed');
      }
      const metaEvent = buildMetaLeadEvent({
        orderId,
        eventTimeMs: nowMs,
        pageUrl: data.page,
        clientIp: request.headers.get('CF-Connecting-IP') || '',
        userAgent: request.headers.get('User-Agent') || '',
        fbp: data.fbp,
        fbc: data.fbc
      });
      queueMetaLeadEvent(metaEvent, env, waitUntil);
      return successResponse(orderId);
    }
    throw new Error('order_id_generation_failed');
  } catch (error) {
    console.error('Vexnar order error:', error && error.stack ? error.stack : error);
    return jsonResponse({ ok: false, error: 'server_error' }, 500);
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'GET') {
    return handleStatus(request, env);
  }
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405);
  }
  return handleCreateOrder(request, env, typeof context.waitUntil === 'function' ? context.waitUntil.bind(context) : null);
}
