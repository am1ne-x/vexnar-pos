import React, { useEffect, useState } from 'react'
import { Form, Input, Button, message, Modal, Tag } from 'antd'
import { UserOutlined, LockOutlined, SettingOutlined, LinkOutlined, CheckCircleOutlined, CloseCircleOutlined, ReloadOutlined, LoginOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api, getApiBase, isWebMode, saveAuthToken } from '../api/client'
import { toLatinDigits } from '../utils/digits'
import { useAuthStore } from '../stores/authStore'
import { t } from '../../common/i18n'
import logoFull from '../assets/logo.png'

const INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g

/** تنظيف اسم المستخدم: أرقام عربية/فارسية + محارف مخفية + مسافات طرفية */
function normalizeUsername(value: unknown): string {
  return toLatinDigits(String(value ?? '').replace(INVISIBLE_CHARS, '')).trim()
}

/** إزالة المحارف المخفية من كلمة المرور فقط — لا نغيّر أي حرف يدخله المستخدم */
function cleanPassword(value: unknown): string {
  return String(value ?? '').replace(INVISIBLE_CHARS, '')
}

type LoginResponse = {
  user?: { id: number; username: string; display_name?: string; role?: 'admin' | 'cashier' | 'manager' }
  id?: number
  username?: string
  role?: 'admin' | 'cashier' | 'manager'
  token?: string
  mustChangePassword?: boolean
}

