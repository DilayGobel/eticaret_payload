'use client'

import Link from 'next/link'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/components/Providers'
import { api } from '@/lib/api'
import { formatTRY } from '@/lib/money'

type TabKey = 'overview' | 'profile' | 'addresses' | 'orders' | 'security' | 'seller'

const ORDER_STATUS: Record<string, string> = {
  pending_payment: 'Ödeme Bekleniyor',
  paid: 'Ödendi',
  cancelled: 'İptal Edildi',
  completed: 'Tamamlandı',
}

const ITEM_STATUS: Record<string, string> = {
  pending: 'Bekliyor',
  preparing: 'Hazırlanıyor',
  shipped: 'Kargolandı',
  delivered: 'Teslim Edildi',
  cancelled: 'İptal',
  refunded: 'İade Edildi',
}

const REFUND_STATUS: Record<string, string> = {
  pending_review: 'İnceleniyor',
  approved: 'Onaylandı',
  rejected: 'Reddedildi',
  refunded: 'İade Edildi',
}

const ADDRESS_TYPES: Record<string, string> = {
  shipping: 'Teslimat',
  billing: 'Fatura',
  both: 'Teslimat ve Fatura',
}

const APP_STATUS: Record<string, { label: string; bg: string; color: string; border: string }> = {
  pending: {
    label: 'Beklemede',
    bg: '#fff7ed',
    color: '#9a3412',
    border: '#fdba74',
  },
  approved: {
    label: 'Onaylandı',
    bg: '#ecfdf5',
    color: '#065f46',
    border: '#a7f3d0',
  },
  rejected: {
    label: 'Reddedildi',
    bg: '#fef2f2',
    color: '#991b1b',
    border: '#fecaca',
  },
}

const EMPTY_ADDRESS = {
  title: '',
  fullName: '',
  phone: '',
  type: 'both' as 'shipping' | 'billing' | 'both',
  city: '',
  district: '',
  neighborhood: '',
  addressLine: '',
  postalCode: '',
  taxNumber: '',
  taxOffice: '',
  isDefaultShipping: false,
  isDefaultBilling: false,
}

const EMPTY_APP_FORM = {
  storeName: '',
  fullName: '',
  email: '',
  phone: '',
  categories: [] as string[],
  customCategories: [] as string[],
  description: '',
  businessType: 'individual' as 'individual' | 'company',
  businessName: '',
  taxId: '',
  businessAddress: '',
  payoutIban: '',
}

const VALID_TABS: TabKey[] = ['overview', 'profile', 'addresses', 'orders', 'security', 'seller']

const catLabel = (c: any) =>
  typeof c === 'object' && c ? String(c.name ?? c.title ?? c.slug ?? c.id) : String(c)

const catIdOf = (c: any) => (typeof c === 'object' && c ? String(c.id) : String(c))

