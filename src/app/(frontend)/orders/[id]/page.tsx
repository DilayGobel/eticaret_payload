'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/components/Providers'
import { api } from '@/lib/api'
import { formatTRY } from '@/lib/money'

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

const REFUND_REASONS: Record<string, string> = {
  damaged_product: 'Hasarlı ürün',
  wrong_item: 'Yanlış ürün',
  size_exchange: 'Beden/ürün değişimi',
  not_as_described: 'Açıklamaya uygun değil',
}

const REFUND_STATUS: Record<string, string> = {
  pending_review: 'İnceleniyor',
  approved: 'Onaylandı',
  rejected: 'Reddedildi',
  refunded: 'İade Edildi',
}

const TRACKING_STEPS = [
  { key: 'preparing', label: 'Hazırlanıyor' },
  { key: 'in_transit', label: 'Kargoda' },
  { key: 'out_for_delivery', label: 'Dağıtımda' },
  { key: 'delivered', label: 'Teslim Edildi' },
]

function getStepIndex(shipmentStatus?: string, itemStatus?: string) {
  if (itemStatus === 'delivered' || shipmentStatus === 'delivered') return 3
  if (shipmentStatus === 'out_for_delivery') return 2
  if (shipmentStatus === 'in_transit' || itemStatus === 'shipped') return 1
  if (itemStatus === 'preparing') return 0
  return -1
}

