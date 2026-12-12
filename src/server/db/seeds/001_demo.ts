import type { Knex } from 'knex'
import * as bcrypt from 'bcryptjs'

/**
 * Seed بيانات تجريبية
 * أقسام (حلويات/مشروبات/مكسرات...)، موردين، زبائن، منتجات عينة مع باركود
 * @see docs/database-design.md:4 + docs/plan.md
 */

export async function seed(knex: Knex): Promise<void> {
  // تنظيف بحذر - احترام FK
  // نحذف بالترتيب العكسي
  await knex('audit_logs').del().catch(() => {})
  await knex('notifications').del().catch(() => {})
  await knex('held_sale_items').del().catch(() => {})
  await knex('held_sales').del().catch(() => {})
  await knex('return_items').del().catch(() => {})
  await knex('returns').del().catch(() => {})
  await knex('customer_payments').del().catch(() => {})
  try { await knex.raw('DROP VIEW IF EXISTS sale_payments') } catch {}
  await knex('sale_items').del().catch(() => {})
  await knex('sales').del().catch(() => {})
  await knex('supplier_payments').del().catch(() => {})
  await knex('purchase_items').del().catch(() => {})
  await knex('purchases').del().catch(() => {})
  await knex('stock_adjustments').del().catch(() => {})
  await knex('stock_movements').del().catch(() => {})
  await knex('stock_batches').del().catch(() => {})
  await knex('product_barcodes').del().catch(() => {})
  await knex('inventory_count_items').del().catch(() => {})
  await knex('inventory_counts').del().catch(() => {})
  await knex('products').del().catch(() => {})
  await knex('customers').del().catch(() => {})
  await knex('suppliers').del().catch(() => {})
  await knex('categories').del().catch(() => {})
  // لا نحذف users/settings/backups_log/expense_categories (نحدثها)

  // 1) أقسام - Categories
  const categories = [
    { name: 'حلويات', description: 'حلويات شرقية وغربية' },
    { name: 'مشروبات', description: 'مشروبات باردة وساخنة' },
    { name: 'مكسرات', description: 'مكسرات وتسالي' },
    { name: 'مكياج', description: 'مستحضرات تجميل ومكياج' },
    { name: 'عطور', description: 'عطور رجالية ونسائية' },
    { name: 'عناية بالبشرة', description: 'كريمات ومرطبات' },
    { name: 'عناية بالشعر', description: 'شامبو وبلسم وزيوت' },
    { name: 'إكسسوارات', description: 'إكسسوارات تجميل' },
  ]
  await knex('categories').insert(categories)

  // 2) موردين — لا موردين تجريبيين: البرنامج يبدأ بدون أي مورد (حذف نهائي بطلب المستخدم)

  // 3) زبائن — الزبون الافتراضي «عام» فقط (مطلوب للعمل في كل فاتورة بيع)
  await knex('customers').insert([
    { id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 },
  ])

  // 4) منتجات — لا توجد منتجات تجريبية: البرنامج يبدأ بدون أي منتج (حذف نهائي بطلب المستخدم)
  // (كان هنا قسم المنتجات العينة مع دفعات المخزون الافتتاحية — أُزيل بالكامل)

  // 6) مستخدم افتراضي admin - مع حماية كلمة مرور قوية (CWE-798)
  // نبحث عن أي حساب مدير (لا باسم admin تحديداً) حتى لا يُعاد إنشاء الحساب
  // الافتراضي إذا غيّر المستخدم اسم المستخدم من صفحة الإعدادات.
  const existingAdmin =
    (await knex('users').where({ role: 'admin' }).first()) ||
    (await knex('users').where({ username: 'admin' }).first())
  if (!existingAdmin) {
    // إقرأ كلمة المرور من ENV أو ولّد عشوائية قوية
    const envPassword = process.env.ADMIN_INITIAL_PASSWORD || process.env.ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD
    let initialPlain: string
    let mustChange = false
    if (envPassword && envPassword.length >= 8) {
      initialPlain = envPassword
    } else {
      // توليد كلمة مرور عشوائية قوية 16 حرف
      const { randomBytes } = await import('crypto')
      initialPlain = randomBytes(12).toString('base64url').slice(0, 16) + 'A1!'
      mustChange = true
      console.warn('[Seed] تحذير: ADMIN_INITIAL_PASSWORD غير مضبوط - تم توليد كلمة مرور عشوائية قوية. يجب تغييرها عند أول تسجيل دخول.')
      console.warn(`[Seed] كلمة مرور admin المؤقتة (اعرضها مرة واحدة فقط): ${initialPlain}`)
    }
    if (initialPlain === 'admin123') throw new Error('كلمة المرور الضعيفة admin123 محظورة - استخدم ADMIN_INITIAL_PASSWORD قوية')
    const hash = await bcrypt.hash(initialPlain, 12) // قوة 12 بدل 10
    await knex('users').insert({
      username: 'admin',
      password_hash: hash,
      display_name: 'المدير',
      role: 'admin',
      is_active: true,
      // إن كان العمود موجوداً سيتم استخدامه، وإلا يتجاهل
      // must_change_password: mustChange
    })
    // إن كان hash مؤقت، نطلب تغييره عبر وضع علامة في settings (اختياري)
    if (mustChange) {
      await knex('settings').insert({ key: 'admin_must_change_password', value: 'true' }).catch(() => {})
    }
  }

  // 7) مزامنة سنة عدّادات الفواتير (لا فاتورة تأسيسية — لا منتجات ولا مشتريات)
  const year = new Date().getFullYear()
  await knex('invoice_counter').where({ type: 'purchase' }).update({ year }).catch(() => {})

  console.log('✅ Seed completed: categories, الزبون العام فقط, admin — بدون منتجات وموردين وزبائن تجريبيين')
}
