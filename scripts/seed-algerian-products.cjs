#!/usr/bin/env node
/**
 * Seed 23 منتج جزائري حقيقي بصور خاصة + فئات جديدة
 * يعمل على .env المحلي (DB_PORT=3308, vexnar_dev)
 * [2026-12-16]
 */
require('dotenv').config();
const knexLib = require('knex');
const path = require('path');

const config = {
  client: 'mysql2',
  connection: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3308),
    user: process.env.DB_USER || 'vexnar_dev',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'vexnar_dev',
    charset: 'utf8mb4',
    timezone: 'local',
  },
  pool: { min: 1, max: 4 },
};

function svgImage(name, brand, bg, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
  <rect width="600" height="600" rx="24" fill="${bg}"/>
  <rect x="40" y="40" width="520" height="520" rx="20" fill="white" opacity="0.12"/>
  <circle cx="300" cy="200" r="90" fill="${accent}" opacity="0.95"/>
  <text x="300" y="210" text-anchor="middle" font-family="Segoe UI, Arial" font-size="64" fill="white">◈</text>
  <text x="300" y="340" text-anchor="middle" font-family="Segoe UI, Arial" font-size="36" font-weight="700" fill="white">${escapeXml(name)}</text>
  <text x="300" y="380" text-anchor="middle" font-family="Segoe UI, Arial" font-size="22" fill="white" opacity="0.9">${escapeXml(brand)}</text>
  <text x="300" y="430" text-anchor="middle" font-family="Segoe UI, Arial" font-size="16" fill="white" opacity="0.7">منتج جزائري • Vexnar</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}
function escapeXml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