export const Login: React.FC = () => {
  const [loading, setLoading] = useState(false)
  const [showNet, setShowNet] = useState(false)
  const [apiBase, setApiBase] = useState(getApiBase())
  const [serverOk, setServerOk] = useState<boolean | null>(null)
  const [checking, setChecking] = useState(false)
  // نافذة تغيير كلمة السر الإلزامي لأول دخول
  const [mustChange, setMustChange] = useState<{ user: { id: number; username: string; displayName?: string; role?: 'admin' | 'cashier' | 'manager' } } | null>(null)
  const [changeLoading, setChangeLoading] = useState(false)
  const navigate = useNavigate()
  const { login } = useAuthStore()
  const webMode = isWebMode()

  const checkServer = async () => {
    if (!webMode) return
    setChecking(true)
    try {
      await api.system.health()
      setServerOk(true)
    } catch {
      setServerOk(false)
    }
    setChecking(false)
  }

  useEffect(() => {
    checkServer()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onFinish = async (vals: { username: string; password: string }) => {
    setLoading(true)
    try {
      // اسم المستخدم يُنظّف دائماً. كلمة المرور تُرسل كما هي (عدا المحارف المخفية)
      // والخادم يجرّب الأرقام اللاتينية/العربية كبديل حتى تعمل من لوحة مفاتيح الهاتف.
      const username = normalizeUsername(vals.username)
      const password = cleanPassword(vals.password)
      const res = (await api.auth.login({ username, password })) as LoginResponse
      const user = res.user || { id: Number(res.id ?? 1), username: res.username || username }
      const displayName = user.display_name || user.username || username
      const loggedUser = { id: user.id, username: user.username || username, displayName, role: user.role ?? res.role }
      // احفظ توكن JWT (مفيد لوضع الويب ولأي طلبات HTTP لاحقة)
      if (res.token) saveAuthToken(res.token)
      if (res.mustChangePassword) {
        // أول دخول للـ admin: إلزام تغيير كلمة السر قبل المتابعة
        setMustChange({ user: loggedUser })
        setLoading(false)
        return
      }
      login(loggedUser)
      message.success(t('تم تسجيل الدخول'))
      navigate('/')
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : t('فشل الدخول - تحقق من البيانات')
      message.error(msg, 5)
      // في وضع الويب: إن كان الخطأ اتصالاً بالخادم، حدّث المؤشر فقط
      if (webMode && /الخادم|الاتصال|serveur|connexion/i.test(msg)) {
        setServerOk(false)
      }
    }
    setLoading(false)
  }

  const saveApiBase = () => {
    const v = apiBase.trim().replace(/\/$/, '')
    if (!v) {
      message.warning(t('أدخل عنوان الخادم'))
      return
    }
    try {
      localStorage.setItem('api_base', v)
      message.success(t('تم حفظ عنوان الخادم: {url}', { url: v }))
      setShowNet(false)
      setServerOk(null)
      setTimeout(checkServer, 300)
    } catch {
      message.error(t('تعذر الحفظ في المتصفح'))
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-card-inner">
          <img className="login-logo" src={logoFull} alt={t('محل تجاري')} />
          <div className="login-title">{t('Vexnar')}</div>
          <div className="login-sub">{t('تسجيل الدخول')}</div>
          {webMode && (
            <div style={{ marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
              {serverOk === null && !checking && <Tag>{t('جارٍ فحص الخادم...')}</Tag>}
              {checking && <Tag icon={<ReloadOutlined spin />}>{t('جارٍ فحص الخادم...')}</Tag>}
              {!checking && serverOk === true && (
                <Tag icon={<CheckCircleOutlined />} color="success">{t('الخادم متصل ✓')}</Tag>
              )}
              {!checking && serverOk === false && (
                <>
                  <Tag icon={<CloseCircleOutlined />} color="error">{t('الخادم غير متصل — شغّله أولاً ثم أعد المحاولة')}</Tag>
                  <Button size="small" icon={<ReloadOutlined />} onClick={checkServer}>{t('إعادة المحاولة')}</Button>
                </>
              )}
              {!checking && serverOk === false && (
                <div style={{ width: '100%', marginTop: 6, fontSize: 12, color: 'rgba(255,255,255,0.75)', lineHeight: 1.9 }}>
                  {t('في طرفية المشروع شغّل:')} <code dir="ltr">npm run dev:server</code>
                  <br />{t('أو كل شيء بأمر واحد:')} <code dir="ltr">npm run dev:weball</code>
                </div>
              )}
            </div>
          )}
          <Form onFinish={onFinish} layout="vertical" autoComplete="off" className="login-form">
            <Form.Item name="username" normalize={normalizeUsername} rules={[{ required: true, message: t('مطلوب') }]}>
              <Input
                prefix={<UserOutlined />}
                placeholder={t('اسم المستخدم')}
                size="large"
                className="login-field"
                aria-label={t('اسم المستخدم')}
                autoFocus
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </Form.Item>
            <Form.Item name="password" normalize={cleanPassword} rules={[{ required: true, message: t('مطلوب') }]}>
              <Input.Password
                prefix={<LockOutlined />}
                placeholder={t('كلمة المرور')}
                size="large"
                className="login-field"
                aria-label={t('كلمة المرور')}
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={loading} block size="large" className="login-btn" icon={<LoginOutlined />}>{t('دخول')}</Button>
            {webMode && (
              <Button
                type="link"
                icon={<SettingOutlined />}
                onClick={() => { setApiBase(getApiBase()); setShowNet(true) }}
                style={{ color: 'rgba(255,255,255,0.65)', marginTop: 8 }}
              >
                {t('إعدادات الاتصال بالخادم')}
              </Button>
            )}
          </Form>
        </div>
      </div>

      {/* تغيير كلمة السر الإلزامي (أول دخول للـ admin) */}
      <Modal
        title={t('تغيير كلمة السر مطلوب')}
        open={!!mustChange}
        closable={false}
        maskClosable={false}
        keyboard={false}
        footer={null}
        destroyOnHidden
      >
        <p style={{ color: '#666', fontSize: 13, marginTop: 0 }}>
          {t('هذه أول مرة تسجّل فيها دخولاً بحساب')} <b>{mustChange?.user.username}</b>.{' '}
          {t('لأمان بياناتك يجب تغيير كلمة السر الافتراضية قبل المتابعة.')}
        </p>
        <ChangePasswordForm
          username={mustChange?.user.username || 'admin'}
          loading={changeLoading}
          onLoadingChange={setChangeLoading}
          onDone={(u) => {
            setMustChange(null)
            login(u)
            message.success(t('تم تغيير كلمة السر وتسجيل الدخول'))
            navigate('/')
          }}
        />
      </Modal>

      <Modal
        title={t('عنوان خادم الـ API')}
        open={showNet}
        onOk={saveApiBase}
        onCancel={() => setShowNet(false)}
        okText={t('حفظ')}
        cancelText={t('إغلاق')}
        okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}
      >
        <p style={{ color: '#666', fontSize: 13 }}>
          {t('تأكد أن خادم Express يعمل (مثلاً')} <code dir="ltr">npm run dev:server</code>{' '}
          {t('أو عبر تطبيق الديسكتوب)، ثم أدخل عنوانه هنا. الافتراضي: نفس جهازك على المنفذ 3001.')}
        </p>
        <Input
          prefix={<LinkOutlined />}
          value={apiBase}
          onChange={(e) => setApiBase(e.target.value)}
          placeholder="http://127.0.0.1:3001"
          dir="ltr"
          size="large"
        />
      </Modal>
    </div>
  )
}

/** نموذج تغيير كلمة السر — يستخدم كلمة السر التي أُدخلت في شاشة الدخول كـ"القديمة" */
const ChangePasswordForm: React.FC<{
  username: string
  loading: boolean
  onLoadingChange: (v: boolean) => void
  onDone: (user: { id: number; username: string; displayName?: string; role?: 'admin' | 'cashier' | 'manager' }) => void
}> = ({ username, loading, onLoadingChange, onDone }) => {
  const [form] = Form.useForm<{ oldPassword: string; newPassword: string; confirm: string }>()

  const submit = async (vals: { oldPassword: string; newPassword: string; confirm: string }) => {
    onLoadingChange(true)
    try {
      await api.auth.changePassword(username, vals.oldPassword, vals.newPassword)
      // نجاح التغيير: نعيد تسجيل الدخول للتأكد من أن الكلمة الجديدة تعمل
      const res = (await api.auth.login({ username, password: vals.newPassword })) as LoginResponse
      const user = res.user || { id: 1, username }
      if (res.token) saveAuthToken(res.token)
      onDone({ id: user.id, username: user.username || username, displayName: user.display_name || user.username, role: user.role ?? res.role })
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : t('فشل تغيير كلمة السر')
      message.error(msg, 5)
      onLoadingChange(false)
    }
  }

  return (
    <Form form={form} layout="vertical" onFinish={submit}>
      <Form.Item name="oldPassword" label={t('كلمة السر الحالية')} rules={[{ required: true, message: t('مطلوب') }]}>
        <Input.Password prefix={<LockOutlined />} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </Form.Item>
      <Form.Item name="newPassword" label={t('كلمة السر الجديدة')} rules={[
        { required: true, message: t('مطلوب') },
        { min: 8, message: t('8 أحرف على الأقل') },
      ]}>
        <Input.Password prefix={<LockOutlined />} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </Form.Item>
      <Form.Item name="confirm" label={t('تأكيد كلمة السر الجديدة')} dependencies={['newPassword']} rules={[
        { required: true, message: t('مطلوب') },
        ({ getFieldValue }) => ({
          validator: (_r, v: string) => (v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error(t('الكلمتان غير متطابقتين')))),
        }),
      ]}>
        <Input.Password prefix={<LockOutlined />} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={loading} block style={{ background: '#4169e1', borderColor: '#4169e1' }}>{t('تغيير والدخول')}</Button>
    </Form>
  )
}

export default Login
