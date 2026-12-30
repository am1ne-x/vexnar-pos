/**
 * Vexnar order sync worker.
 *
 * Runs on a one-minute Cron Trigger, reads pending orders from D1 and sends them
 * to Google Apps Script (action: ingestOrders) so they are appended to Google Sheets.
 * Failed batches stay pending in D1 and are retried on the next run.
 */

const BATCH_LIMIT = 50;
const SYNC_TIMEOUT_MS = 25000;

export function buildIngestPayload(orders, secret) {
  return {
    action: 'ingestOrders',
    key: secret,
    orders: orders.map(row => ({
      orderId: row.order_id,
      submissionId: row.submission_id,
      timestamp: row.created_at_local,
      fullName: row.full_name,
      phone: row.phone,
      wilayaCode: row.wilaya_code,
      wilaya: row.wilaya,
      commune: row.commune,
      notes: row.notes,
      utmSource: row.utm_source,
      utmMedium: row.utm_medium,
      utmCampaign: row.utm_campaign,
      page: row.page_url,
      visitorId: row.visitor_id || '',
      sessionId: row.session_id || ''
    }))
  };
}

async function updateRows(db, rows, sql, bindsForRow) {
  if (!rows.length) return;
  const statements = rows.map(row => db.prepare(sql).bind(...bindsForRow(row)));
  await db.batch(statements);
}

export async function syncPendingOrders(env, fetchImpl = fetch) {
  if (!env || !env.ORDERS_DB) {
    throw new Error('orders_database_not_configured');
  }
  const db = env.ORDERS_DB;
  const listing = await db
    .prepare('SELECT * FROM orders WHERE synced_at IS NULL ORDER BY id LIMIT ?')
    .bind(BATCH_LIMIT)
    .all();
  const pending = listing && Array.isArray(listing.results) ? listing.results : [];
  if (!pending.length) {
    return { pending: 0, synced: 0, failed: 0 };
  }

  const nowIso = new Date().toISOString();
  const endpoint = String(env.APPS_SCRIPT_URL || '').trim();
  const secret = String(env.SYNC_SECRET || '');
  if (!endpoint || !secret) {
    await updateRows(
      db,
      pending,
      'UPDATE orders SET sync_attempts = sync_attempts + 1, sync_error = ? WHERE order_id = ?',
      row => ['sync_not_configured', row.order_id]
    );
    return { pending: pending.length, synced: 0, failed: pending.length, error: 'sync_not_configured' };
  }

  let result = null;
  let failure = '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(buildIngestPayload(pending, secret)),
      redirect: 'follow',
      signal: controller.signal
    });
    const responseText = await response.text();
    let parsed = null;
    try {
      parsed = JSON.parse(responseText);
    } catch (_) {
      parsed = null;
    }
    if (response.ok && parsed && parsed.ok === true) {
      result = parsed;
    } else {
      failure = parsed && parsed.error ? String(parsed.error) : 'http_' + response.status;
    }
  } catch (error) {
    if (error && error.name === 'AbortError') {
      failure = 'timeout';
    } else {
      failure = error && error.message ? String(error.message) : 'network_error';
    }
  } finally {
    clearTimeout(timer);
  }

  if (!result) {
    const message = failure.slice(0, 200);
    await updateRows(
      db,
      pending,
      'UPDATE orders SET sync_attempts = sync_attempts + 1, sync_error = ? WHERE order_id = ?',
      row => [message, row.order_id]
    );
    return { pending: pending.length, synced: 0, failed: pending.length, error: message };
  }

  const accepted = new Set((Array.isArray(result.accepted) ? result.accepted : []).map(String));
  const duplicates = new Set((Array.isArray(result.duplicates) ? result.duplicates : []).map(String));
  const rejected = new Map();
  if (Array.isArray(result.rejected)) {
    for (const item of result.rejected) {
      const submissionId = item && item.submissionId ? String(item.submissionId) : '';
      if (submissionId) {
        rejected.set(submissionId, String(item.error || 'rejected').slice(0, 120));
      }
    }
  }

  const handled = [];
  const unconfirmed = [];
  for (const row of pending) {
    const orderId = String(row.order_id);
    if (accepted.has(orderId) || duplicates.has(orderId)) {
      handled.push({ orderId, error: '' });
    } else if (rejected.has(String(row.submission_id))) {
      handled.push({ orderId, error: 'rejected:' + rejected.get(String(row.submission_id)) });
    } else {
      unconfirmed.push(row);
    }
  }

  await updateRows(
    db,
    handled,
    'UPDATE orders SET synced_at = ?, sync_error = ?, sync_attempts = sync_attempts + 1 WHERE order_id = ?',
    item => [nowIso, item.error, item.orderId]
  );
  await updateRows(
    db,
    unconfirmed,
    'UPDATE orders SET sync_attempts = sync_attempts + 1, sync_error = ? WHERE order_id = ?',
    row => ['not_confirmed', row.order_id]
  );

  return { pending: pending.length, synced: handled.length, failed: unconfirmed.length };
}

export default {
  async scheduled(event, env, ctx) {
    const run = syncPendingOrders(env).catch(error => {
      console.error('Vexnar order sync error:', error && error.stack ? error.stack : error);
      return { pending: 0, synced: 0, failed: 0, error: error && error.message ? error.message : 'sync_failed' };
    });
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(run);
    }
    return run;
  },

  async fetch() {
    return new Response(JSON.stringify({ ok: true, service: 'vexnar-order-sync' }), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
};
