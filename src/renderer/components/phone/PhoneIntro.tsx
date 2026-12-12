import React, { useEffect, useRef, useState } from 'react'
import { api, isWebMode } from '../../api/client'
import { isAdminUser, useAuthStore } from '../../stores/authStore'
import { PhoneConnectModal } from './PhoneConnectModal'

/**
 * شاشة «شغّل Vexnar على هاتفك» — مرة واحدة فقط بعد أول تسجيل دخول على الجهاز.
 * تُسجَّل المشاهدة عند الإغلاق، وتبقى البطاقة الدائمة في الصفحة الرئيسية.
 */
export const PhoneIntro: React.FC = () => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const user = useAuthStore((s) => s.user)
  const [open, setOpen] = useState(false)
  const checked = useRef(false)

  const available = !isWebMode() && !!api.phone

  useEffect(() => {
    if (!available || !isAuthenticated || !isAdminUser(user)) return
    if (checked.current) return

    let standalone = false
    try {
      standalone = new URLSearchParams(window.location.search).has('standalone')
    } catch {
      standalone = false
    }
    if (standalone) return

    checked.current = true
    // مهلة قصيرة حتى يستقر فتح البرنامج بعد الدخول
    const timer = window.setTimeout(() => {
      void api.phone
        .introSeen()
        .then((seen) => {
          if (!seen) setOpen(true)
        })
        .catch(() => {
          // قاعدة البيانات قد لا تكون جاهزة — لا نزعج المستخدم
        })
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [available, isAuthenticated, user])

  if (!available) return null

  const close = () => {
    setOpen(false)
    void api.phone.markIntroDone().catch(() => {})
  }

  return <PhoneConnectModal open={open} onCancel={close} />
}

export default PhoneIntro
