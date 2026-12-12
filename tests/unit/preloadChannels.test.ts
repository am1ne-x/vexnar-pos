import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

/**
 * حارس انحدار لقناات IPC في `src/preload/index.ts`.
 *
 * كل `safeInvoke(channel)` يجب أن تكون في `ALLOWED_CHANNELS` وإلا رفضها الـpreload
 * برسالة «IPC channel محظور»؛ وعند القراءة تُبتلع الرسالة بصمت في الواجهة فلا يظهر
 * أي خطأ. حدث فعلًا [2026-12-08] مع قنوات إعدادات ملصق المنتج الثلاث
 * (أسماؤها الحالية `products:labelConfigs` و`products:getLabelConfig` و`products:setLabelConfig`).
 */
const preloadSource = readFileSync(join(process.cwd(), 'src', 'preload', 'index.ts'), 'utf8')

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectSourceFiles(full, out)
    else if (entry.name.endsWith('.ts')) out.push(full)
  }
  return out
}

function mainChannels(pattern: RegExp): string[] {
  const found: string[] = []
  for (const file of collectSourceFiles(join('src', 'main'))) {
    const source = readFileSync(join(process.cwd(), file), 'utf8')
    for (const match of source.matchAll(pattern)) {
      if (match[1]) found.push(match[1])
    }
  }
  return found
}

function allowedChannels(): string[] {
  const block = /ALLOWED_CHANNELS = new Set\(\[(.*?)\]\)/s.exec(preloadSource)
  expect(block, 'لم يُعثر على ALLOWED_CHANNELS في src/preload/index.ts').toBeTruthy()
  return Array.from(block?.[1]?.matchAll(/'([^']+)'/g) ?? []).map((m) => m[1])
}

function invokedChannels(): string[] {
  return Array.from(preloadSource.matchAll(/safeInvoke\('([^']+)'/g)).map((m) => m[1])
}

describe('قنوات IPC في الـpreload', () => {
  const allowed = allowedChannels()

  it('كل قناة تُستدعى عبر safeInvoke مسموحة في ALLOWED_CHANNELS', () => {
    const invoked = invokedChannels()
    expect(invoked.length).toBeGreaterThan(50)
    const missing = invoked.filter((channel) => !allowed.includes(channel))
    expect(missing, 'قنوات مُستدعاة لكن غير مسموحة (ستظهر رسالة «محظور» للمستخدم)').toEqual([])
  })

  it('كل قناة معالَجة في main موجودة في القائمة المسموحة', () => {
    const handled = mainChannels(/ipcMain\.handle\('([^']+)'/g)
    expect(handled.length).toBeGreaterThan(50)
    const unreachable = handled.filter((channel) => !allowed.includes(channel))
    expect(unreachable, 'قنوات معالَجة لا يمكن للوصول إليها من الـrenderer').toEqual([])
  })

  it('كل قناة مسموحة لها معالج أو رسالة إرسال من main', () => {
    const handled = mainChannels(/ipcMain\.(?:handle|on)\('([^']+)'/g)
    const sent = mainChannels(/webContents\.send\('([^']+)'/g)
    const known = new Set([...handled, ...sent])
    const orphaned = allowed.filter((channel) => !known.has(channel))
    expect(orphaned, 'قنوات مسموحة بلا مقابل في main (تنبيه نسيان حذفها أو لم يُسجَّل معالجها)').toEqual([])
  })
})
