/**
 * رنّة تأكيد قراءة الباركود — نسخة الويب/الهاتف فقط.
 * مُولّدة عبر Web Audio بدون أي ملف صوتي، حتى تعمل بسرعة وبدون شبكة.
 */

let audioCtx: AudioContext | null = null

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  try {
    if (audioCtx && audioCtx.state === 'closed') audioCtx = null
    if (!audioCtx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      audioCtx = new Ctor()
    }
    return audioCtx
  } catch {
    return null
  }
}

/** يُستدعى عند ضغط المستخدم لفتح الكاميرا — يسمح للمتصفح بتشغيل الصوت لاحقاً */
export function primeScanAudio(): void {
  const ctx = getCtx()
  if (!ctx) return
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
}

function strike(ctx: AudioContext, freq: number, at: number, peak: number, duration: number): void {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(freq, at)
  gain.gain.setValueAtTime(0.0001, at)
  gain.gain.exponentialRampToValueAtTime(peak, at + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(at)
  osc.stop(at + duration + 0.02)
}

/**
 * رنّة جرس قصيرة (نغمتان صاعدتان) عند نجاح قراءة الباركود.
 * لا تفعل شيئاً إذا لم يدعم المتصفح الصوت.
 */
export function playScanSuccessBell(): void {
  const ctx = getCtx()
  if (!ctx) return
  try {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    const start = ctx.currentTime + 0.01

    strike(ctx, 1318.51, start, 0.16, 0.28)
    strike(ctx, 2637.02, start, 0.05, 0.18)

    strike(ctx, 1760, start + 0.095, 0.18, 0.36)
    strike(ctx, 3520, start + 0.095, 0.06, 0.22)
  } catch {
    // تجاهل — الصوت ليس إلزامياً لعمل المسح
  }
}