export default function AccountPage() {
  const { user: authUser, loading: authLoading } = useAuth()
  const [tab, setTab] = useState<TabKey>('overview')

  const [summary, setSummary] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // Kişisel bilgiler
  const [profileForm, setProfileForm] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    birthDate: '',
  })
  const [emailForm, setEmailForm] = useState({ newEmail: '', currentPassword: '' })
  const [savingProfile, setSavingProfile] = useState(false)
  const [savingEmail, setSavingEmail] = useState(false)

  // Adresler
  const [addresses, setAddresses] = useState<any[]>([])
  const [addressesLoaded, setAddressesLoaded] = useState(false)
  const [addressesLoading, setAddressesLoading] = useState(false)
  const [showAddressForm, setShowAddressForm] = useState(false)
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null)
  const [addressForm, setAddressForm] = useState(EMPTY_ADDRESS)
  const [savingAddress, setSavingAddress] = useState(false)
  const [addressBusyId, setAddressBusyId] = useState<string | null>(null)

  // Siparişler
  const [ordersData, setOrdersData] = useState<{
    orders: any[]
    items: any[]
    refunds: any[]
    shipments: any[]
  }>({ orders: [], items: [], refunds: [], shipments: [] })
  const [ordersLoaded, setOrdersLoaded] = useState(false)
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [ordersError, setOrdersError] = useState('')
  const [orderBusyKey, setOrderBusyKey] = useState<string | null>(null)

  // Güvenlik
  const [pwdForm, setPwdForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  })
  const [savingPwd, setSavingPwd] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  // Satıcı Başvurusu
  const [categories, setCategories] = useState<any[]>([])
  const [categoriesLoaded, setCategoriesLoaded] = useState(false)
  const [showSellerForm, setShowSellerForm] = useState(false)
  const [appForm, setAppForm] = useState(EMPTY_APP_FORM)
  const [submittingApp, setSubmittingApp] = useState(false)
  const [newCategoryInput, setNewCategoryInput] = useState('')

  // URL ?tab=... desteği (Suspense gerektirmeden)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const q = new URLSearchParams(window.location.search).get('tab') as TabKey | null
    if (q && VALID_TABS.includes(q)) setTab(q)
  }, [])

  const selectTab = (next: TabKey) => {
    setMsg(null)
    setTab(next)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', next)
      window.history.replaceState({}, '', url.toString())
    }
  }

  const loadSummary = useCallback(async () => {
    setLoadError('')
    try {
      const data = await api('/users/account-summary')
      setSummary(data)
      const u = data.user
      setProfileForm({
        firstName: u.firstName || '',
        lastName: u.lastName || '',
        phone: u.phone || '',
        birthDate: u.birthDate ? String(u.birthDate).slice(0, 10) : '',
      })
      setAppForm((prev) => ({
        ...prev,
        fullName: prev.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim(),
        email: prev.email || u.email || '',
        phone: prev.phone || u.phone || '',
      }))
    } catch (e: any) {
      setLoadError(e.message || 'Hesap bilgileri yüklenemedi.')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadAddresses = useCallback(async () => {
    setAddressesLoading(true)
    try {
      const res = await api('/addresses?limit=50&depth=0&sort=-createdAt')
      setAddresses(Array.isArray(res?.docs) ? res.docs : [])
      setAddressesLoaded(true)
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || 'Adresler yüklenemedi.' })
    } finally {
      setAddressesLoading(false)
    }
  }, [])

  const loadOrders = useCallback(async () => {
    setOrdersLoading(true)
    setOrdersError('')
    try {
      const data = await api('/orders/my-list')
      setOrdersData({
        orders: data.orders || [],
        items: data.items || [],
        refunds: data.refunds || [],
        shipments: data.shipments || [],
      })
      setOrdersLoaded(true)
    } catch (e: any) {
      setOrdersError(e.message || 'Siparişler yüklenemedi.')
    } finally {
      setOrdersLoading(false)
    }
  }, [])

  const loadCategories = useCallback(async () => {
    if (categoriesLoaded) return
    try {
      const res = await api('/categories?limit=100&depth=0')
      setCategories(Array.isArray(res?.docs) ? res.docs : [])
      setCategoriesLoaded(true)
    } catch {
      setCategories([])
    }
  }, [categoriesLoaded])

  useEffect(() => {
    if (authUser) {
      loadSummary()
    } else if (!authLoading) {
      setLoading(false)
    }
  }, [authUser, authLoading, loadSummary])

  useEffect(() => {
    if (!authUser) return
    if (tab === 'addresses' && !addressesLoaded) loadAddresses()
    if (tab === 'orders' && !ordersLoaded) loadOrders()
    if (tab === 'seller' && !categoriesLoaded) loadCategories()
  }, [tab, authUser, addressesLoaded, ordersLoaded, categoriesLoaded, loadAddresses, loadOrders, loadCategories])

  // ───────────────────────── HANDLERS ─────────────────────────
  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setMsg(null)
    if (profileForm.firstName.trim().length < 2 || profileForm.lastName.trim().length < 2) {
      setMsg({ ok: false, text: 'Ad ve soyad en az 2 karakter olmalıdır.' })
      return
    }
    setSavingProfile(true)
    try {
      await api('/users/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          firstName: profileForm.firstName.trim(),
          lastName: profileForm.lastName.trim(),
          phone: profileForm.phone.trim(),
          birthDate: profileForm.birthDate || null,
        }),
      })
      setMsg({ ok: true, text: 'Kişisel bilgileriniz güncellendi.' })
      await loadSummary()
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'Bilgiler güncellenemedi.' })
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangeEmail = async (e: FormEvent) => {
    e.preventDefault()
    setMsg(null)
    if (!emailForm.newEmail.trim() || !emailForm.currentPassword) {
      setMsg({ ok: false, text: 'Yeni e-posta adresi ve mevcut şifreniz zorunludur.' })
      return
    }
    setSavingEmail(true)
    try {
      await api('/users/change-email', {
        method: 'POST',
        body: JSON.stringify({
          newEmail: emailForm.newEmail.trim(),
          currentPassword: emailForm.currentPassword,
        }),
      })
      setEmailForm({ newEmail: '', currentPassword: '' })
      setMsg({ ok: true, text: 'E-posta adresiniz güvenli şekilde güncellendi.' })
      await loadSummary()
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'E-posta adresi güncellenemedi.' })
    } finally {
      setSavingEmail(false)
    }
  }

  const openNewAddress = () => {
    setMsg(null)
    setEditingAddressId(null)
    setAddressForm({
      ...EMPTY_ADDRESS,
      fullName: summary?.user ? `${summary.user.firstName} ${summary.user.lastName}`.trim() : '',
      phone: summary?.user?.phone || '',
    })
    setShowAddressForm(true)
  }

  const openEditAddress = (addr: any) => {
    setMsg(null)
    setEditingAddressId(String(addr.id))
    setAddressForm({
      title: addr.title || '',
      fullName: addr.fullName || '',
      phone: addr.phone || '',
      type: addr.type || 'both',
      city: addr.city || '',
      district: addr.district || '',
      neighborhood: addr.neighborhood || '',
      addressLine: addr.addressLine || '',
      postalCode: addr.postalCode || '',
      taxNumber: addr.taxNumber || '',
      taxOffice: addr.taxOffice || '',
      isDefaultShipping: Boolean(addr.isDefaultShipping),
      isDefaultBilling: Boolean(addr.isDefaultBilling),
    })
    setShowAddressForm(true)
  }

  const handleSaveAddress = async (e: FormEvent) => {
    e.preventDefault()
    setMsg(null)
    if (
      !addressForm.title.trim() ||
      !addressForm.fullName.trim() ||
      !addressForm.phone.trim() ||
      !addressForm.city.trim() ||
      !addressForm.district.trim() ||
      !addressForm.addressLine.trim()
    ) {
      setMsg({ ok: false, text: 'Lütfen zorunlu adres alanlarını doldurun.' })
      return
    }

    const payload = {
      title: addressForm.title.trim(),
      fullName: addressForm.fullName.trim(),
      phone: addressForm.phone.trim(),
      type: addressForm.type,
      city: addressForm.city.trim(),
      district: addressForm.district.trim(),
      neighborhood: addressForm.neighborhood.trim() || null,
      addressLine: addressForm.addressLine.trim(),
      postalCode: addressForm.postalCode.trim() || null,
      taxNumber: addressForm.taxNumber.trim() || null,
      taxOffice: addressForm.taxOffice.trim() || null,
      isDefaultShipping: addressForm.type === 'billing' ? false : addressForm.isDefaultShipping,
      isDefaultBilling: addressForm.type === 'shipping' ? false : addressForm.isDefaultBilling,
    }

    setSavingAddress(true)
    try {
      if (editingAddressId) {
        await api(`/addresses/${editingAddressId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
        setMsg({ ok: true, text: 'Adres güncellendi.' })
      } else {
        await api('/addresses', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        setMsg({ ok: true, text: 'Yeni adres eklendi.' })
      }
      setShowAddressForm(false)
      setEditingAddressId(null)
      setAddressForm(EMPTY_ADDRESS)
      await Promise.all([loadAddresses(), loadSummary()])
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'Adres kaydedilemedi.' })
    } finally {
      setSavingAddress(false)
    }
  }

  const handleDeleteAddress = async (addrId: string) => {
    if (!confirm('Bu adres silinsin mi?')) return
    setMsg(null)
    setAddressBusyId(`del-${addrId}`)
    try {
      await api(`/addresses/${addrId}`, { method: 'DELETE' })
      setMsg({ ok: true, text: 'Adres silindi.' })
      await Promise.all([loadAddresses(), loadSummary()])
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'Adres silinemedi.' })
    } finally {
      setAddressBusyId(null)
    }
  }

  const handleSetDefaultAddress = async (
    addrId: string,
    target: 'shipping' | 'billing',
  ) => {
    setMsg(null)
    setAddressBusyId(`def-${addrId}-${target}`)
    try {
      await api(`/addresses/${addrId}/set-default`, {
        method: 'POST',
        body: JSON.stringify({ target }),
      })
      setMsg({
        ok: true,
        text:
          target === 'shipping'
            ? 'Varsayılan teslimat adresi güncellendi.'
            : 'Varsayılan fatura adresi güncellendi.',
      })
      await loadAddresses()
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'Varsayılan adres değiştirilemedi.' })
    } finally {
      setAddressBusyId(null)
    }
  }

  const handleOrderAction = async (key: string, fn: () => Promise<any>, okText: string) => {
    setMsg(null)
    setOrderBusyKey(key)
    try {
      await fn()
      setMsg({ ok: true, text: okText })
      await Promise.all([loadOrders(), loadSummary()])
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'İşlem başarısız oldu.' })
    } finally {
      setOrderBusyKey(null)
    }
  }

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault()
    setMsg(null)
    if (!pwdForm.currentPassword || !pwdForm.newPassword) {
      setMsg({ ok: false, text: 'Mevcut ve yeni şifre zorunludur.' })
      return
    }
    if (pwdForm.newPassword.length < 8) {
      setMsg({ ok: false, text: 'Yeni şifre en az 8 karakter olmalıdır.' })
      return
    }
    if (pwdForm.newPassword !== pwdForm.confirmPassword) {
      setMsg({ ok: false, text: 'Yeni şifreler birbiriyle eşleşmiyor.' })
      return
    }
    setSavingPwd(true)
    try {
      await api('/users/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: pwdForm.currentPassword,
          newPassword: pwdForm.newPassword,
        }),
      })
      setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setMsg({ ok: true, text: 'Şifreniz başarıyla güncellendi.' })
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'Şifre güncellenemedi.' })
    } finally {
      setSavingPwd(false)
    }
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      await api('/users/logout', { method: 'POST' })
    } finally {
      window.location.href = '/login'
    }
  }


  const toggleCategory = (id: string) => {
    setAppForm((prev) => ({
      ...prev,
      categories: prev.categories.includes(id)
        ? prev.categories.filter((x) => x !== id)
        : [...prev.categories, id],
    }))
  }

  const addCustomCategory = () => {
    const clean = newCategoryInput.trim().replace(/\s+/g, ' ')
    if (clean.length < 2) {
      setMsg({ ok: false, text: 'Kategori adı en az 2 karakter olmalıdır.' })
      return
    }
    const lower = clean.toLocaleLowerCase('tr-TR')

    // Mevcut listede varsa doğrudan onu seç
    const existingMatch = categories.find(
      (c) => catLabel(c).trim().toLocaleLowerCase('tr-TR') === lower,
    )
    if (existingMatch) {
      const mid = String(existingMatch.id)
      setAppForm((prev) => ({
        ...prev,
        categories: prev.categories.includes(mid) ? prev.categories : [...prev.categories, mid],
      }))
      setNewCategoryInput('')
      setMsg(null)
      return
    }

    if (appForm.customCategories.some((x) => x.toLocaleLowerCase('tr-TR') === lower)) {
      setNewCategoryInput('')
      return
    }

    if (appForm.customCategories.length >= 10) {
      setMsg({ ok: false, text: 'En fazla 10 yeni kategori ekleyebilirsiniz.' })
      return
    }

    setAppForm((prev) => ({
      ...prev,
      customCategories: [...prev.customCategories, clean.slice(0, 60)],
    }))
    setNewCategoryInput('')
    setMsg(null)
  }

  const removeCustomCategory = (name: string) => {
    setAppForm((prev) => ({
      ...prev,
      customCategories: prev.customCategories.filter((x) => x !== name),
    }))
  }

  const handleSubmitApplication = async (e: FormEvent) => {
    e.preventDefault()
    setMsg(null)

    const mergedExisting = [...appForm.categories]
    const mergedCustom = [...appForm.customCategories]
    const pendingTyped = newCategoryInput.trim().replace(/\s+/g, ' ')
    if (pendingTyped.length >= 2) {
      const lower = pendingTyped.toLocaleLowerCase('tr-TR')
      const existingMatch = categories.find(
        (c) => catLabel(c).trim().toLocaleLowerCase('tr-TR') === lower,
      )
      if (existingMatch) {
        const mid = String(existingMatch.id)
        if (!mergedExisting.includes(mid)) mergedExisting.push(mid)
      } else if (
        !mergedCustom.some((x) => x.toLocaleLowerCase('tr-TR') === lower) &&
        mergedCustom.length < 10
      ) {
        mergedCustom.push(pendingTyped.slice(0, 60))
      }
    }

    if (appForm.storeName.trim().length < 2) {
      setMsg({ ok: false, text: 'Mağaza adı en az 2 karakter olmalıdır.' })
      return
    }
    if (mergedExisting.length === 0 && mergedCustom.length === 0) {
      setMsg({ ok: false, text: 'En az bir satış kategorisi seçmeli veya yeni kategori eklemelisiniz.' })
      return
    }
    if (appForm.description.trim().length < 15) {
      setMsg({ ok: false, text: 'Başvuru açıklaması en az 15 karakter olmalıdır.' })
      return
    }
    if (appForm.businessType === 'company' && appForm.businessName.trim().length < 2) {
      setMsg({ ok: false, text: 'Kurumsal başvuruda şirket/işletme adı zorunludur.' })
      return
    }

    setSubmittingApp(true)
    try {
      await api('/seller-applications/submit', {
        method: 'POST',
        body: JSON.stringify({
          storeName: appForm.storeName.trim(),
          fullName: appForm.fullName.trim(),
          email: appForm.email.trim(),
          phone: appForm.phone.trim(),
          categories: mergedExisting,
          customCategories: mergedCustom,
          description: appForm.description.trim(),
          businessType: appForm.businessType,
          businessName: appForm.businessName.trim(),
          taxId: appForm.taxId.trim(),
          businessAddress: appForm.businessAddress.trim(),
          payoutIban: appForm.payoutIban.trim(),
        }),
      })
      setNewCategoryInput('')
      setShowSellerForm(false)
      setMsg({
        ok: true,
        text: 'Satıcı başvurunuz başarıyla alındı. Admin incelemesinin ardından durumunuz burada güncellenecektir.',
      })
      await loadSummary()
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || 'Başvuru gönderilemedi.' })
    } finally {
      setSubmittingApp(false)
    }
  }

  // ───────────────────────── RENDER GUARDS ─────────────────────────
  if (authLoading || loading) return <p className="muted">Yükleniyor…</p>

  if (!authUser) {
    return (
      <div className="panel stack">
        <h1 style={{ margin: 0 }}>Hesabım</h1>
        <p className="muted" style={{ margin: 0 }}>
          Kişisel panelini görüntülemek için giriş yapmalısın.
        </p>
        <div>
          <Link href="/login" className="btn">
            Giriş Yap
          </Link>
        </div>
      </div>
    )
  }

  if (loadError || !summary) {
    return (
      <div className="panel stack">
        <p className="error" style={{ margin: 0 }}>
          {loadError || 'Hesap bilgileri alınamadı.'}
        </p>
        <div>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              loadSummary()
            }}
          >
            Tekrar Dene
          </button>
        </div>
      </div>
    )
  }

  const u = summary.user
  const stats = summary.orders ?? { total: 0, pending: 0, pendingPayment: 0, completed: 0, cancelled: 0 }
  const application = summary.sellerApplication
  const sellerStore = summary.sellerStore
  const isApprovedSeller = sellerStore?.status === 'approved'
  const isSuspendedSeller = sellerStore?.status === 'suspended'
  const hasPendingApp = application?.status === 'pending'

  const navItems: { key: TabKey; label: string }[] = [
    { key: 'overview', label: 'Hesap Özeti' },
    { key: 'profile', label: 'Kişisel Bilgilerim' },
    { key: 'addresses', label: 'Adreslerim' },
    { key: 'orders', label: 'Siparişlerim' },
    { key: 'security', label: 'Şifre ve Güvenlik' },
    { key: 'seller', label: isApprovedSeller ? 'Satıcı Panelim' : 'Satıcı Ol' },
  ]

  // Hem Hesap Özeti altında hem Satıcı sekmesinde ortak kullanılan CTA bloğu
  const renderSellerBanner = () => {
    if (isApprovedSeller) {
      return (
        <div
          className="panel stack"
          style={{
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
            color: '#065f46',
          }}
        >
          <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, color: '#065f46' }}>Satıcı Panelim</h3>
              <p style={{ margin: '6px 0 0', fontSize: 14 }}>
                <strong>{sellerStore.storeName}</strong> mağazanız aktif. Ürünlerinizi ve gelen siparişleri
                yönetirken müşteri özelliklerinizi de kullanmaya devam edebilirsiniz.
              </p>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Link href="/seller" className="btn">
                Mağaza Paneli
              </Link>
              <Link href="/seller/orders" className="chip">
                Gelen Siparişler
              </Link>
            </div>
          </div>
        </div>
      )
    }

    if (hasPendingApp) {
      const st = APP_STATUS.pending
      return (
        <div
          className="panel stack"
          style={{
            background: st.bg,
            border: `1px solid ${st.border}`,
            color: st.color,
          }}
        >
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, color: st.color }}>Satıcı Başvurunuz İnceleniyor</h3>
            <span className="tag">{st.label}</span>
          </div>
          <p style={{ margin: 0, fontSize: 14 }}>
            Başvuru No: <strong>{application.applicationNumber}</strong> · Mağaza:{' '}
            <strong>{application.storeName}</strong>
          </p>
          <div>
            <button type="button" className="secondary" onClick={() => selectTab('seller')}>
              Başvuru Detayını Gör
            </button>
          </div>
        </div>
      )
    }

    return (
      <div
        className="panel stack"
        style={{
          background: '#fff7ed',
          border: '1px solid #fed7aa',
          color: '#0f172a',
        }}
      >
        <h3 style={{ margin: 0, color: '#9a3412' }}>Satıcı Olmak İster misiniz?</h3>
        <p style={{ margin: 0, fontSize: 14, color: '#475569' }}>
          Ürünlerinizi mağazamızda sergileyin, daha fazla müşteriye ulaşın ve satış yapmaya başlayın.
          Satıcı olmak için başvurunuzu hemen oluşturun.
        </p>
        {application?.status === 'rejected' && (
          <div style={{ fontSize: 13, color: '#991b1b' }}>
            Önceki başvurunuz reddedildi
            {application.rejectionReason ? `: "${application.rejectionReason}"` : '.'}
          </div>
        )}
        <div>
          <button
            type="button"
            onClick={() => openSellerForm(application?.status === 'rejected' ? application : undefined)}
          >
            {application?.status === 'rejected' ? 'Yeniden Başvur' : 'Satıcı Ol'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="stack">
      <style>{`
        .account-layout {
          display: grid;
          grid-template-columns: 1fr;
          gap: 16px;
          align-items: start;
        }
        .account-nav {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .account-nav button {
          text-align: left;
          padding: 9px 12px;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 600;
          border: 1px solid #e2e8f0;
          background: #ffffff;
          color: #334155;
          cursor: pointer;
        }
        .account-nav button.active {
          background: #ea580c;
          border-color: #ea580c;
          color: #ffffff;
        }
        .account-stats {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
          gap: 12px;
        }
        .account-form-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 12px;
        }
        @media (min-width: 768px) {
          .account-layout {
            grid-template-columns: 230px minmax(0, 1fr);
          }
          .account-nav {
            flex-direction: column;
          }
          .account-nav button {
            width: 100%;
          }
        }
      `}</style>

      <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0 }}>Hesabım</h1>
          <div className="muted" style={{ fontSize: 14 }}>
            {u.firstName} {u.lastName} · {u.email}
          </div>
        </div>
        {isApprovedSeller && (
          <Link href="/seller" className="btn">
            Satıcı Panelim →
          </Link>
        )}
      </div>

      {msg && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            background: msg.ok ? '#ecfdf5' : '#fef2f2',
            border: `1px solid ${msg.ok ? '#a7f3d0' : '#fecaca'}`,
            color: msg.ok ? '#065f46' : '#991b1b',
            fontSize: 14,
          }}
        >
          {msg.text}
        </div>
      )}

      <div className="account-layout">
        {/* Sol / Üst Navigasyon */}
        <nav className="panel account-nav" aria-label="Hesap Menüsü">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={tab === item.key ? 'active' : ''}
              onClick={() => selectTab(item.key)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Sağ İçerik Alanı */}
        <div className="stack">
          {/* ───────────── 1. HESAP ÖZETİ ───────────── */}
          {tab === 'overview' && (
            <>
              <div className="account-stats">
                <div className="panel stack" style={{ gap: 4 }}>
                  <span className="muted" style={{ fontSize: 13 }}>Toplam Sipariş</span>
                  <strong style={{ fontSize: 24 }}>{stats.total}</strong>
                </div>
                <div className="panel stack" style={{ gap: 4 }}>
                  <span className="muted" style={{ fontSize: 13 }}>Bekleyen Sipariş</span>
                  <strong style={{ fontSize: 24, color: '#ea580c' }}>{stats.pending}</strong>
                </div>
                <div className="panel stack" style={{ gap: 4 }}>
                  <span className="muted" style={{ fontSize: 13 }}>Tamamlanan</span>
                  <strong style={{ fontSize: 24, color: '#059669' }}>{stats.completed}</strong>
                </div>
                <div className="panel stack" style={{ gap: 4 }}>
                  <span className="muted" style={{ fontSize: 13 }}>Kayıtlı Adres</span>
                  <strong style={{ fontSize: 24 }}>{summary.addressesCount ?? 0}</strong>
                </div>
              </div>

              <div className="panel stack">
                <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <h2 style={{ margin: 0, fontSize: 18 }}>Hesap Bilgileri</h2>
                  <button type="button" className="secondary" onClick={() => selectTab('profile')}>
                    Düzenle
                  </button>
                </div>
                <div className="account-form-grid" style={{ fontSize: 14 }}>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>Ad Soyad</div>
                    <strong>{u.firstName} {u.lastName}</strong>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>E-posta</div>
                    <strong>{u.email}</strong>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>Telefon</div>
                    <strong>{u.phone || 'Belirtilmedi'}</strong>
                  </div>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>Üyelik Tarihi</div>
                    <strong>{new Date(u.createdAt).toLocaleDateString('tr-TR')}</strong>
                  </div>
                </div>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="secondary" onClick={() => selectTab('orders')}>
                    Siparişlerimi Gör
                  </button>
                  <button type="button" className="secondary" onClick={() => selectTab('addresses')}>
                    Adreslerimi Yönet
                  </button>
                  <button type="button" className="secondary" onClick={() => selectTab('security')}>
                    Şifre ve Güvenlik
                  </button>
                </div>
              </div>

              {renderSellerBanner()}
            </>
          )}

          {/* ───────────── 2. KİŞİSEL BİLGİLERİM ───────────── */}
          {tab === 'profile' && (
            <>
              <form className="panel stack" onSubmit={handleSaveProfile}>
                <h2 style={{ margin: 0, fontSize: 18 }}>Kişisel Bilgilerim</h2>
                <div className="account-form-grid">
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Ad *</label>
                    <input
                      required
                      value={profileForm.firstName}
                      onChange={(e) => setProfileForm({ ...profileForm, firstName: e.target.value })}
                    />
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Soyad *</label>
                    <input
                      required
                      value={profileForm.lastName}
                      onChange={(e) => setProfileForm({ ...profileForm, lastName: e.target.value })}
                    />
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Telefon</label>
                    <input
                      placeholder="05XX XXX XX XX"
                      value={profileForm.phone}
                      onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                    />
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Doğum Tarihi</label>
                    <input
                      type="date"
                      value={profileForm.birthDate}
                      onChange={(e) => setProfileForm({ ...profileForm, birthDate: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <button type="submit" disabled={savingProfile}>
                    {savingProfile ? 'Kaydediliyor…' : 'Bilgileri Kaydet'}
                  </button>
                </div>
              </form>

              <form className="panel stack" onSubmit={handleChangeEmail}>
                <div>
                  <h3 style={{ margin: 0 }}>E-posta Adresi Değiştir</h3>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    Mevcut e-posta: <strong>{u.email}</strong>. Güvenliğiniz için mevcut şifrenizi doğrulayın.
                  </p>
                </div>
                <div className="account-form-grid">
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Yeni E-posta *</label>
                    <input
                      type="email"
                      required
                      placeholder="yeni@eposta.com"
                      value={emailForm.newEmail}
                      onChange={(e) => setEmailForm({ ...emailForm, newEmail: e.target.value })}
                    />
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Mevcut Şifreniz *</label>
                    <input
                      type="password"
                      required
                      value={emailForm.currentPassword}
                      onChange={(e) => setEmailForm({ ...emailForm, currentPassword: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <button type="submit" className="secondary" disabled={savingEmail}>
                    {savingEmail ? 'Güncelleniyor…' : 'E-posta Adresini Güncelle'}
                  </button>
                </div>
              </form>
            </>
          )}

          {/* ───────────── 3. ADRESLERİM ───────────── */}
          {tab === 'addresses' && (
            <div className="panel stack">
              <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>Adreslerim</h2>
                <button type="button" onClick={openNewAddress}>
                  + Yeni Adres Ekle
                </button>
              </div>

              {showAddressForm && (
                <form
                  onSubmit={handleSaveAddress}
                  className="stack"
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    border: '1px solid #e2e8f0',
                    background: '#f8fafc',
                    color: '#0f172a',
                  }}
                >
                  <div className="row between">
                    <strong>{editingAddressId ? 'Adresi Düzenle' : 'Yeni Adres'}</strong>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setShowAddressForm(false)
                        setEditingAddressId(null)
                      }}
                    >
                      Vazgeç
                    </button>
                  </div>

                  <div className="account-form-grid">
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>Adres Başlığı *</label>
                      <input
                        required
                        placeholder="Ev, İş vb."
                        value={addressForm.title}
                        onChange={(e) => setAddressForm({ ...addressForm, title: e.target.value })}
                      />
                    </div>
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>Ad Soyad *</label>
                      <input
                        required
                        value={addressForm.fullName}
                        onChange={(e) => setAddressForm({ ...addressForm, fullName: e.target.value })}
                      />
                    </div>
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>Telefon *</label>
                      <input
                        required
                        placeholder="05XX XXX XX XX"
                        value={addressForm.phone}
                        onChange={(e) => setAddressForm({ ...addressForm, phone: e.target.value })}
                      />
                    </div>
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>Adres Türü *</label>
                      <select
                        value={addressForm.type}
                        onChange={(e) =>
                          setAddressForm({
                            ...addressForm,
                            type: e.target.value as 'shipping' | 'billing' | 'both',
                          })
                        }
                      >
                        <option value="both">Teslimat ve Fatura</option>
                        <option value="shipping">Yalnızca Teslimat</option>
                        <option value="billing">Yalnızca Fatura</option>
                      </select>
                    </div>
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>İl *</label>
                      <input
                        required
                        value={addressForm.city}
                        onChange={(e) => setAddressForm({ ...addressForm, city: e.target.value })}
                      />
                    </div>
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>İlçe *</label>
                      <input
                        required
                        value={addressForm.district}
                        onChange={(e) => setAddressForm({ ...addressForm, district: e.target.value })}
                      />
                    </div>
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>Mahalle</label>
                      <input
                        value={addressForm.neighborhood}
                        onChange={(e) =>
                          setAddressForm({ ...addressForm, neighborhood: e.target.value })
                        }
                      />
                    </div>
                    <div className="stack" style={{ gap: 4 }}>
                      <label style={{ fontSize: 13, fontWeight: 600 }}>Posta Kodu</label>
                      <input
                        value={addressForm.postalCode}
                        onChange={(e) => setAddressForm({ ...addressForm, postalCode: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Açık Adres *</label>
                    <textarea
                      required
                      rows={2}
                      value={addressForm.addressLine}
                      onChange={(e) => setAddressForm({ ...addressForm, addressLine: e.target.value })}
                    />
                  </div>

                  {addressForm.type !== 'shipping' && (
                    <div className="account-form-grid">
                      <div className="stack" style={{ gap: 4 }}>
                        <label style={{ fontSize: 13, fontWeight: 600 }}>
                          Vergi No / VKN (Kurumsal fatura - opsiyonel)
                        </label>
                        <input
                          value={addressForm.taxNumber}
                          onChange={(e) => setAddressForm({ ...addressForm, taxNumber: e.target.value })}
                        />
                      </div>
                      <div className="stack" style={{ gap: 4 }}>
                        <label style={{ fontSize: 13, fontWeight: 600 }}>Vergi Dairesi (Opsiyonel)</label>
                        <input
                          value={addressForm.taxOffice}
                          onChange={(e) => setAddressForm({ ...addressForm, taxOffice: e.target.value })}
                        />
                      </div>
                    </div>
                  )}

                  <div className="row" style={{ gap: 16, flexWrap: 'wrap', fontSize: 14 }}>
                    {addressForm.type !== 'billing' && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={addressForm.isDefaultShipping}
                          onChange={(e) =>
                            setAddressForm({ ...addressForm, isDefaultShipping: e.target.checked })
                          }
                        />
                        Varsayılan teslimat adresi
                      </label>
                    )}
                    {addressForm.type !== 'shipping' && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={addressForm.isDefaultBilling}
                          onChange={(e) =>
                            setAddressForm({ ...addressForm, isDefaultBilling: e.target.checked })
                          }
                        />
                        Varsayılan fatura adresi
                      </label>
                    )}
                  </div>

                  <div>
                    <button type="submit" disabled={savingAddress}>
                      {savingAddress ? 'Kaydediliyor…' : editingAddressId ? 'Değişiklikleri Kaydet' : 'Adresi Kaydet'}
                    </button>
                  </div>
                </form>
              )}

              {addressesLoading ? (
                <p className="muted">Adresler yükleniyor…</p>
              ) : addresses.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  Henüz kayıtlı adresiniz bulunmuyor.
                </p>
              ) : (
                <div className="account-form-grid">
                  {addresses.map((addr) => (
                    <div
                      key={addr.id}
                      style={{
                        padding: 14,
                        borderRadius: 10,
                        border: '1px solid #e2e8f0',
                        background: '#ffffff',
                        color: '#0f172a',
                        display: 'grid',
                        gap: 8,
                        alignContent: 'space-between',
                      }}
                    >
                      <div className="stack" style={{ gap: 4 }}>
                        <div className="row between" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <strong>{addr.title}</strong>
                          <span className="tag">{ADDRESS_TYPES[addr.type] ?? addr.type}</span>
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {addr.isDefaultShipping && (
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: 999,
                                background: '#fff7ed',
                                color: '#9a3412',
                                border: '1px solid #fdba74',
                              }}
                            >
                              Varsayılan Teslimat
                            </span>
                          )}
                          {addr.isDefaultBilling && (
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: 999,
                                background: '#ecfdf5',
                                color: '#065f46',
                                border: '1px solid #a7f3d0',
                              }}
                            >
                              Varsayılan Fatura
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 14 }}>
                          {addr.fullName} · {addr.phone}
                        </div>
                        <div className="muted" style={{ fontSize: 13 }}>
                          {addr.neighborhood ? `${addr.neighborhood}, ` : ''}
                          {addr.addressLine}, {addr.district}/{addr.city}{' '}
                          {addr.postalCode || ''}
                        </div>
                      </div>

                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => openEditAddress(addr)}
                        >
                          Düzenle
                        </button>
                        {addr.type !== 'billing' && !addr.isDefaultShipping && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={addressBusyId === `def-${addr.id}-shipping`}
                            onClick={() => handleSetDefaultAddress(addr.id, 'shipping')}
                          >
                            Teslimat Yap
                          </button>
                        )}
                        {addr.type !== 'shipping' && !addr.isDefaultBilling && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={addressBusyId === `def-${addr.id}-billing`}
                            onClick={() => handleSetDefaultAddress(addr.id, 'billing')}
                          >
                            Fatura Yap
                          </button>
                        )}
                        <button
                          type="button"
                          className="danger"
                          disabled={addressBusyId === `del-${addr.id}`}
                          onClick={() => handleDeleteAddress(addr.id)}
                        >
                          Sil
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ───────────── 4. SİPARİŞLERİM ───────────── */}
          {tab === 'orders' && (
            <div className="panel stack">
              <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>Siparişlerim</h2>
                <Link href="/orders" className="chip">
                  Tam Liste Sayfası →
                </Link>
              </div>

              {ordersLoading ? (
                <p className="muted">Siparişler yükleniyor…</p>
              ) : ordersError ? (
                <div className="stack" style={{ gap: 8 }}>
                  <p className="error" style={{ margin: 0 }}>{ordersError}</p>
                  <div>
                    <button type="button" onClick={loadOrders}>Tekrar Dene</button>
                  </div>
                </div>
              ) : ordersData.orders.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>Henüz siparişiniz bulunmuyor.</p>
              ) : (
                <div className="stack">
                  {ordersData.orders.map((o) => {
                    const lines = ordersData.items.filter(
                      (i) => String(typeof i.order === 'object' ? i.order?.id : i.order) === String(o.id),
                    )
                    return (
                      <div
                        key={o.id}
                        style={{
                          padding: 14,
                          borderRadius: 10,
                          border: '1px solid #e2e8f0',
                          background: '#ffffff',
                          color: '#0f172a',
                          display: 'grid',
                          gap: 10,
                        }}
                      >
                        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <div>
                            <strong>{o.orderNumber}</strong>{' '}
                            <span className="tag">{ORDER_STATUS[o.status] ?? o.status}</span>
                          </div>
                          <strong>{formatTRY(o.finalAmount)}</strong>
                        </div>
                        <div className="muted" style={{ fontSize: 13 }}>
                          {new Date(o.createdAt).toLocaleString('tr-TR')}
                        </div>

                        <div className="stack" style={{ gap: 6 }}>
                          {lines.map((i) => {
                            const sellerId = String(typeof i.seller === 'object' ? i.seller?.id : i.seller)
                            const sh = ordersData.shipments.find(
                              (s) => String(s.seller) === sellerId && String(s.order) === String(o.id),
                            )
                            const rf = ordersData.refunds.find(
                              (r) => String(r.orderItem) === String(i.id),
                            )
                            return (
                              <Link
                                key={i.id}
                                href={`/orders/${i.id}`}
                                style={{
                                  padding: '10px 12px',
                                  borderRadius: 8,
                                  border: '1px solid #e2e8f0',
                                  background: '#f8fafc',
                                  color: '#0f172a',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  flexWrap: 'wrap',
                                  gap: 8,
                                  textDecoration: 'none',
                                }}
                              >
                                <div style={{ fontSize: 14 }}>
                                  <strong>{i.variant?.product?.name ?? 'Ürün'}</strong> × {i.quantity}{' '}
                                  <span className="muted">({formatTRY(i.unitPrice)})</span>
                                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                                    <span className="tag">{ITEM_STATUS[i.itemStatus] ?? i.itemStatus}</span>
                                    {sh?.carrier && sh?.trackingNumber && (
                                      <> · {sh.carrier} #{sh.trackingNumber}</>
                                    )}
                                    {rf && (
                                      <> · İade: {REFUND_STATUS[rf.status] ?? rf.status}</>
                                    )}
                                  </div>
                                </div>
                                <span style={{ fontSize: 13, fontWeight: 600, color: '#ea580c' }}>
                                  Detay / Kargo / İade →
                                </span>
                              </Link>
                            )
                          })}
                        </div>

                        {o.status === 'pending_payment' && (
                          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              disabled={orderBusyKey === `pay-${o.id}`}
                              onClick={() =>
                                handleOrderAction(
                                  `pay-${o.id}`,
                                  () =>
                                    api('/orders/confirm-payment', {
                                      method: 'POST',
                                      body: JSON.stringify({ orderId: o.id }),
                                    }),
                                  'Ödeme onaylandı!',
                                )
                              }
                            >
                              {orderBusyKey === `pay-${o.id}` ? 'Onaylanıyor…' : 'Ödemeyi Tamamla (Test)'}
                            </button>
                            <button
                              type="button"
                              className="danger"
                              disabled={orderBusyKey === `cancel-${o.id}`}
                              onClick={() =>
                                confirm('Sipariş iptal edilsin mi?') &&
                                handleOrderAction(
                                  `cancel-${o.id}`,
                                  () => api(`/orders/${o.id}/cancel`, { method: 'POST' }),
                                  'Sipariş iptal edildi.',
                                )
                              }
                            >
                              İptal Et
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* ───────────── 5. ŞİFRE VE GÜVENLİK ───────────── */}
          {tab === 'security' && (
            <>
              <form className="panel stack" onSubmit={handleChangePassword}>
                <h2 style={{ margin: 0, fontSize: 18 }}>Şifre Değiştir</h2>
                <div className="stack" style={{ gap: 10, maxWidth: 420 }}>
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Mevcut Şifre *</label>
                    <input
                      type="password"
                      required
                      value={pwdForm.currentPassword}
                      onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
                    />
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Yeni Şifre (en az 8 karakter) *</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={pwdForm.newPassword}
                      onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
                    />
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>Yeni Şifre (Tekrar) *</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={pwdForm.confirmPassword}
                      onChange={(e) => setPwdForm({ ...pwdForm, confirmPassword: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <button type="submit" disabled={savingPwd}>
                    {savingPwd ? 'Güncelleniyor…' : 'Şifreyi Güncelle'}
                  </button>
                </div>
              </form>

              <div className="panel stack">
                <h3 style={{ margin: 0 }}>Oturum Yönetimi</h3>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  <strong>{u.email}</strong> hesabından güvenli şekilde çıkış yapabilirsiniz.
                </p>
                <div>
                  <button
                    type="button"
                    className="danger"
                    disabled={loggingOut}
                    onClick={handleLogout}
                  >
                    {loggingOut ? 'Çıkış yapılıyor…' : 'Güvenli Çıkış Yap'}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ───────────── 6. SATICI OL / SATICI PANELİM ───────────── */}
          {tab === 'seller' && (
            <div className="stack">
              {isApprovedSeller ? (
                <div className="panel stack">
                  <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <h2 style={{ margin: 0, fontSize: 18 }}>Satıcı Panelim</h2>
                    <span className="tag">Onaylı Mağaza</span>
                  </div>
                  <div className="account-form-grid" style={{ fontSize: 14 }}>
                    <div>
                      <div className="muted" style={{ fontSize: 12 }}>Mağaza Adı</div>
                      <strong>{sellerStore.storeName}</strong>
                    </div>
                    <div>
                      <div className="muted" style={{ fontSize: 12 }}>Komisyon Oranı</div>
                      <strong>%{sellerStore.commissionRate ?? 10}</strong>
                    </div>
                    <div>
                      <div className="muted" style={{ fontSize: 12 }}>İletişim</div>
                      <strong>{sellerStore.contactEmail || u.email}</strong>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <Link href="/seller" className="btn">
                      Satıcı Paneline Git
                    </Link>
                    <Link href="/seller/orders" className="chip">
                      Gelen Siparişlerim
                    </Link>
                  </div>
                </div>
              ) : isSuspendedSeller ? (
                <div
                  className="panel stack"
                  style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}
                >
                  <h2 style={{ margin: 0, fontSize: 18, color: '#991b1b' }}>Mağazanız Askıya Alındı</h2>
                  <p style={{ margin: 0, fontSize: 14 }}>
                    Detaylı bilgi ve yeniden aktivasyon için destek merkeziyle iletişime geçebilirsiniz.
                  </p>
                  <div>
                    <Link href="/help" className="btn">
                      Destek Merkezi
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  {application && (() => {
                    const st = APP_STATUS[application.status] ?? APP_STATUS.pending
                    return (
                      <div
                        className="panel stack"
                        style={{
                          background: st.bg,
                          border: `1px solid ${st.border}`,
                          color: st.color,
                        }}
                      >
                        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <div>
                            <h2 style={{ margin: 0, fontSize: 18, color: st.color }}>
                              Başvuru Durumu: {st.label}
                            </h2>
                            <div style={{ fontSize: 13, marginTop: 4 }}>
                              Başvuru No: <strong>{application.applicationNumber}</strong> ·{' '}
                              {new Date(application.createdAt).toLocaleString('tr-TR')}
                            </div>
                          </div>
                          <span className="tag">{st.label}</span>
                        </div>

                        <div className="account-form-grid" style={{ fontSize: 14 }}>
                          <div>
                            <div style={{ fontSize: 12, opacity: 0.8 }}>Mağaza Adı</div>
                            <strong>{application.storeName}</strong>
                          </div>
                          <div>
                            <div style={{ fontSize: 12, opacity: 0.8 }}>İletişim</div>
                            <strong>{application.email} · {application.phone}</strong>
                          </div>
                          <div>
                            <div style={{ fontSize: 12, opacity: 0.8 }}>Kategoriler</div>
                            <strong>
                              {Array.isArray(application.categories)
                                ? application.categories.map(catLabel).join(', ')
                                : '-'}
                            </strong>
                          </div>
                          */}

                          <div>
                            <div style={{ fontSize: 12, opacity: 0.8 }}>Kategoriler</div>
                            <strong>
                              {[
                                ...(Array.isArray(application.categories)
                                  ? application.categories.map(catLabel)
                                  : []),
                                ...(Array.isArray(application.customCategories)
                                  ? application.customCategories.map((x: any) => `${String(x)} (Yeni)`)
                                  : []),
                              ].join(', ') || '-'}
                            </strong>
                          </div>
                        </div>

                        <div style={{ fontSize: 13 }}>
                          <strong>Açıklama:</strong> {application.description}
                        </div>

                        {application.status === 'pending' && (
                          <p style={{ margin: 0, fontSize: 13 }}>
                            Başvurunuz admin ekibimiz tarafından incelenmektedir. Bekleyen bir başvurunuz
                            varken yeni başvuru oluşturamazsınız.
                          </p>
                        )}

                        {application.status === 'rejected' && (
                          <>
                            <div
                              style={{
                                padding: 10,
                                borderRadius: 8,
                                background: '#ffffff',
                                border: '1px solid #fecaca',
                                fontSize: 14,
                                color: '#991b1b',
                              }}
                            >
                              <strong>Ret Gerekçesi:</strong>{' '}
                              {application.rejectionReason || 'Belirtilmedi.'}
                            </div>
                            {!showSellerForm && (
                              <div>
                                <button
                                  type="button"
                                  onClick={() => openSellerForm(application)}
                                >
                                  Yeniden Başvur
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })()}

                  {!hasPendingApp && !showSellerForm && !application && renderSellerBanner()}

                  {!hasPendingApp && showSellerForm && (
                    <form className="panel stack" onSubmit={handleSubmitApplication}>
                      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <h2 style={{ margin: 0, fontSize: 18 }}>Satıcı Başvuru Formu</h2>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setShowSellerForm(false)}
                        >
                          Kapat
                        </button>
                      </div>

                      <div className="stack" style={{ gap: 6 }}>
                        <strong style={{ fontSize: 14 }}>1. Satıcı Bilgileri</strong>
                        <div className="account-form-grid">
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>Mağaza Adı *</label>
                            <input
                              required
                              placeholder="Örn. Anadolu Tasarım"
                              value={appForm.storeName}
                              onChange={(e) => setAppForm({ ...appForm, storeName: e.target.value })}
                            />
                          </div>
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>
                              Başvuru Sahibi Ad Soyad *
                            </label>
                            <input
                              required
                              value={appForm.fullName}
                              onChange={(e) => setAppForm({ ...appForm, fullName: e.target.value })}
                            />
                          </div>
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>
                              İletişim E-posta *
                            </label>
                            <input
                              type="email"
                              required
                              value={appForm.email}
                              onChange={(e) => setAppForm({ ...appForm, email: e.target.value })}
                            />
                          </div>
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>Telefon *</label>
                            <input
                              required
                              placeholder="05XX XXX XX XX"
                              value={appForm.phone}
                              onChange={(e) => setAppForm({ ...appForm, phone: e.target.value })}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="stack" style={{ gap: 8 }}>
                        <strong style={{ fontSize: 14 }}>
                          2. Satış Kategorileri (birden fazla seçebilirsiniz) *
                        </strong>
                        {categories.length === 0 ? (
                          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                            Kategoriler yükleniyor veya henüz kategori tanımlanmamış.
                          </p>
                        ) : (
                          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                            {categories.map((cat) => {
                              const cid = String(cat.id)
                              const selected = appForm.categories.includes(cid)
                              return (
                                <button
                                  key={cid}
                                  type="button"
                                  onClick={() => toggleCategory(cid)}
                                  style={{
                                    padding: '7px 12px',
                                    borderRadius: 999,
                                    fontSize: 13,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    border: `1px solid ${selected ? '#ea580c' : '#cbd5e1'}`,
                                    background: selected ? '#fff7ed' : '#ffffff',
                                    color: selected ? '#9a3412' : '#334155',
                                  }}
                                >
                                  {selected ? '✓ ' : ''}
                                  {catLabel(cat)}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                      
                      <div className="stack" style={{ gap: 4 }}>
                        <strong style={{ fontSize: 14 }}>3. Başvuru Açıklaması *</strong>
                        <textarea
                          required
                          rows={4}
                          placeholder="Ne tür ürünler satacağınızı, mağazanızın içeriğini ve satış alanınızı kısaca açıklayın..."
                          value={appForm.description}
                          onChange={(e) => setAppForm({ ...appForm, description: e.target.value })}
                        />
                      </div>

                      <div className="stack" style={{ gap: 6 }}>
                        <strong style={{ fontSize: 14 }}>4. İşletme Bilgileri (opsiyonel alanlar sonradan güncellenebilir)</strong>
                        <div className="account-form-grid">
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>İşletme Türü</label>
                            <select
                              value={appForm.businessType}
                              onChange={(e) =>
                                setAppForm({
                                  ...appForm,
                                  businessType: e.target.value as 'individual' | 'company',
                                })
                              }
                            >
                              <option value="individual">Bireysel / Şahıs</option>
                              <option value="company">Kurumsal / Şirket</option>
                            </select>
                          </div>
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>
                              İşletme / Şirket Adı {appForm.businessType === 'company' ? '*' : '(Opsiyonel)'}
                            </label>
                            <input
                              required={appForm.businessType === 'company'}
                              value={appForm.businessName}
                              onChange={(e) =>
                                setAppForm({ ...appForm, businessName: e.target.value })
                              }
                            />
                          </div>
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>
                              Vergi No / VKN (Opsiyonel)
                            </label>
                            <input
                              value={appForm.taxId}
                              onChange={(e) => setAppForm({ ...appForm, taxId: e.target.value })}
                            />
                          </div>
                          <div className="stack" style={{ gap: 4 }}>
                            <label style={{ fontSize: 13, fontWeight: 600 }}>IBAN (Opsiyonel)</label>
                            <input
                              placeholder="TR..."
                              value={appForm.payoutIban}
                              onChange={(e) => setAppForm({ ...appForm, payoutIban: e.target.value })}
                            />
                          </div>
                        </div>
                        <div className="stack" style={{ gap: 4 }}>
                          <label style={{ fontSize: 13, fontWeight: 600 }}>
                            İşletme Adresi (Opsiyonel)
                          </label>
                          <textarea
                            rows={2}
                            value={appForm.businessAddress}
                            onChange={(e) =>
                              setAppForm({ ...appForm, businessAddress: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      <div>
                        <button type="submit" disabled={submittingApp}>
                          {submittingApp ? 'Gönderiliyor…' : 'Başvuruyu Gönder'}
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}