export default function OrderItemDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { user, loading: authLoading } = useAuth()
  const [data, setData] = useState<{
    order: any
    item: any
    shipment: any
    refund: any
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [deliveryCodeInput, setDeliveryCodeInput] = useState('')
  const [reason, setReason] = useState('damaged_product')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!id) {
      setLoading(false)
      return
    }
    try {
      const res = await api(`/orders/item/${id}`)
      setData(res)
      setError('')
    } catch (e: any) {
      setError(e.message || 'Sipariş ayrıntısı yüklenemedi.')
    } finally {
      setLoading(false)
    }
  }, [id])

  // 1) İlk yükleme (sayfa açıldığında veriyi çeker)
  useEffect(() => {
    if (user) {
      load()
    } else if (!authLoading) {
      setLoading(false)
    }
  }, [user, authLoading, load])

  // 2) Kargoda iken 2 dakika dolunca otomatik yenileme
  useEffect(() => {
    const sh = data?.shipment
    if (sh?.status !== 'in_transit') return

    const history = Array.isArray(sh.trackingHistory) ? sh.trackingHistory : []
    const shipEntry = [...history]
      .reverse()
      .find((h: any) => h?.status === 'in_transit' && h?.timestamp)
    const shippedAt = new Date(shipEntry?.timestamp || sh.updatedAt).getTime()
    if (Number.isNaN(shippedAt)) return

    const remaining = shippedAt + 2 * 60 * 1000 - Date.now()
    const timer = setTimeout(() => {
      load()
    }, Math.max(remaining + 1000, 5000))

    return () => clearTimeout(timer)
  }, [data?.shipment, load])

  const act = async (key: string, fn: () => Promise<any>, okText: string) => {
    setMsg(null)
    setBusy(key)
    try {
      await fn()
      setMsg({ ok: true, text: okText })
      await load()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || 'İşlem başarısız oldu.' })
    } finally {
      setBusy(null)
    }
  }

  if (authLoading || loading) return <p className="muted">Yükleniyor…</p>

  if (!user) {
    return (
      <div className="panel stack">
        <p>Sipariş ayrıntılarını görmek için giriş yapmalısın.</p>
        <Link className="btn" href="/login">Giriş Yap</Link>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="panel stack">
        <p className="error">{error || 'Kayıt bulunamadı.'}</p>
        <Link href="/orders" className="muted">← Siparişlerime dön</Link>
      </div>
    )
  }

  const { order, item, shipment, refund } = data
  const product = item.variant?.product
  const addr = order.shippingAddress || {}
  const stepIdx = getStepIndex(shipment?.status, item.itemStatus)
  const isCancelledOrRefunded = ['cancelled', 'refunded'].includes(item.itemStatus)
  const isDelivered = item.itemStatus === 'delivered' || shipment?.status === 'delivered'
  const history = Array.isArray(shipment?.trackingHistory) ? shipment.trackingHistory : []

  const optionText = item.variant?.options
    ? Object.entries(item.variant.options)
        .map(([k, val]) => `${k.charAt(0).toUpperCase() + k.slice(1)}: ${String(val).split(',')[0].trim()}`)
        .join(' / ')
    : ''

  return (
    <div className="stack">
      <div className="row between" style={{ alignItems: 'center' }}>
        <Link href="/orders" className="muted" style={{ fontSize: 13 }}>
          ← Siparişlerime dön
        </Link>
        <span className="tag">{ITEM_STATUS[item.itemStatus] ?? item.itemStatus}</span>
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

      {/* 1. Ürün Ayrıntıları */}
      <div className="panel stack">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <div className="muted" style={{ fontSize: 13 }}>
              Sipariş No: <strong>{order.orderNumber}</strong> ·{' '}
              <span className="tag">{ORDER_STATUS[order.status] ?? order.status}</span>
            </div>
            <h2 style={{ margin: '6px 0 0' }}>{product?.name ?? 'Ürün'}</h2>
          </div>
          {product?.slug && (
            <Link href={`/products/${product.slug}`} className="chip">
              Ürün Sayfasına Git →
            </Link>
          )}
        </div>

        <div className="row" style={{ gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          {item.imageUrl && (
            <img
              src={item.imageUrl}
              alt={product?.name ?? 'Ürün'}
              style={{
                width: 84,
                height: 84,
                objectFit: 'contain',
                borderRadius: 8,
                background: '#fff',
                padding: 4,
                border: '1px solid #e2e8f0',
              }}
            />
          )}

          <div className="stack" style={{ gap: 4, flex: 1 }}>
            {optionText && (
              <div className="muted" style={{ fontSize: 14 }}>
                Seçenek: <strong>{optionText}</strong>
              </div>
            )}
            {item.variant?.sku && (
              <div className="muted" style={{ fontSize: 13 }}>
                SKU: {item.variant.sku}
              </div>
            )}
            <div style={{ fontSize: 14 }}>
              Adet: <strong>{item.quantity}</strong> · Birim Fiyat:{' '}
              <strong>{formatTRY(item.unitPrice)}</strong> · Toplam:{' '}
              <strong>{formatTRY(item.unitPrice * item.quantity)}</strong>
            </div>
            <div className="muted" style={{ fontSize: 13 }}>
              Sipariş Tarihi: {new Date(order.createdAt).toLocaleString('tr-TR')}
            </div>
          </div>
        </div>

        {addr.fullName && (
          <div
            style={{
              padding: 10,
              borderRadius: 8,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: 13,
              color: '#334155',
            }}
          >
            <strong>Teslimat Adresi:</strong> {addr.fullName} ({addr.phone}) — {addr.addressLine},{' '}
            {addr.district}/{addr.city} {addr.postalCode}
          </div>
        )}
      </div>

      {/* 2. Kargo Takibi */}
      <div className="panel stack">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h3 style={{ margin: 0 }}>Kargo Takibi</h3>
          {shipment?.carrier && shipment?.trackingNumber && (
            <span className="tag">
              {shipment.carrier} · #{shipment.trackingNumber}
            </span>
          )}
        </div>

        {order.status === 'pending_payment' ? (
          <p className="muted" style={{ margin: 0 }}>
            Ödeme tamamlandıktan sonra kargo süreci başlatılacaktır.
          </p>
        ) : isCancelledOrRefunded ? (
          <p className="muted" style={{ margin: 0 }}>
            Bu ürün {item.itemStatus === 'cancelled' ? 'iptal edildi' : 'iade edildi'}.
          </p>
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: 8,
                paddingTop: 4,
              }}
            >
              {TRACKING_STEPS.map((st, idx) => {
                const done = idx <= stepIdx
                return (
                  <div key={st.key} style={{ display: 'grid', gap: 4 }}>
                    <div
                      style={{
                        height: 7,
                        borderRadius: 999,
                        background: done ? '#ea580c' : '#e2e8f0',
                      }}
                    />
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: done ? 600 : 400,
                        color: done ? '#0f172a' : '#64748b',
                      }}
                    >
                      {idx + 1}. {st.label}
                    </span>
                  </div>
                )
              })}
            </div>

            {shipment?.deliveryCode && !isDelivered && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: '#fff7ed',
                  border: '1px solid #fed7aa',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#9a3412' }}>
                    Kargo Teslim Kodu:
                  </span>
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontSize: 17,
                      fontWeight: 800,
                      letterSpacing: 3,
                      padding: '3px 10px',
                      borderRadius: 6,
                      background: '#ffffff',
                      border: '1px solid #fdba74',
                      color: '#ea580c',
                    }}
                  >
                    {shipment.deliveryCode}
                  </span>
                </div>

                <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                  <input
                    placeholder="Teslim kodu"
                    maxLength={6}
                    value={deliveryCodeInput}
                    onChange={(e) => setDeliveryCodeInput(e.target.value.replace(/\D/g, ''))}
                    style={{ width: 130 }}
                  />
                  <button
                    type="button"
                    disabled={busy === 'deliver' || deliveryCodeInput.length < 6}
                    onClick={() =>
                      act(
                        'deliver',
                        () =>
                          api('/shipments/simulate', {
                            method: 'POST',
                            body: JSON.stringify({
                              shipmentId: shipment.id,
                              action: 'deliver',
                              deliveryCode: deliveryCodeInput,
                            }),
                          }),
                        'Teslimat kodu doğrulandı, ürün teslim alındı.',
                      )
                    }
                  >
                    {busy === 'deliver' ? 'Doğrulanıyor…' : 'Teslim Al'}
                  </button>
                </div>
              </div>
            )}

            {history.length > 0 && (
              <div style={{ fontSize: 13, color: '#475569', display: 'grid', gap: 4 }}>
                {history.map((h: any, hIdx: number) => (
                  <div key={hIdx}>
                    • <strong>{h.label}</strong>{' '}
                    <span className="muted">
                      ({new Date(h.timestamp).toLocaleString('tr-TR')})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* 3. İade Seçeneği (Yalnızca teslim edildiyse veya mevcut iade kaydı varsa gösterilir) */}
      {(refund || isDelivered) && (
        <div className="panel stack">
          <h3 style={{ margin: 0 }}>İade Seçeneği</h3>

          {refund ? (
            <div className="stack" style={{ gap: 6, fontSize: 14 }}>
              <div>
                İade Durumu:{' '}
                <span className="tag">{REFUND_STATUS[refund.status] ?? refund.status}</span>
              </div>
              <div className="muted">
                İade Nedeni: <strong>{REFUND_REASONS[refund.reason] ?? refund.reason}</strong>
              </div>
              {refund.description && (
                <div className="muted">
                  Açıklama: <strong>{refund.description}</strong>
                </div>
              )}
              <div className="muted">
                İade Tutarı: <strong>{formatTRY(refund.refundAmount)}</strong>
              </div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Ürününüz teslim edildi. İade nedenini seçip açıklama yazarak iade talebi oluşturabilirsiniz.
              </p>

              <div className="stack" style={{ gap: 6 }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>İade Nedeni</label>
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  style={{ maxWidth: 320 }}
                >
                  {Object.entries(REFUND_REASONS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div className="stack" style={{ gap: 6 }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>
                  Açıklama <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="İade talebinizle ilgili açıklamayı detaylıca yazın..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div>
                <button
                  type="button"
                  disabled={busy === 'refund' || !description.trim()}
                  onClick={() => {
                    if (!description.trim()) {
                      setMsg({ ok: false, text: 'Lütfen iade talebi için açıklama yazın.' })
                      return
                    }
                    act(
                      'refund',
                      () =>
                        api('/refund-requests', {
                          method: 'POST',
                          body: JSON.stringify({
                            orderItem: item.id,
                            reason,
                            description: description.trim(),
                          }),
                        }),
                      'İade talebiniz oluşturuldu ve müşteri hizmetlerine iletildi.',
                    )
                  }}
                >
                  {busy === 'refund' ? 'Gönderiliyor…' : 'İade Talebi Oluştur'}
                </button>
              </div>

              <div>
                <Link href="/help" className="muted" style={{ fontSize: 13, textDecoration: 'underline' }}>
                  Eksik veya yanlış ürün bildirimi için Destek Merkezi'ne yaz →
                </Link>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}