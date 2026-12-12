import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type UserRole = 'admin' | 'cashier' | 'manager'

interface User {
  id: number
  username: string
  displayName?: string
  role?: UserRole
}

interface AuthState {
  user: User | null
  isAuthenticated: boolean
  login: (user: User) => void
  logout: () => void
  setUser: (user: User | null) => void
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      login: (user) => set({ user, isAuthenticated: true }),
      logout: () => set({ user: null, isAuthenticated: false }),
      setUser: (user) => set({ user, isAuthenticated: !!user }),
    }),
    {
      name: 'cosmetic-auth',
      partialize: (s) => ({ user: s.user, isAuthenticated: s.isAuthenticated }),
    }
  )
)

/** هل المستخدم الحالي مدير؟ (أي مستخدم قديم بلا دور يُعتبر غير مدير) */
export function isAdminUser(user: User | null | undefined): boolean {
  return user?.role === 'admin'
}

/**
 * مزامنة الجلسة بين النوافذ (الرئيسية + نوافذ المبيعات/التقارير المستقلة).
 *
 * نافذة المبيعات تُجهَّز مسبقاً قبل تسجيل الدخول، فلا تلتقط تسجيل الدخول الذي
 * يتم لاحقاً في النافذة الرئيسية. هنا نقرأ الحالة المحفوظة في localStorage
 * فور تغيّرها في أي نافذة (عبر حدث storage) أو عند عودة التركيز لهذه النافذة،
 * فلا يُطلب من المستخدم إدخال اسم المستخدم وكلمة المرور مرة أخرى عند دخول المبيعات.
 */
if (typeof window !== 'undefined') {
  const syncAuthFromStorage = () => {
    try {
      const raw = window.localStorage.getItem('cosmetic-auth')
      const state = raw ? (JSON.parse(raw) as { state?: Partial<AuthState> })?.state : undefined
      const nextUser = state?.user ?? null
      const nextAuth = !!state?.isAuthenticated
      const current = useAuthStore.getState()
      if (current.isAuthenticated === nextAuth && current.user?.id === nextUser?.id) return
      useAuthStore.setState({ user: nextUser, isAuthenticated: nextAuth })
    } catch {
      /* تجاهل — لا نمنع فتح البرنامج بسبب خطأ في القراءة */
    }
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'cosmetic-auth' || e.key === null) syncAuthFromStorage()
  })
  window.addEventListener('focus', syncAuthFromStorage)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncAuthFromStorage()
    })
  }
}