async function main() {
  const knex = knexLib(config);
  try {
    console.log('[seed] connecting to', config.connection.host + ':' + config.connection.port + '/' + config.connection.database);

    // 1) فئات جديدة
    const newCats = [
      { name: 'مواد غذائية أساسية', description: 'سكر، فرينة، كسكس، أرز، عدس، ملح، خميرة' },
      { name: 'ألبان ومشتقات', description: 'حليب، ياغورت، جبن' },
      { name: 'معلبات وزيوت', description: 'زيت، طماطم مصبرة، هريسة، تونة' },
      { name: 'تبغ ودخان', description: 'سجائر' },
    ];
    for (const c of newCats) {
      const exists = await knex('categories').where({ name: c.name }).first();
      if (!exists) {
        await knex('categories').insert(c);
        console.log('[seed] category created:', c.name);
      } else {
        console.log('[seed] category exists:', c.name, 'id='+exists.id);
      }
    }
    const cats = await knex('categories').select('id','name');
    const catMap = new Map(cats.map(c=>[c.name,c.id]));
    console.log('[seed] categories:', cats.map(c=>`${c.id}:${c.name}`).join(' | '));

    // 2) تعريف 23 منتج
    const products = [
      { name:'حليب نصف دسم 1 لتر', brand:'صومام Soummam', barcode:'6132000000011', category:'ألبان ومشتقات', unit:'pcs', purchase_price:90, sale_price:110, quantity:48, min_quantity:10, bg:'#0ea5e9', accent:'#0284c7' },
      { name:'ماء معدني 1.5 لتر', brand:'سعيدة Saida', barcode:'6132000000028', category:'مشروبات', unit:'pcs', purchase_price:35, sale_price:50, quantity:60, min_quantity:12, bg:'#06b6d4', accent:'#0891b2' },
      { name:'مشروب غازي 1 لتر', brand:'حمود بوعلام', barcode:'6132000000035', category:'مشروبات', unit:'pcs', purchase_price:75, sale_price:100, quantity:40, min_quantity:10, bg:'#22c55e', accent:'#16a34a' },
      { name:'قهوة مطحونة 250غ', brand:'بونال Bonal', barcode:'6132000000042', category:'مواد غذائية أساسية', unit:'pcs', purchase_price:380, sale_price:450, quantity:30, min_quantity:5, bg:'#78350f', accent:'#92400e' },
      { name:'زيت نباتي 5 لتر', brand:'إليو Elio', barcode:'6132000000059', category:'معلبات وزيوت', unit:'pcs', purchase_price:650, sale_price:750, quantity:20, min_quantity:4, bg:'#f59e0b', accent:'#d97706' },
      { name:'سكر أبيض 1 كغ', brand:'سكر', barcode:'6132000000066', category:'مواد غذائية أساسية', unit:'kg', purchase_price:95, sale_price:120, quantity:50, min_quantity:10, bg:'#e5e7eb', accent:'#9ca3af' },
      { name:'كسكس متوسط 1 كغ', brand:'ماما Mama', barcode:'6132000000073', category:'مواد غذائية أساسية', unit:'kg', purchase_price:140, sale_price:180, quantity:35, min_quantity:8, bg:'#fbbf24', accent:'#f59e0b' },
      { name:'طماطم مصبرة 400غ', brand:'زعيم Zaïm', barcode:'6132000000080', category:'معلبات وزيوت', unit:'pcs', purchase_price:110, sale_price:140, quantity:40, min_quantity:8, bg:'#dc2626', accent:'#b91c1c' },
      { name:'هريسة 200غ', brand:'كاب Cap', barcode:'6132000000097', category:'معلبات وزيوت', unit:'pcs', purchase_price:80, sale_price:110, quantity:30, min_quantity:6, bg:'#ef4444', accent:'#dc2626' },
      { name:'بسكويت 150غ', brand:'بيمو Bimo', barcode:'6132000000103', category:'حلويات', unit:'pcs', purchase_price:60, sale_price:85, quantity:50, min_quantity:10, bg:'#a855f7', accent:'#9333ea' },
      { name:'شوكولاتة 100غ', brand:"جادور Jad'or", barcode:'6132000000110', category:'حلويات', unit:'pcs', purchase_price:120, sale_price:160, quantity:40, min_quantity:8, bg:'#7c3aed', accent:'#6d28d9' },
      { name:'تونة 160غ', brand:'جولي Joly', barcode:'6132000000127', category:'معلبات وزيوت', unit:'pcs', purchase_price:180, sale_price:220, quantity:30, min_quantity:6, bg:'#0f766e', accent:'#115e59' },
      { name:'عدس 1 كغ', brand:'محلي', barcode:'6132000000134', category:'مواد غذائية أساسية', unit:'kg', purchase_price:220, sale_price:270, quantity:25, min_quantity:5, bg:'#a16207', accent:'#854d0e' },
      { name:'أرز 1 كغ', brand:'محلي', barcode:'6132000000141', category:'مواد غذائية أساسية', unit:'kg', purchase_price:200, sale_price:250, quantity:25, min_quantity:5, bg:'#fef3c7', accent:'#d97706' },
      { name:'فرينة 1 كغ', brand:'سفينة Safina', barcode:'6132000000158', category:'مواد غذائية أساسية', unit:'kg', purchase_price:85, sale_price:110, quantity:40, min_quantity:8, bg:'#fdf2f8', accent:'#ec4899' },
      { name:'خميرة كيميائية', brand:'نورة Nora', barcode:'6132000000165', category:'مواد غذائية أساسية', unit:'pcs', purchase_price:15, sale_price:25, quantity:100, min_quantity:20, bg:'#ec4899', accent:'#db2777' },
      { name:'ياغورت 100غ ×4', brand:'دانون Danone DZ', barcode:'6132000000172', category:'ألبان ومشتقات', unit:'pack', pack_size:4, piece_price:35, purchase_price:110, sale_price:140, quantity:30, min_quantity:8, bg:'#3b82f6', accent:'#2563eb' },
      { name:'جبن طري 200غ', brand:'فريكو', barcode:'6132000000189', category:'ألبان ومشتقات', unit:'pcs', purchase_price:190, sale_price:240, quantity:25, min_quantity:5, bg:'#fde68a', accent:'#f59e0b' },
      { name:'شاي أخضر 100غ', brand:'سلطان', barcode:'6132000000196', category:'مشروبات', unit:'pcs', purchase_price:150, sale_price:190, quantity:30, min_quantity:6, bg:'#16a34a', accent:'#15803d' },
      { name:'ملح 1 كغ', brand:'محلي', barcode:'6132000000202', category:'مواد غذائية أساسية', unit:'kg', purchase_price:30, sale_price:45, quantity:60, min_quantity:12, bg:'#f1f5f9', accent:'#64748b' },
      { name:'سجائر Rym Bleu', brand:'Rym', barcode:'6132000000219', category:'تبغ ودخان', unit:'pack', pack_size:20, piece_price:15, purchase_price:240, sale_price:300, quantity:30, min_quantity:5, bg:'#1e3a8a', accent:'#1e40af' },
      { name:'سجائر Gauloises Blond', brand:'Gauloises', barcode:'6132000000226', category:'تبغ ودخان', unit:'pack', pack_size:20, piece_price:22, purchase_price:380, sale_price:450, quantity:20, min_quantity:4, bg:'#111827', accent:'#374151' },
      { name:'سجائر Winston Red', brand:'Winston', barcode:'6132000000233', category:'تبغ ودخان', unit:'pack', pack_size:20, piece_price:21, purchase_price:350, sale_price:420, quantity:20, min_quantity:4, bg:'#b91c1c', accent:'#991b1b' },
    ];

    let inserted = 0, skipped = 0, batches = 0;
    for (const p of products) {
      const image_path = svgImage(p.name, p.brand, p.bg, p.accent);
      const category_id = catMap.get(p.category);
      if (!category_id) { console.warn('[seed] missing category', p.category); continue; }
      // تحقق باركود
      const exists = await knex('products').where({ barcode: p.barcode }).first();
      if (exists) {
        // تحديث الصورة والأسعار إذا موجود
        await knex('products').where({ id: exists.id }).update({ image_path, sale_price: p.sale_price, purchase_price: p.purchase_price, updated_at: knex.fn.now() });
        console.log('[seed] skip exists update image:', p.name);
        skipped++;
        continue;
      }
      const isPack = p.unit === 'pack';
      const packSize = isPack ? (p.pack_size || 1) : 1;
      const productType = (p.unit === 'kg' || p.unit === 'mL') ? 'weighted' : 'simple';
      // quantity بالوحدة الصغرى (للحبة: علبة×20)
      const baseQty = isPack ? p.quantity * packSize : p.quantity;

      const [id] = await knex('products').insert({
        name: p.name,
        brand: p.brand,
        barcode: p.barcode,
        category_id,
        unit: p.unit,
        product_type: productType,
        pack_size: packSize,
        piece_price: p.piece_price || null,
        purchase_price: p.purchase_price,
        sale_price: p.sale_price,
        quantity: baseQty,
        min_quantity: isPack ? p.min_quantity * packSize : p.min_quantity,
        image_path,
        // pack_size already, quantity in base units
      });
      console.log(`[seed] inserted #${id} ${p.name} qty=${baseQty} pack=${packSize}`);

      // إنشاء batch افتتاحي وحركة مخزون
      await knex('stock_batches').insert({
        product_id: id,
        purchase_id: null,
        quantity: baseQty,
        remaining_quantity: baseQty,
        purchase_price: isPack ? (p.purchase_price / packSize) : p.purchase_price,
        expiry_date: null,
      });
      await knex('stock_movements').insert({
        product_id: id,
        type: 'adjustment',
        quantity: baseQty,
        direction: 'in',
        reference_type: 'product_create',
        notes: 'رصيد افتتاحي - منتجات جزائرية',
      });
      inserted++;
      batches++;
    }

    const total = await knex('products').whereNull('deleted_at').count('id as c').first();
    const catCounts = await knex('products').whereNull('deleted_at').select('category_id').count('id as c').groupBy('category_id');
    const withImages = await knex('products').whereNotNull('image_path').count('id as c').first();
    console.log('--- RESULT ---');
    console.log('inserted new:', inserted, 'updated existing:', skipped);
    console.log('total active products:', total.c);
    console.log('products with images:', withImages.c);
    console.log('by category:', catCounts);
    const preview = await knex('products').select('id','name','brand','barcode','sale_price','quantity','unit','pack_size').orderBy('id').limit(30);
    console.table(preview);

    await knex.destroy();
    console.log('✅ done');
  } catch (e) {
    console.error(e);
    try { const knex2 = knexLib(config); await knex2.destroy(); } catch {}
    process.exit(1);
  }
}
main();
