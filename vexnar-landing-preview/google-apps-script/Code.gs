/**
 * Vexnar — صفحة الهبوط: مزامنة الطلبات مع Google Sheets وقراءة الطلبات للوحة
 *
 * استقبال الطلبات الجديدة أصبح في Cloudflare Pages Function:
 *   POST https://vexnar.pages.dev/api/order
 * ويُخزَّن الطلب أولًا في Cloudflare D1، ثم يرسله عامل مجدول (vexnar-order-sync)
 * إلى هذا السكربت عبر الإجراء ingestOrders ليُضاف إلى ورقة «الطلبات».
 *
 * طريقة التركيب:
 * 1) أنشئ جدول Google Sheets جديدًا (يفضل باسم: طلبات Vexnar).
 * 2) من القائمة: Extensions ← Apps Script.
 * 3) احذف محتوى Code.gs الافتراضي والصق هذا الملف كاملًا ثم احفظ.
 * 4) من Project Settings ← Script Properties أضف خاصية باسم SYNC_SECRET
 *    وقيمتها نفس السرّ المضبوط في عامل المزامنة (wrangler secret put SYNC_SECRET).
 *    يمكنك إضافة ADMIN_READ_SECRET أيضًا لقراءة الطلبات من لوحة الإحصائيات المحلية.
 * 5) Deploy ← New deployment ← Web app (أو Manage deployments ← Edit ← New version).
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 6) تأكد أن رابط /exec المنشور هو نفسه الموجود في sync-worker/wrangler.toml.
 *
 * ملاحظة: لا يوجد في هذا الكود أي نقطة تسمح بقراءة الطلبات دون سرّ القراءة؛
 * القراءة المباشرة تبقى لك من الجدول فقط.
 */

const SHEET_NAME = 'الطلبات';
const TIME_ZONE = 'Africa/Algiers';
const SUBMISSION_COLUMN = 14;
const SHEET_RANGE_ROWS = 1000;
const ADMIN_READ_SECRET_KEY = 'ADMIN_READ_SECRET';
const SYNC_SECRET_KEY = 'SYNC_SECRET';
const CLOUD_ORDER_ENDPOINT = 'https://vexnar.pages.dev/api/order';
const INGEST_BATCH_LIMIT = 100;

const HEADERS = [
  'التاريخ والوقت',
  'رقم الطلب',
  'الحالة',
  'الاسم الكامل',
  'رقم الهاتف',
  'الولاية',
  'البلدية',
  'الملاحظة',
  'المصدر',
  'UTM Source',
  'UTM Medium',
  'UTM Campaign',
  'رابط الصفحة',
  'معرّف الإرسال'
];

const STATUS_VALUES = ['جديد', 'تم الاتصال', 'مؤكد', 'ملغي', 'لم يرد'];
const COLUMN_WIDTHS = [155, 150, 100, 170, 125, 140, 135, 250, 100, 120, 120, 130, 220, 250];

function doPost(e) {
  let raw = {};
  try {
    raw = parseRequest_(e);
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'invalid_request' });
  }

  if (raw && raw.action === 'adminOrders') {
    return handleAdminOrders_(raw);
  }
  if (raw && raw.action === 'ingestOrders') {
    return handleIngestOrders_(raw);
  }
  return forwardOrderToCloud_(raw);
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  const callback = String(params.callback || '');

  if (params.action === 'status') {
    const token = String(params.token || '').trim();
    let orderId = '';
    if (/^[A-Za-z0-9_-]{8,80}$/.test(token)) {
      try {
        orderId = lookupCloudOrder_(token);
      } catch (ignored) {
        orderId = '';
      }
      if (!orderId) {
        try {
          const cache = CacheService.getScriptCache();
          orderId = String(cache.get('submitted:' + token) || '');
          if (!orderId) {
            const sheet = getOrdersSheet_();
            orderId = findExistingOrder_(sheet, token);
            if (orderId) cache.put('submitted:' + token, orderId, 21600);
          }
        } catch (err) {
          orderId = '';
        }
      }
    }
    return respond_({ ok: true, found: Boolean(orderId), orderId: orderId || '' }, callback);
  }

  return respond_({ ok: true, service: 'vexnar-orders' }, callback);
}

/**
 * الصفحات القديمة المخزّنة عند بعض الزوار قد ترسل الطلب إلى Apps Script مباشرة.
 * نُمرّر الطلب إلى Cloudflare حتى يمرّ كل شيء عبر D1 بنفس أرقام الطلبات.
 */
