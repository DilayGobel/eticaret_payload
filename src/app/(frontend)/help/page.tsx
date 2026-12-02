'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/components/Providers'
import { api } from '@/lib/api'

const STATUS_LABEL: Record<string, string> = {
  open: 'Açık',
  in_progress: 'İnceleniyor',
  resolved: 'Çözüldü',
  closed: 'Kapatıldı',
}

const ITEM_STATUS_TEXT: Record<string, string> = {
  pending: 'Yola Çıkmadı',
  paid: 'Yola Çıkmadı',
  preparing: 'Hazırlanıyor (Yola Çıkmadı)',
  shipped: 'Kargoda (Yolda)',
  delivered: 'Teslim Edildi',
  cancelled: 'İptal Edildi',
  refunded: 'İade Edildi',
}

const POST_DELIVERY_SUBJECTS = [
  'İade',
  'Eksik Ürün Gelimi Bildirimi',
  'Yanlış Ürün Gelimi Bildirimi',
]

const PRE_SHIPMENT_SUBJECTS = [
  'Değişiklik',
  'Adres Değişikliği',
  'Siparişi İptal',
]

const REFUND_REASONS = [
  { value: 'not_as_described', label: 'Açıklamaya Uygun Değil / Vazgeçtim' },
  { value: 'damaged_product', label: 'Hasarlı Ürün' },
  { value: 'wrong_item', label: 'Yanlış Ürün' },
  { value: 'size_exchange', label: 'Beden / Seçenek Değişimi' },
]

const SELLER_TOPICS = [
  'Mağaza Onayı / Başvuru',
  'Ürün Yayını & Varyant',
  'Sipariş & Kargo Süreci',
  'Hakediş & Ödeme',
]

type PurchasedItemOption = {
  itemId: string
  orderId: string
  itemStatus: string
  label: string
}

