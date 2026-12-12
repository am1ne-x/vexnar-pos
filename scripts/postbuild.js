/**
 * Post-build stamp — يُكتب بعد نجاح electron-vite build.
 * يستخدمه scripts/launch-app.ps1 لمعرفة أن النسخة المبنية حديثة
 * فلا يعيد البناء عند كل ضغطة على الاختصار.
 */
'use strict'

const fs = require('fs')
const path = require('path')

try {
  const outDir = path.join(__dirname, '..', 'out')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, '.last-build'), new Date().toISOString(), 'utf8')
  console.log('[Postbuild] تم تحديث طابع البناء')
} catch (err) {
  console.warn('[Postbuild] تعذر كتابة طابع البناء:', err && err.message ? err.message : err)
}
