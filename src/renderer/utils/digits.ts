/**
 * توحيد الأرقام: تحويل الأرقام العربية/الفارسية (٠-٩ / ۰-۹) والفاصلة العشرية العربية (٫)
 * إلى أرقام لاتينية (0-9) ونقطة (.) — لأن حقول antd InputNumber تقبل الأرقام اللاتينية فقط،
 * وكذلك الباركود والبحث يجب أن يكونا بأرقام لاتينية دائمًا.
 */
const EASTERN_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DECIMAL = '٫' // U+066B
const ARABIC_THOUSANDS = '٬' // U+066C

export function toLatinDigits(input: string): string {
  let out = ''
  for (const ch of input) {
    const e = EASTERN_DIGITS.indexOf(ch)
    if (e >= 0) {
      out += String(e)
      continue
    }
    const p = PERSIAN_DIGITS.indexOf(ch)
    if (p >= 0) {
      out += String(p)
      continue
    }
    if (ch === ARABIC_DECIMAL) {
      out += '.'
      continue
    }
    if (ch === ARABIC_THOUSANDS) {
      continue
    }
    out += ch
  }
  return out
}

/** خريطة مفتاح → بديله اللاتيني (للاعتراض على ضغطات المفاتيح) */
const KEY_MAP: Record<string, string> = (() => {
  const m: Record<string, string> = {}
  for (let i = 0; i < 10; i++) {
    m[EASTERN_DIGITS[i]] = String(i)
    m[PERSIAN_DIGITS[i]] = String(i)
  }
  m[ARABIC_DECIMAL] = '.'
  return m
})()

const isEditable = (el: EventTarget | null): el is HTMLInputElement => {
  const t = el as HTMLElement | null
  if (!t) return false
  const tag = t.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || t.isContentEditable) return true
  return false
}

/**
 * إصلاح عام: عندما تكون لوحة المفاتيح بالعربية، تُنتج أرقاماً عربية (٠-٩)
 * ترفضها الحقول الرقمية (InputNumber) والباركود. نعترض الضغطة ونُدخل الرقم
 * اللاتيني المكافئ بدلاً منها — فيعمل الحقلان النصي والرقمي بنفس اللوحة.
 */
export function installArabicDigitFix(): () => void {
  const handler = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const latin = KEY_MAP[e.key]
    if (!latin) return
    if (!isEditable(e.target)) return
    const el = e.target as HTMLInputElement
    if (el.readOnly || (el as HTMLInputElement).disabled) return
    e.preventDefault()
    // insertText يُولّد حدث input كامل فيتحدّث كل من antd Input و InputNumber (Chromium)
    const ok = document.execCommand('insertText', false, latin)
    if (!ok) {
      // بديل: إدخال يدوي عبر setRangeText + حدث input
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? el.value.length
      el.setRangeText(latin, start, end, 'end')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  window.addEventListener('keydown', handler, true)
  // لصق نص يحتوي أرقاماً عربية/فارسية — نستبدله باللاتينية قبل أن يدخل الحقل
  const pasteHandler = (e: ClipboardEvent) => {
    if (!isEditable(e.target)) return
    const el = e.target as HTMLInputElement
    if (el.readOnly || (el as HTMLInputElement).disabled) return
    const text = e.clipboardData?.getData('text') ?? ''
    const fixed = toLatinDigits(text)
    if (fixed === text) return
    e.preventDefault()
    const ok = document.execCommand('insertText', false, fixed)
    if (!ok) {
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? el.value.length
      el.setRangeText(fixed, start, end, 'end')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  window.addEventListener('paste', pasteHandler, true)
  return () => {
    window.removeEventListener('keydown', handler, true)
    window.removeEventListener('paste', pasteHandler, true)
  }
}