function forwardOrderToCloud_(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return jsonResponse_({ ok: false, error: 'invalid_request' });
  }
  let response;
  try {
    response = UrlFetchApp.fetch(CLOUD_ORDER_ENDPOINT, {
      method: 'post',
      contentType: 'application/json; charset=utf-8',
      payload: JSON.stringify(raw),
      muteHttpExceptions: true,
      followRedirects: true
    });
  } catch (err) {
    console.error('Vexnar cloud order forward error: ' + (err && err.stack ? err.stack : err));
    return jsonResponse_({ ok: false, error: 'server_error' });
  }
  let payload = null;
  try {
    payload = JSON.parse(response.getContentText());
  } catch (ignored) {
    payload = null;
  }
  if (payload && typeof payload === 'object' && typeof payload.ok === 'boolean') {
    return jsonResponse_(payload);
  }
  console.error('Vexnar cloud order unexpected response: HTTP ' + response.getResponseCode());
  return jsonResponse_({ ok: false, error: 'server_error' });
}

function lookupCloudOrder_(token) {
  const response = UrlFetchApp.fetch(
    CLOUD_ORDER_ENDPOINT + '?token=' + encodeURIComponent(token),
    { method: 'get', muteHttpExceptions: true, followRedirects: true }
  );
  const code = response.getResponseCode();
  if (code >= 400 && code !== 404) return '';
  let payload = null;
  try {
    payload = JSON.parse(response.getContentText());
  } catch (ignored) {
    return '';
  }
  if (payload && payload.ok === true && payload.found === true && payload.orderId) {
    return String(payload.orderId);
  }
  return '';
}

function handleIngestOrders_(raw) {
  const configured = PropertiesService.getScriptProperties().getProperty(SYNC_SECRET_KEY) || '';
  if (!configured) {
    return jsonResponse_({ ok: false, error: 'sync_not_configured' });
  }
  const given = String(raw && raw.key != null ? raw.key : '');
  if (!constantTimeEquals_(configured, given)) {
    return jsonResponse_({ ok: false, error: 'unauthorized' });
  }

  const incoming = Array.isArray(raw.orders) ? raw.orders.slice(0, INGEST_BATCH_LIMIT) : [];
  if (incoming.length === 0) {
    return jsonResponse_({ ok: true, accepted: [], duplicates: [], rejected: [] });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'busy' });
  }

  try {
    const sheet = getOrdersSheet_();
    const lastRow = sheet.getLastRow();
    const existingSubmissionIds = {};
    const existingOrderIds = {};
    if (lastRow >= 2) {
      const values = sheet.getRange(2, 1, lastRow - 1, SUBMISSION_COLUMN).getValues();
      for (let i = 0; i < values.length; i++) {
        const orderId = String(values[i][1] || '');
        const submissionId = String(values[i][13] || '');
        if (orderId) existingOrderIds[orderId] = true;
        if (submissionId) existingSubmissionIds[submissionId] = true;
      }
    }

    const accepted = [];
    const duplicates = [];
    const rejected = [];
    const rows = [];

    for (let i = 0; i < incoming.length; i++) {
      const item = incoming[i];
      const parsed = validateIngestedOrder_(item);
      if (!parsed.ok) {
        rejected.push({
          submissionId: cleanText_(item && item.submissionId, 80),
          error: parsed.error
        });
        continue;
      }
      const data = parsed.data;
      if (existingSubmissionIds[data.submissionId] || existingOrderIds[data.orderId]) {
        duplicates.push(data.orderId);
        continue;
      }
      existingSubmissionIds[data.submissionId] = true;
      existingOrderIds[data.orderId] = true;
      rows.push([
        data.timestamp,
        data.orderId,
        'جديد',
        data.fullName,
        data.phone,
        data.wilayaCode + ' — ' + data.wilaya,
        data.commune,
        data.notes,
        data.utmSource ? data.utmSource : 'مباشر',
        data.utmSource,
        data.utmMedium,
        data.utmCampaign,
        data.page,
        data.submissionId
      ]);
      accepted.push(data.orderId);
    }

    if (rows.length > 0) {
      const startRow = lastRow + 1;
      sheet.getRange(startRow, 1, rows.length, 1).setNumberFormat('@');
      sheet.getRange(startRow, 2, rows.length, 1).setNumberFormat('@');
      sheet.getRange(startRow, 5, rows.length, 1).setNumberFormat('@');
      sheet.getRange(startRow, 1, rows.length, HEADERS.length).setValues(rows);
    }

    return jsonResponse_({ ok: true, accepted: accepted, duplicates: duplicates, rejected: rejected });
  } catch (err) {
    console.error('Vexnar ingest orders error: ' + (err && err.stack ? err.stack : err));
    return jsonResponse_({ ok: false, error: 'server_error' });
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function validateIngestedOrder_(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'invalid_order' };

  const orderId = cleanText_(raw.orderId, 30);
  if (!/^VX-\d{6}-\d{4,}$/.test(orderId)) {
    return { ok: false, error: 'invalid_order_id' };
  }

  const submissionId = cleanText_(raw.submissionId, 80);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(submissionId)) {
    return { ok: false, error: 'invalid_submission' };
  }

  let timestamp = cleanText_(raw.timestamp, 19);
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp)) {
    timestamp = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
  }

  const fullName = cleanText_(raw.fullName, 80);
  if (fullName.length < 3) return { ok: false, error: 'invalid_name' };

  const phone = String(raw.phone == null ? '' : raw.phone).replace(/\D/g, '');
  if (!/^0[567]\d{8}$/.test(phone)) return { ok: false, error: 'invalid_phone' };

  const wilayaCode = String(raw.wilayaCode == null ? '' : raw.wilayaCode).trim().padStart(2, '0');
  if (!/^(0[1-9]|[1-5][0-9]|58)$/.test(wilayaCode)) return { ok: false, error: 'invalid_wilaya' };

  const wilaya = cleanText_(raw.wilaya, 80);
  const commune = cleanText_(raw.commune, 80);
  if (!wilaya || !commune) return { ok: false, error: 'invalid_location' };

  const notes = cleanText_(raw.notes, 500);
  const utmSourceRaw = cleanText_(raw.utmSource, 120);

  return {
    ok: true,
    data: {
      orderId: orderId,
      submissionId: submissionId,
      timestamp: timestamp,
      fullName: safeCell_(fullName, 80),
      phone: phone,
      wilayaCode: wilayaCode,
      wilaya: safeCell_(wilaya, 80),
      commune: safeCell_(commune, 80),
      notes: safeCell_(notes, 500),
      utmSource: safeCell_(utmSourceRaw, 120),
      utmMedium: safeCell_(raw.utmMedium, 120),
      utmCampaign: safeCell_(raw.utmCampaign, 120),
      page: safeCell_(raw.page, 500)
    }
  };
}

