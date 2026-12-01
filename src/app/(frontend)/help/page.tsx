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

const SELLER_TOPICS = [
  'Mağaza Onayı / Başvuru',
  'Ürün Yayını & Varyant',
  'Sipariş & Kargo Süreci',
  'Hakediş & Ödeme',
]

type PurchasedItemOption = {
  itemId: string
  orderId: string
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
          const orderNo = ord?.orderNumber ? ` — ${ord.orderNumber}` : ''
          const dateStr = ord?.createdAt ? ` (${new Date(ord.createdAt).toLocaleDateString('tr-TR')})` : ''

          return {
            itemId: String(item.id),
            orderId: oid,
            label: `${productName}${optValues ? ` (${optValues})` : ''}${orderNo}${dateStr}`,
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

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subject.trim() || !message.trim() || busy) return

    let selectedProduct: PurchasedItemOption | undefined
    if (isCustomer) {
      selectedProduct = purchasedItems.find((p) => p.itemId === selectedItemId)
      if (!selectedProduct) {
        setError('Lütfen destek talebi açmak istediğiniz ürünü seçin.')
        return
      }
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
      const fullMessage = selectedProduct
        ? `İlgili Ürün: ${selectedProduct.label}\n\n${message.trim()}`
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

  return (
    <div className="stack">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 style={{ margin: 0 }}>{isSeller ? 'Satıcı Destek Merkezi' : 'Müşteri Destek Merkezi'}</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>
            {isSeller
              ? 'Mağazanız, ürünleriniz, kargo veya hakediş işlemlerinizle ilgili taleplerinizi buradan iletebilirsiniz.'
              : 'Sipariş ettiğiniz ürünlerle ilgili sorularınızı veya taleplerinizi ürün seçerek iletebilirsiniz.'}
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
        )}

        {isCustomer && (
          <div className="stack" style={{ gap: 6 }}>
            <label style={{ fontSize: 13, fontWeight: 600 }}>
              İlgili Ürün <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(e.target.value)}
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
            {customerHasNoProducts && (
              <span className="muted" style={{ fontSize: 12 }}>
                Destek talebi oluşturabilmek için sipariş geçmişinizde en az bir ürün bulunmalıdır.
              </span>
            )}
          </div>
        )}

        <input
          placeholder={isSeller ? 'Konu (örn. Ürün onayı veya hakediş hakkında)' : 'Konu (örn. Kargo veya ürün hakkında)'}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          required
          disabled={customerHasNoProducts}
        />

        <textarea
          rows={4}
          placeholder="Talebinizi veya yaşadığınız sorunu detaylıca yazın..."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          disabled={customerHasNoProducts}
        />

        {error && <div className="error">{error}</div>}

        <button
          type="submit"
          className="btn"
          disabled={busy || customerHasNoProducts || (isCustomer && !selectedItemId)}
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