export default function HelpCenterPage() {
  const { user, loading: authLoading } = useAuth()
  const router = useRouter()
  const [tickets, setTickets] = useState<any[]>([])
  const [purchasedItems, setPurchasedItems] = useState<PurchasedItemOption[]>([])
  const [itemsLoading, setItemsLoading] = useState(false)
  const [selectedItemId, setSelectedItemId] = useState('')
  const [subject, setSubject] = useState('')
  const [refundReason, setRefundReason] = useState('not_as_described')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isSeller = user?.role === 'seller'
  const isCustomer = user?.role === 'customer'

  const load = useCallback(async () => {
    if (!user || (!isCustomer && !isSeller)) return

    if (isCustomer) setItemsLoading(true)
    try {
      const reqs: Promise<any>[] = [
        api(`/tickets?where[customer][equals]=${user.id}&sort=-updatedAt&limit=100&depth=1`),
      ]
      if (isCustomer) {
        reqs.push(api(`/orders?where[customer][equals]=${user.id}&sort=-createdAt&limit=50&depth=0`))
      }

      const [tRes, oRes] = await Promise.all(reqs)
      setTickets(tRes.docs ?? [])

      if (isCustomer && oRes) {
        const orderDocs = oRes.docs ?? []
        if (orderDocs.length === 0) {
          setPurchasedItems([])
          return
        }

        const orderMap = new Map<string, any>(orderDocs.map((o: any) => [String(o.id), o]))
        const orderIds = [...orderMap.keys()]
        const itemsRes = await api(
          `/order-items?where[order][in]=${orderIds.join(',')}&sort=-createdAt&limit=200&depth=2`,
        )

        const options: PurchasedItemOption[] = (itemsRes.docs ?? []).map((item: any) => {
          const oid = String(typeof item.order === 'object' ? item.order?.id : item.order)
          const ord = orderMap.get(oid)
          const variant = typeof item.variant === 'object' ? item.variant : null
          const product = typeof variant?.product === 'object' ? variant.product : null
          const productName = product?.name || variant?.sku || 'Ürün'
          const optValues = variant?.options
            ? Object.values(variant.options)
                .map((v) => String(v ?? '').trim())
                .filter(Boolean)
                .join(', ')
            : ''
          const status = String(item.itemStatus || 'pending')
          const statusLabel = ITEM_STATUS_TEXT[status] ? ` [${ITEM_STATUS_TEXT[status]}]` : ''
          const orderNo = ord?.orderNumber ? ` — ${ord.orderNumber}` : ''

          return {
            itemId: String(item.id),
            orderId: oid,
            itemStatus: status,
            label: `${productName}${optValues ? ` (${optValues})` : ''}${orderNo}${statusLabel}`,
          }
        })

        setPurchasedItems(options)
      }
    } finally {
      if (isCustomer) setItemsLoading(false)
    }
  }, [user, isCustomer, isSeller])

  useEffect(() => {
    load()
  }, [load])

  if (authLoading) return <p className="muted">Yükleniyor…</p>

  if (!user) {
    return (
      <div className="panel stack">
        <p>Destek talebi oluşturmak için giriş yapmalısın.</p>
        <Link className="btn" href="/login">Giriş Yap</Link>
      </div>
    )
  }

  if (user.role === 'support' || user.role === 'admin') {
    return (
      <div className="panel stack">
        <p>Personel destek yönetim paneline geçebilirsin.</p>
        <Link className="btn" href="/support">Destek Paneline Git</Link>
      </div>
    )
  }

  const selectedProduct = isCustomer
    ? purchasedItems.find((p) => p.itemId === selectedItemId)
    : undefined

  const isDelivered = selectedProduct?.itemStatus === 'delivered'
  const isInTransit = selectedProduct?.itemStatus === 'shipped'
  const isClosedItem =
    selectedProduct?.itemStatus === 'cancelled' || selectedProduct?.itemStatus === 'refunded'
  const isPreShipment = Boolean(selectedProduct && !isDelivered && !isInTransit && !isClosedItem)

  const availableCustomerSubjects = isDelivered
    ? POST_DELIVERY_SUBJECTS
    : isPreShipment
      ? PRE_SHIPMENT_SUBJECTS
      : []

  const handleSelectProduct = (itemId: string) => {
    setSelectedItemId(itemId)
    setSubject('')
    setError('')
  }

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subject.trim() || !message.trim() || busy) return

    if (isCustomer && (!selectedProduct || availableCustomerSubjects.length === 0)) {
      setError('Lütfen uygun bir ürün ve talep konusu seçin.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const created = await api('/tickets', {
        method: 'POST',
        body: JSON.stringify({
          subject: subject.trim(),
          ...(selectedProduct ? { relatedOrder: selectedProduct.orderId } : {}),
        }),
      })
      const ticketId = created.doc.id

      // "İade" seçildiyse müşteri hizmetleri İade Talepleri (/support/refunds) paneline de otomatik düşür
      if (isCustomer && selectedProduct && subject === 'İade') {
        await api('/refund-requests', {
          method: 'POST',
          body: JSON.stringify({
            orderItem: selectedProduct.itemId,
            reason: refundReason,
          }),
        }).catch(() => null)
      }

      const fullMessage = selectedProduct
        ? `İlgili Ürün: ${selectedProduct.label}\nTalep Türü: ${subject}\n\n${message.trim()}`
        : message.trim()

      await api('/ticket-messages', {
        method: 'POST',
        body: JSON.stringify({
          ticket: ticketId,
          message: fullMessage,
        }),
      })
      router.push(`/help/${ticketId}`)
    } catch (err: any) {
      setError(err.message || 'Talep oluşturulamadı.')
      setBusy(false)
    }
  }

  const customerHasNoProducts = isCustomer && !itemsLoading && purchasedItems.length === 0
  const customerCanSubmit = Boolean(
    selectedProduct && availableCustomerSubjects.length > 0 && subject && message.trim(),
  )

  return (
    <div className="stack">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 style={{ margin: 0 }}>{isSeller ? 'Satıcı Destek Merkezi' : 'Müşteri Destek Merkezi'}</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>
            {isSeller
              ? 'Mağazanız, ürünleriniz, kargo veya hakediş işlemlerinizle ilgili taleplerinizi buradan iletebilirsiniz.'
              : 'İşlem yapmak istediğiniz ürünü seçin; teslimat durumuna göre uygun talep seçenekleri otomatik açılır.'}
          </p>
        </div>
        {isSeller && (
          <Link href="/seller" className="chip">
            ← Mağaza Paneline Dön
          </Link>
        )}
      </div>

      {/* Yeni Destek Talebi Formu */}
      <form onSubmit={createTicket} className="panel stack" style={{ gap: 12 }}>
        <h3 style={{ margin: 0 }}>Yeni Destek Talebi Oluştur</h3>

        {isSeller && (
          <>
            <div className="chips" style={{ margin: 0 }}>
              {SELLER_TOPICS.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  className="chip"
                  onClick={() => setSubject(topic)}
                  style={{ cursor: 'pointer' }}
                >
                  {topic}
                </button>
              ))}
            </div>
            <input
              placeholder="Konu (örn. Ürün onayı veya hakediş hakkında)"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
            />
          </>
        )}

        {isCustomer && (
          <>
            {/* 1. Adım: Ürün Seçimi */}
            <div className="stack" style={{ gap: 6 }}>
              <label style={{ fontSize: 13, fontWeight: 600 }}>
                1. İlgili Ürün <span style={{ color: '#ef4444' }}>*</span>
              </label>
              <select
                value={selectedItemId}
                onChange={(e) => handleSelectProduct(e.target.value)}
                required
                disabled={itemsLoading || purchasedItems.length === 0}
              >
                <option value="">
                  {itemsLoading
                    ? 'Sipariş ettiğiniz ürünler yükleniyor…'
                    : purchasedItems.length === 0
                      ? 'Sipariş geçmişinizde ürün bulunmuyor'
                      : '— İlgili ürünü seçin (Zorunlu) —'}
                </option>
                {purchasedItems.map((item) => (
                  <option key={item.itemId} value={item.itemId}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Adım: Teslimat Durumuna Göre Konu Seçimi */}
            {selectedProduct && isInTransit && (
              <div
                style={{
                  padding: 12,
                  borderRadius: 8,
                  background: '#fff7ed',
                  border: '1px solid #fed7aa',
                  color: '#9a3412',
                  fontSize: 13,
                }}
              >
                Bu ürün şu an <strong>kargoda (yolda)</strong>. Yola çıktığı için iptal veya adres değişikliği
                yapılamaz; ürün teslim edildikten sonra <strong>İade</strong>,{' '}
                <strong>Eksik Ürün Gelimi Bildirimi</strong> veya{' '}
                <strong>Yanlış Ürün Gelimi Bildirimi</strong> oluşturabilirsiniz.
              </div>
            )}

            {selectedProduct && isClosedItem && (
              <div className="muted" style={{ fontSize: 13 }}>
                Bu ürün zaten iptal veya iade edilmiş durumda.
              </div>
            )}

            {selectedProduct && availableCustomerSubjects.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>
                  2. Talep Türü ({isDelivered ? 'Teslim Edildi' : 'Yola Çıkmadan Önce'}){' '}
                  <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  {availableCustomerSubjects.map((opt) => {
                    const active = subject === opt
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setSubject(opt)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: 8,
                          border: active ? '2px solid #ea580c' : '1px solid #cbd5e1',
                          background: active ? '#fff7ed' : '#ffffff',
                          color: active ? '#ea580c' : '#1e293b',
                          fontWeight: active ? 600 : 400,
                          cursor: 'pointer',
                        }}
                      >
                        {opt}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {subject === 'İade' && (
              <div className="stack" style={{ gap: 6 }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>İade Nedeni</label>
                <select value={refundReason} onChange={(e) => setRefundReason(e.target.value)}>
                  {REFUND_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}

        <textarea
          rows={4}
          placeholder={
            subject === 'Adres Değişikliği'
              ? 'Yeni teslimat adresinizi açıkça yazın...'
              : subject === 'Değişiklik'
                ? 'İstediğiniz renk, beden veya seçenek değişikliğini yazın...'
                : 'Talebinizle ilgili açıklamayı yazın...'
          }
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          disabled={customerHasNoProducts || (isCustomer && availableCustomerSubjects.length === 0)}
        />

        {error && <div className="error">{error}</div>}

        <button
          type="submit"
          className="btn"
          disabled={busy || (isCustomer ? !customerCanSubmit : !subject.trim() || !message.trim())}
          style={{ maxWidth: 220 }}
        >
          {busy ? 'Gönderiliyor…' : 'Talebi Gönder'}
        </button>
      </form>

      {/* Mevcut Talepler */}
      <div className="panel stack">
        <h3 style={{ margin: 0 }}>Taleplerim ({tickets.length})</h3>

        {tickets.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Henüz oluşturduğunuz bir destek talebi yok.</p>
        ) : (
          <div className="stack">
            {tickets.map((t) => {
              const order = typeof t.relatedOrder === 'object' ? t.relatedOrder : null
              return (
                <Link
                  key={t.id}
                  href={`/help/${t.id}`}
                  className="line"
                  style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
                >
                  <div>
                    <strong>{t.ticketNumber}</strong> — {t.subject}
                    <div className="muted" style={{ fontSize: 12 }}>
                      {order?.orderNumber ? `Sipariş: ${order.orderNumber} · ` : ''}
                      Son güncelleme: {new Date(t.updatedAt).toLocaleString('tr-TR')}
                    </div>
                  </div>
                  <span className="tag">{STATUS_LABEL[t.status] ?? t.status}</span>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}