function parseRequest_(e) {
  if (!e) return {};
  let data = {};
  if (e.postData && e.postData.contents) {
    try {
      data = JSON.parse(e.postData.contents);
    } catch (err) {
      data = {};
    }
  }
  if ((!data || typeof data !== 'object' || Object.keys(data).length === 0) && e.parameter) {
    data = e.parameter;
  }
  return data && typeof data === 'object' ? data : {};
}

function cleanText_(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, maxLength);
}

function safeCell_(value, maxLength) {
  const text = cleanText_(value, maxLength);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function getOrdersSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('script_not_bound_to_spreadsheet');

  let sheet = ss.getSheetByName(SHEET_NAME);
  let created = false;
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    created = true;
  }
  if (sheet.getLastRow() === 0) {
    if (sheet.getMaxColumns() < HEADERS.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), HEADERS.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    created = true;
  } else {
    migrateLegacyDairaColumn_(sheet);
    ensureExtendedColumns_(sheet);
  }
  if (created) formatOrdersSheet_(sheet);
  return sheet;
}

function migrateLegacyDairaColumn_(sheet) {
  // Older layouts had a "الدائرة" column at position 7. Remove it once so existing rows
  // line up with the current HEADERS order and the form no longer collects a district.
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 1) return;
  const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0]
    .map(value => String(value == null ? '' : value).trim());
  const dairaIndex = headers.indexOf('الدائرة');
  if (dairaIndex === -1) return;
  sheet.deleteColumn(dairaIndex + 1);
  formatOrdersSheet_(sheet);
}

