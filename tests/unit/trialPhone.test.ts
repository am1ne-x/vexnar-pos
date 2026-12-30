import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

/**
 * حارس انحدار: النسخة التجريبية يجب أن تُبقي ميزة الهاتف (الشبكة المحلية) متاحة.
 * أُصلحت [2026-12-23] بعد أن كانت نسخة التجربة تعطّل خادم الهاتف فيبقى التطبيق
 * لا يعمل على هاتف الزبون رغم ظهور البطاقة في الواجهة.
 */
function read(file: string): string {
  return readFileSync(join(process.cwd(), file), 'utf8')
}

describe('الهاتف في النسخة التجريبية', () => {
  it('بناء التجربة لا يعطّل خادم الهاتف ولا يتخطاه عند الإقلاع', () => {
    const main = read('src/main/index.ts')
    const trialBlock = /if \(IS_TRIAL_BUILD\) \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? ''
    expect(trialBlock).toContain("process.env.HOST = '127.0.0.1'")
    expect(trialBlock).toContain("process.env.VEXNAR_ROLE = 'server'")
    expect(trialBlock).not.toMatch(/LAN_ENABLED|DISABLE_LAN|BIND_LAN/)
    expect(main).not.toContain("خادم الهاتف والشبكة معطّل")
  })

  it('خدمة الهاتف وقنواته لا تستثني بناء التجربة', () => {
    for (const file of ['src/main/services/lan.service.ts', 'src/main/ipc/phone.ipc.ts']) {
      expect(read(file), file).not.toContain('IS_TRIAL_BUILD')
    }
  })

  it('مشغّل التجربة لا يمرّر متغيرات تعطيل الشبكة للتطبيق', () => {
    const launcher = read('tools/launcher/Launcher.cs')
    expect(launcher).not.toMatch(/EnvironmentVariables\["(?:LAN_ENABLED|DISABLE_LAN|BIND_LAN)"\]/)
    expect(launcher).toMatch(/EnvironmentVariables\["HOST"\] = "127\.0\.0\.1"/)
  })
})
