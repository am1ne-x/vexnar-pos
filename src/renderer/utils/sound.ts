/**
 * أصوات تنبيه الواجهة — مولّدة عبر Web Audio API (بدون ملفات صوتية خارجية)
 * تعمل في الإلكترون وفي الويب على حدّ سواء.
 */

let ctx: AudioContext | null = null

function getCtx(): AudioContext | null {
  try {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    if (!ctx) ctx = new AC()
    // لو كان الصوت معلقاً (سياسة التشغيل التلقائي) نحاول استئنافه
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch {
    return null
  }
}

function tone(
  ac: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  gain = 0.12,
  type: OscillatorType = 'sine',
): void {
  const osc = ac.createOscillator()
  const g = ac.createGain()
  osc.type = type
  osc.frequency.value = freq
  g.gain.setValueAtTime(0, startAt)
  g.gain.linearRampToValueAtTime(gain, startAt + 0.02)
  g.gain.exponentialRampToValueAtTime(0.0001, startAt + duration)
  osc.connect(g)
  g.connect(ac.destination)
  osc.start(startAt)
  osc.stop(startAt + duration)
}

/** ضربة ضجيج قصيرة مُرشَّحة — تحاكي صوت الميكانيكا/العملة في صندوق النقود */
function noiseBurst(
  ac: AudioContext,
  startAt: number,
  duration: number,
  gain: number,
  centerFreq: number,
): void {
  const len = Math.max(1, Math.ceil(ac.sampleRate * duration))
  const buf = ac.createBuffer(1, len, ac.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
  const src = ac.createBufferSource()
  src.buffer = buf
  const bp = ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = centerFreq
  bp.Q.value = 1.1
  const g = ac.createGain()
  g.gain.setValueAtTime(gain, startAt)
  g.gain.exponentialRampToValueAtTime(0.0001, startAt + duration)
  src.connect(bp)
  bp.connect(g)
  g.connect(ac.destination)
  src.start(startAt)
  src.stop(startAt + duration)
}

/** جرس معدني لامع — درجات غير توافقية مثل جرس صندوق النقود الحقيقي */
function bell(ac: AudioContext, freq: number, startAt: number, duration: number, gain: number): void {
  // نسب الأوفرتونات غير التوافقية (شكل طنين جرس حقيقي)
  const partials: Array<[number, number]> = [
    [1.0, 1.0],
    [1.51, 0.55],
    [2.03, 0.35],
    [2.83, 0.2],
    [3.9, 0.1],
  ]
  for (const [mult, amp] of partials) {
    const osc = ac.createOscillator()
    const g = ac.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq * mult
    // هجوم سريع جداً ثم تلاشٍ طويل متتناقص سرعته — طنين جرس
    g.gain.setValueAtTime(0, startAt)
    g.gain.linearRampToValueAtTime(gain * amp, startAt + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, startAt + duration * (0.45 + amp * 0.55))
    osc.connect(g)
    g.connect(ac.destination)
    osc.start(startAt)
    osc.stop(startAt + duration)
  }
}

/**
 * نغمة إتمام البيع — بأسلوب صوت Shopify الشهير «Cha-Ching»:
 * ضربة ميكانيكية قصيرة (تسجيل العملة) ثم رنين جرس صندوق نقود لامع طويل.
 * تُشغَّل عند إتمام الفاتورة في المبيعات (F12) وعند تسجيل المرتجع.
 */
export function playCheckoutSound(): void {
  const ac = getCtx()
  if (!ac) return
  const t = ac.currentTime
  // «Cha» — ضربة ميكانيكية سريعة (شريحة/مسمار المُسجِّل)
  noiseBurst(ac, t, 0.07, 0.28, 3600)
  noiseBurst(ac, t + 0.015, 0.05, 0.18, 1900)
  // «Ching» — جرس نقود لامع يطنّ ويتلاشى تدريجياً
  bell(ac, 1567.98, t + 0.055, 1.1, 0.34) // G6 — الأساس
  bell(ac, 2349.32, t + 0.055, 0.9, 0.2) // D7 — تعزيز لمعان
  // صدى خفيف ثانٍ للجرس (يعكس ضربة الجرس في الصندوق)
  bell(ac, 1567.98, t + 0.19, 0.8, 0.08)
}

/**
 * نغمة نجاح عالية وواضحة — أجراس (C5 → E5 → G5) بمستوى صوت قوي جداً
 * مع طبقات مضاعفة لتقوية الجرس، وتلاشٍ تدريجي يبقي الصوت مرتباً غير مشوّش.
 * تُشغَّل بعد عمليات الحفظ الناجحة (المنتجات، فواتير الشراء، الموردين، الزبائن، ...).
 */
export function playSuccessSound(): void {
  const ac = getCtx()
  if (!ac) return
  const t = ac.currentTime
  // درجات قوية جداً: كل درجة مدعومة بأوكتاف موازٍ لتضخيم الجرس
  tone(ac, 523.25, t, 0.35, 0.32) // C5
  tone(ac, 1046.5, t, 0.3, 0.16) // C6 (تعزيز عالي)
  tone(ac, 659.25, t + 0.13, 0.4, 0.3) // E5
  tone(ac, 1318.5, t + 0.13, 0.35, 0.15) // E6 (تعزيز عالي)
  tone(ac, 783.99, t + 0.26, 0.55, 0.28) // G5
  tone(ac, 1567.98, t + 0.26, 0.5, 0.14) // G6 (تعزيز عالي)
  // طبقة دافئة قوية تحت النغمية لإحساس ممتلئ ومسموع في كل مكان
  tone(ac, 261.63, t, 0.7, 0.14, 'triangle') // C4
  tone(ac, 392, t + 0.13, 0.6, 0.10, 'triangle') // G4
}
