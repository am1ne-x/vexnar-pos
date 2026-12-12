import { execFile } from 'child_process'
import { promisify } from 'util'

/**
 * قاعدة جدار حماية ويندوز اللازمة لوصول الهاتف.
 *
 * البرنامج يعمل بلا صلاحيات مدير (asInvoker)، وويندوز يمنع أي اتصال خارجي
 * بالمنافذ التي يفتحها. نضيف قاعدة واحدة عند الطلب فقط، بعد موافقة UAC،
 * ومحصورة بالشبكة المحلية (remoteip=localsubnet) وبمنفذي الهاتف فقط.
 */

const execFileAsync = promisify(execFile)
const RULE_NAME = 'Vexnar-Phone'

/** هل القاعدة موجودة ومفعّلة؟ */
export async function firewallRuleExists(): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(
      'netsh',
      ['advfirewall', 'firewall', 'show', 'rule', `name=${RULE_NAME}`],
      { windowsHide: true, timeout: 5000, encoding: 'utf8' }
    )
    return String(stdout || '').toLowerCase().includes(RULE_NAME.toLowerCase())
  } catch {
    return false
  }
}

/**
 * إضافة القاعدة بموافقة UAC واحدة. تعيد true إذا صارت القاعدة موجودة،
 * وfalse إذا رفض المستخدم أو تعذّر التنفيذ.
 */
export async function allowPhoneThroughFirewall(ports: number[]): Promise<boolean> {
  if (await firewallRuleExists()) return true

  const unique = Array.from(new Set(ports.filter((p) => Number.isInteger(p) && p > 0)))
  if (unique.length === 0) return false

  const args = [
    'advfirewall',
    'firewall',
    'add',
    'rule',
    `name=${RULE_NAME}`,
    'dir=in',
    'action=allow',
    'protocol=TCP',
    `localport=${unique.join(',')}`,
    'remoteip=localsubnet',
    'profile=any',
    'enable=yes',
  ]

  const argumentList = args.map((arg) => `'${arg.replace(/'/g, "''")}'`).join(',')
  const script = `Start-Process -FilePath 'netsh.exe' -ArgumentList @(${argumentList}) -Verb RunAs -Wait`

  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 90_000, encoding: 'utf8' }
    )
  } catch {
    // رفض UAC أو فشل الأمر — نتحقق من النتيجة أدناه
  }

  return firewallRuleExists()
}
