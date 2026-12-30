#!/usr/bin/env node
/**
 * Concurrent order load test for the Vexnar landing page.
 * Usage:
 *   node tools/load-test.mjs --url https://vexnar.pages.dev/api/order --count 30
 *
 * Creates test orders marked with notes "اختبار تحميل — يمكن الحذف".
 * After the test, delete them from D1:
 *   npx.cmd wrangler d1 execute vexnar-orders --remote --command "DELETE FROM orders WHERE notes LIKE 'اختبار تحميل%';"
 * and delete their rows from Google Sheets (filter by notes).
 */

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const baseUrl = argValue('--url', 'https://vexnar.pages.dev/api/order');
const count = Number(argValue('--count', '30'));
if (!Number.isFinite(count) || count < 1 || count > 200) {
  console.error('--count must be between 1 and 200');
  process.exit(2);
}

const runId = Date.now().toString(36);
const wilayas = [
  ['16', 'الجزائر', 'باب الزوار'],
  ['31', 'وهران', 'وهران'],
  ['25', 'قسنطينة', 'قسنطينة'],
  ['19', 'سطيف', 'سطيف'],
  ['06', 'بجاية', 'بجاية']
];

const payloads = Array.from({ length: count }, (_, i) => {
  const phoneTail = String(10000000 + Math.floor(Math.random() * 89999999)).slice(0, 8);
  const prefix = ['05', '06', '07'][i % 3];
  const location = wilayas[i % wilayas.length];
  return {
    submissionId: 'load-' + runId + '-' + String(i + 1).padStart(4, '0'),
    fullName: 'اختبار تحميل ' + (i + 1),
    phone: prefix + phoneTail,
    wilayaCode: location[0],
    wilaya: location[1],
    commune: location[2],
    notes: 'اختبار تحميل — يمكن الحذف',
    consent: true,
    website: '',
    utmSource: 'load-test',
    utmMedium: 'test',
    utmCampaign: runId,
    page: 'https://vexnar.pages.dev/'
  };
});

async function sendOne(payload) {
  const started = Date.now();
  try {
    const response = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    let body = null;
    try {
      body = await response.json();
    } catch (_) {
      body = null;
    }
    return { ms: Date.now() - started, status: response.status, body };
  } catch (error) {
    return { ms: Date.now() - started, status: 0, error: error && error.message ? error.message : 'network_error' };
  }
}

const startedAll = Date.now();
const results = await Promise.all(payloads.map(sendOne));
const totalMs = Date.now() - startedAll;
const durations = results.map(result => result.ms).sort((a, b) => a - b);
const ok = results.filter(result => result.status === 200 && result.body && result.body.ok === true && result.body.orderId);
const orderIds = new Set(ok.map(result => result.body.orderId));
const failures = results.filter(result => !(result.status === 200 && result.body && result.body.ok === true && result.body.orderId));

console.log(JSON.stringify({
  url: baseUrl,
  runId,
  sent: count,
  accepted: ok.length,
  uniqueOrderIds: orderIds.size,
  failed: failures.length,
  totalMs,
  averageMs: Math.round(durations.reduce((sum, value) => sum + value, 0) / (durations.length || 1)),
  maxMs: durations[durations.length - 1] || 0,
  failures: failures.map(item => ({ status: item.status, ms: item.ms, body: item.body, error: item.error }))
}, null, 2));

if (failures.length || orderIds.size !== count) {
  process.exitCode = 1;
}