function ensureExtendedColumns_(sheet) {
  try {
    if (sheet.getMaxColumns() < HEADERS.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), HEADERS.length - sheet.getMaxColumns());
    }
    const lastColumn = sheet.getLastColumn();
    if (lastColumn < HEADERS.length) {
      const missing = [];
      for (let i = lastColumn; i < HEADERS.length; i++) missing.push(HEADERS[i]);
      const range = sheet.getRange(1, lastColumn + 1, 1, missing.length);
      range.setValues([missing]);
      range
        .setBackground('#12304d')
        .setFontColor('#ffffff')
        .setFontWeight('bold')
        .setHorizontalAlignment('center')
        .setVerticalAlignment('middle');
      for (let i = lastColumn; i < HEADERS.length; i++) {
        sheet.setColumnWidth(i + 1, COLUMN_WIDTHS[i] || 180);
      }
      sheet.getRange(1, lastColumn + 1, SHEET_RANGE_ROWS, HEADERS.length - lastColumn).setNumberFormat('@');
    }
  } catch (ignored) {}
}

function handleAdminOrders_(raw) {
  const configured = PropertiesService.getScriptProperties().getProperty(ADMIN_READ_SECRET_KEY) || '';
  if (!configured) {
    return jsonResponse_({ ok: false, error: 'admin_not_configured' });
  }
  const given = String(raw && raw.key != null ? raw.key : '');
  if (!constantTimeEquals_(configured, given)) {
    return jsonResponse_({ ok: false, error: 'unauthorized' });
  }

  try {
    const sheet = getOrdersSheet_();
    const lastRow = sheet.getLastRow();
    const orders = [];
    if (lastRow >= 2) {
      const values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
      for (let i = 0; i < values.length; i++) {
        const row = values[i];
        if (!row[1] && !row[4]) continue;
        orders.push({
          timestamp: String(row[0] || ''),
          orderId: String(row[1] || ''),
          status: String(row[2] || ''),
          fullName: String(row[3] || ''),
          phone: String(row[4] || ''),
          wilaya: String(row[5] || ''),
          commune: String(row[6] || ''),
          notes: String(row[7] || ''),
          source: String(row[8] || ''),
          utmSource: String(row[9] || ''),
          utmMedium: String(row[10] || ''),
          utmCampaign: String(row[11] || ''),
          pageUrl: String(row[12] || ''),
          submissionId: String(row[13] || ''),
          visitorId: String(row[14] || ''),
          sessionId: String(row[15] || '')
        });
      }
    }
    return jsonResponse_({ ok: true, orders: orders, fetchedAt: new Date().toISOString() });
  } catch (err) {
    console.error('Vexnar admin orders error: ' + (err && err.stack ? err.stack : err));
    return jsonResponse_({ ok: false, error: 'server_error' });
  }
}

function constantTimeEquals_(a, b) {
  const x = String(a);
  const y = String(b);
  let diff = x.length ^ y.length;
  const length = Math.max(x.length, y.length, 1);
  for (let i = 0; i < length; i++) {
    const cx = i < x.length ? x.charCodeAt(i) : 0;
    const cy = i < y.length ? y.charCodeAt(i) : 0;
    diff |= cx ^ cy;
  }
  return diff === 0;
}

function formatOrdersSheet_(sheet) {
  try { sheet.setRightToLeft(true); } catch (ignored) {}
  sheet.setFrozenRows(1);
  const header = sheet.getRange(1, 1, 1, HEADERS.length);
  header
    .setBackground('#12304d')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 38);

  for (let i = 0; i < COLUMN_WIDTHS.length; i++) {
    sheet.setColumnWidth(i + 1, COLUMN_WIDTHS[i]);
  }
  sheet.getRange(1, 5, SHEET_RANGE_ROWS, 1).setNumberFormat('@');
  sheet.getRange(1, 1, SHEET_RANGE_ROWS, 1).setNumberFormat('@');
  sheet.getRange(1, 2, SHEET_RANGE_ROWS, 1).setNumberFormat('@');

  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(STATUS_VALUES, true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange(2, 3, SHEET_RANGE_ROWS - 1, 1).setDataValidation(statusRule);
}

function findExistingOrder_(sheet, submissionId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return '';
  const ids = sheet.getRange(2, SUBMISSION_COLUMN, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '') === submissionId) {
      const row = i + 2;
      return String(sheet.getRange(row, 2).getValue() || '') || 'VX-DUPLICATE';
    }
  }
  return '';
}

function respond_(payload, callback) {
  const json = JSON.stringify(payload);
  if (/^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    return ContentService
      .createTextOutput(callback + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
