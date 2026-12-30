import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(currentDir, '../site');

function readSiteFile(name) {
  return readFileSync(path.join(siteDir, name), 'utf8');
}

test('config.js points orders to the same-origin Cloudflare function', () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(readSiteFile('config.js'), context);
  assert.equal(context.window.VEXNAR_CONFIG.orderEndpoint, '/api/order');
  assert.equal(context.window.VEXNAR_CONFIG.metaPixelId, '1568977221735281');
  assert.equal(Object.prototype.hasOwnProperty.call(context.window.VEXNAR_CONFIG, 'trialDownloadUrl'), false);
});

test('landing page contains no trial download references', () => {
  for (const text of [readSiteFile('index.html'), readSiteFile('config.js'), readSiteFile('privacy.html')]) {
    assert.equal(/vexnar-trial/i.test(text), false);
    assert.equal(/Vexnar-Trial/i.test(text), false);
    assert.equal(/releases\/latest\/download/i.test(text), false);
    assert.equal(/trialDownloadUrl/.test(text), false);
    assert.equal(/trial-download/.test(text), false);
    assert.equal(text.includes('تجربة'), false);
    assert.equal(text.includes('تجريب'), false);
    assert.equal(text.includes('GitHub Releases'), false);
  }
});

test('landing page presents on-site installation in Tlemcen and keeps every wilaya selectable', () => {
  const html = readSiteFile('index.html');
  assert.equal(html.includes('>اطلب نسختك <span class="arrow">'), true);
  assert.equal(html.includes('>اطلب نسختك الآن <span class="arrow">'), true);
  assert.equal(html.includes('ابدأ بتنظيم محلك اليوم'), true);
  assert.equal(html.includes('>إرسال الطلب <span class="arrow">'), true);
  assert.equal(html.includes('تثبيت مباشر في محلك بتلمسان'), true);
  assert.equal(html.includes('الدفع عند التثبيت'), true);
  assert.equal(html.includes('نجي نثبّتلك البرنامج'), true);
  assert.equal(html.includes('التثبيت المباشر في المحل متوفر حالياً في تلمسان — الطلبات من باقي الولايات تُستقبل ونتصل بك للاتفاق.'), true);
  assert.equal(html.includes('الدفع عند الاستلام'), false);
  assert.equal(html.includes('يُسلَّم على فلاشة USB'), false);
  assert.equal(html.includes('توصيل'), false);
  assert.equal(html.includes('id="address"'), false);
  assert.equal(html.includes('id="wilaya"'), true);
  assert.equal(html.includes('window.ALGERIA_DATA'), true);
});

test('success screen confirms the order and the visit without any download or phone number', () => {
  const html = readSiteFile('index.html');
  assert.equal(html.includes('تم استلام طلبك بنجاح'), true);
  assert.equal(html.includes('سنتصل بك على الرقم الذي أدخلته لتأكيد الطلب وتحديد موعد الزيارة والتثبيت في محلك.'), true);
  assert.equal(html.includes('الدفع يكون عند التثبيت'), true);
  assert.equal(html.includes('id="order-reference"'), true);
  assert.equal(html.includes('id="new-order-button"'), true);
  assert.equal(html.includes('id="trial-download-button"'), false);
  assert.equal(html.includes('id="copy-trial-link"'), false);
  assert.equal(html.includes('Vexnar-Trial'), false);
  assert.equal(html.includes('0675'), false);
  assert.equal(html.includes('التحميل'), false);
  assert.equal(html.includes('24 ساعة'), false);
});

test('landing page restores the last successful order from the browser and offers a new-order reset', () => {
  const html = readSiteFile('index.html');
  assert.equal(html.includes('vexnar_last_order_v1'), true);
  assert.equal(html.includes('localStorage'), true);
  assert.equal(html.includes('saveOrderLocally(saved)'), true);
  assert.equal(html.includes('restoreSavedOrder()'), true);
  assert.equal(html.includes('showOrderSuccess(saved)'), true);
  assert.equal(html.includes('resumeToken'), false);
  assert.equal(html.includes('id="new-order-button"'), true);
  assert.equal(html.includes('clearSavedOrder()'), true);
  assert.equal(html.includes('showOrderForm()'), true);
  const saveIndex = html.indexOf('saveOrderLocally(saved);');
  const restoreIndex = html.indexOf('const restoreSavedOrder = async () => {');
  assert.ok(saveIndex > 0 && restoreIndex > 0);
});

