#!/usr/bin/env node
/**
 * إعادة ضبط كلمة سر حساب admin
 * الاستخدام:
 *   node scripts/set-admin-password.js <كلمة-السر-الجديدة>
 * أو بدون كلمة: يولّد كلمة عشوائية ويعرضها
 *
 * يقرأ إعدادات قاعدة البيانات بنفس طريقة البرنامج:
 * .env / .env.production ثم settings.json ثم الافتراضي (root/بدون كلمة - cosmetic_store)
 */
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const mysql = require('mysql2/promise')

// تحميل ملفات .env إن وُجدت
for (const f of ['.env', '.env.production']) {
  try {
    const p = path.join(__dirname, '..', f)
    if (fs.existsSync(p)) require('dotenv').config({ path: p, override: false })
  } catch { /* ignore */ }
}

// قراءة settings.json (نفس مسارات البرنامج)
function getSettingsJson() {
  try {
    const candidates = [
      path.join(process.cwd(), 'settings.json'),
      path.join(__dirname, '..', 'settings.json'),
      path.join(process.env.APPDATA || '', 'Vexnar', 'settings.json'),
      path.join(process.env.APPDATA || '', 'كوسميتيك', 'settings.json'),
      path.join(process.env.APPDATA || '', 'cosmetic-store', 'settings.json'),
    ]
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, 'utf-8'))
      }
    }
  } catch { /* ignore */ }
  return {}
}

async function main() {
  const s = getSettingsJson()
  const host = process.env.DB_HOST || s.dbHost || '127.0.0.1'
  const port = Number(process.env.DB_PORT || s.dbPort || 3306)
  const user = process.env.DB_USER || s.dbUser || 'root'
  const password = process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : (s.dbPassword || '')
  const database = process.env.DB_NAME || s.dbName || 'cosmetic_store'

  const newPass = process.argv[2] || crypto.randomBytes(6).toString('base64url')
  if (newPass.length < 8) {
    console.error('✗ كلمة السر يجب أن تكون 8 أحرف على الأقل')
    process.exit(1)
  }

  console.log(`الاتصال بقاعدة البيانات: ${host}:${port}/${database} ...`)
  const conn = await mysql.createConnection({ host, port, user, password, database })

  try {
    const hash = await bcrypt.hash(newPass, 12)
    const [rows] = await conn.execute('SELECT id FROM users WHERE username = ?', ['admin'])
    if (rows.length) {
      await conn.execute('UPDATE users SET password_hash = ?, is_active = 1 WHERE username = ?', [hash, 'admin'])
      console.log('✓ تم تحديث كلمة سر حساب admin')
    } else {
      await conn.execute(
        'INSERT INTO users (username, password_hash, display_name, role, is_active) VALUES (?, ?, ?, ?, 1)',
        ['admin', hash, 'المدير', 'admin']
      )
      console.log('✓ تم إنشاء حساب admin')
    }
    // أوقف إلزام تغيير كلمة السر عند أول دخول
    await conn.execute(
      "INSERT INTO settings (`key`, `value`) VALUES ('admin_must_change_password', 'false') " +
      "ON DUPLICATE KEY UPDATE `value` = 'false'"
    )
    console.log('✓ أُلغي طلب التغيير الإلزامي عند أول دخول')
    console.log('')
    console.log('════════════════════════════════════')
    console.log(`  اسم المستخدم: admin`)
    console.log(`  كلمة السر   : ${newPass}`)
    console.log('════════════════════════════════════')
    console.log('احفظ كلمة السر — لن تُعرض مرة أخرى.')
  } finally {
    await conn.end()
  }
}

main().catch((e) => {
  console.error('✗ فشل:', e.message)
  process.exit(1)
})