test('privacy policy covers the visit and installation without delivery or trial references', () => {
  const privacy = readSiteFile('privacy.html');
  assert.equal(privacy.includes('تحديد موعد الزيارة وتثبيت البرنامج في محلك'), true);
  assert.equal(privacy.includes('الولاية والبلدية'), true);
  assert.equal(privacy.includes('29 ديسمبر 2026'), true);
  assert.equal(privacy.includes('Conversions API'), true);
  assert.equal(privacy.includes('GitHub Releases'), false);
  assert.equal(privacy.includes('التجربة'), false);
  assert.equal(privacy.includes('شركة التوصيل'), false);
  assert.equal(privacy.includes('التوصيل'), false);
});

test('index.html no longer calls Apps Script directly and uses /api/order', () => {
  const html = readSiteFile('index.html');
  assert.equal(/script\.google\.com/.test(html), false);
  assert.equal(html.includes('fetch(endpoint'), true);
  assert.equal(html.includes('"/api/order"'), true);
  assert.equal(html.includes('confirmSavedOrder'), true);
  assert.equal(html.includes('postOrderOnce'), true);
});

test('index.html keeps Meta Pixel Lead only after a successful order', () => {
  const html = readSiteFile('index.html');
  assert.equal(html.includes('fbq("track", "Lead"'), true);
  const leadIndex = html.indexOf('fbq("track", "Lead"');
  const orderSuccessIndex = html.indexOf('const saved = await sendOrder(payload);');
  const downloadIndex = html.indexOf('showOrderSuccess(saved);', orderSuccessIndex);
  const saveIndex = html.indexOf('saveOrderLocally(saved);', orderSuccessIndex);
  assert.ok(orderSuccessIndex > 0);
  assert.ok(leadIndex > orderSuccessIndex);
  assert.ok(downloadIndex > orderSuccessIndex);
  assert.ok(saveIndex > orderSuccessIndex);
  assert.equal(html.includes('readCookie("_fbp")'), true);
  assert.equal(html.includes('readCookie("_fbc")'), true);
});

test('all inline scripts in index.html parse without syntax errors', () => {
  const html = readSiteFile('index.html');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0);
  for (const match of scripts) {
    assert.doesNotThrow(() => new vm.Script(match[1]), 'inline script should compile');
  }
});

test('privacy.html still exists and links back to the landing page', () => {
  const privacy = readSiteFile('privacy.html');
  assert.equal(privacy.includes('Vexnar'), true);
  assert.equal(privacy.includes('index.html'), true);
});

test('landing form goes straight from wilaya to commune without any daira field', () => {
  const html = readSiteFile('index.html');
  assert.equal(html.includes('id="daira"'), false);
  assert.equal(html.includes('name="daira"'), false);
  assert.equal(html.includes('daira'), false);
  assert.equal(html.includes('الدائرة'), false);
  assert.equal(html.includes('اختر الولاية أولًا'), true);
  assert.equal(html.includes('row.commune_name'), true);
  assert.equal(html.includes('const wilayaSelect = byId("wilaya");'), true);
  assert.equal(html.includes('const communeSelect = byId("commune");'), true);

  const privacy = readSiteFile('privacy.html');
  assert.equal(privacy.includes('الدائرة'), false);
  assert.equal(privacy.includes('الولاية والبلدية'), true);
});

test('algeria data contains communes and wilayas without any daira names', () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(readSiteFile('data/algeria.js'), context);
  const rows = context.window.ALGERIA_DATA;
  assert.equal(rows.length, 1541);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['commune_name', 'wilaya_code', 'wilaya_name']);
  assert.equal(rows.some(row => 'daira_name' in row), false);
  assert.equal(rows.every(row => row.commune_name && row.wilaya_code && row.wilaya_name), true);
});
