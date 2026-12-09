'use client'
import Link from 'next/link'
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
  if (shipmentStatus === 'label_created' || itemStatus === 'preparing') return 0
  return -1
}

export default function OrdersPage() {
  const { user, loading: authLoading } = useAuth()
  const [orders, setOrders] = useState<any[]>([])
  const [items, setItems] = useState<any[]>([])
  const [refunds, setRefunds] = useState<any[]>([])
  const [shipments, setShipments] = useState<any[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [reason, setReason] = useState('damaged_product')
  const [codeInputs, setCodeInputs] = useState<Record<string, string>>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    const o = await api('/orders?sort=-createdAt&depth=0&limit=50')
    setOrders(o.docs)
    if (o.docs.length === 0) return
    const ids = o.docs.map((x: any) => x.id).join(',')
    const [it, rf, sh] = await Promise.all([
      api(`/order-items?where[order][in]=${ids}&depth=3&limit=500`),
      api('/refund-requests?depth=0&limit=200'),
      api(`/shipments?where[order][in]=${ids}&depth=0&limit=200`),
    ])
    setItems(it.docs)
    setRefunds(rf.docs)
    setShipments(sh.docs)
  }, [])

  useEffect(() => {
    if (user) load()
  }, [user, load])

  const act = async (key: string, fn: () => Promise<any>, ok: string) => {
    setMsg(null)
    setBusyKey(key)
    try {
      await fn()
      setMsg({ ok: true, text: ok })
      await load()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || 'İşlem başarısız oldu.' })
    } finally {
      setBusyKey(null)
    }
  }

  if (authLoading) return <p className="muted">Yükleniyor…</p>
  if (!user) {
    return (
      <div className="panel">
        <Link href="/login">Siparişlerini görmek için giriş yap</Link>
      </div>
    )
  }

  return (
    <>
      <h1>Siparişlerim</h1>
      {msg && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            marginBottom: 12,
            background: msg.ok ? '#ecfdf5' : '#fef2f2',
            border: `1px solid ${msg.ok ? '#a7f3d0' : '#fecaca'}`,
            color: msg.ok ? '#065f46' : '#991b1b',
            fontSize: 14,
          }}
        >
          {msg.text}
        </div>
      )}

      {orders.length === 0 && <p className="muted">Henüz siparişin yok.</p>}

      <div className="stack">
        {orders.map((o) => {
          const lines = items.filter(
            (i) => String(typeof i.order === 'object' ? i.order.id : i.order) === String(o.id),
          )

          return (
            <div key={o.id} className="panel stack">
              <div className="row between">
                <div>
                  <strong>{o.orderNumber}</strong>{' '}
                  <span className="tag">{ORDER_STATUS[o.status] ?? o.status}</span>
                </div>
                <strong>{formatTRY(o.finalAmount)}</strong>
              </div>
              <div className="muted">{new Date(o.createdAt).toLocaleString('tr-TR')}</div>

              {lines.map((i) => {
                const sellerId = String(typeof i.seller === 'object' ? i.seller.id : i.seller)
                const sh = shipments.find(
                  (s) => String(s.seller) === sellerId && String(s.order) === String(o.id),
                )
                const rf = refunds.find((r) => String(r.orderItem) === String(i.id))
                const stepIdx = getStepIndex(sh?.status, i.itemStatus)
                const isCancelledOrRefunded = ['cancelled', 'refunded'].includes(i.itemStatus)
                const isDelivered = i.itemStatus === 'delivered' || sh?.status === 'delivered'
                const simKey = sh ? String(sh.id) : `${o.id}-${i.id}`
                const enteredCode = codeInputs[simKey] ?? ''
                const history = Array.isArray(sh?.trackingHistory) ? sh.trackingHistory : []

                return (
                  <div
                    key={i.id}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: '1px solid #e2e8f0',
                      background: '#ffffff',
                      color: '#0f172a',
                      display: 'grid',
                      gap: 10,
                    }}
                  >
                    {/* Ürün Başlık ve Durumu */}
                    <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <div>
                        <strong>{i.variant?.product?.name ?? 'Ürün'}</strong> × {i.quantity}
                        <div className="muted" style={{ fontSize: 13 }}>
                          {formatTRY(i.unitPrice)} ·{' '}
                          <span className="tag">{ITEM_STATUS[i.itemStatus] ?? i.itemStatus}</span>
                          {sh?.carrier && sh?.trackingNumber && (
                            <>
                              {' '}
                              · <strong>{sh.carrier}</strong> #{sh.trackingNumber}
                            </>
                          )}
                        </div>
                      </div>

                      {rf ? (
                        <span className="tag">İade: {rf.status}</span>
                      ) : (
                        isDelivered && (
                          <div className="row" style={{ gap: 6 }}>
                            <select value={reason} onChange={(e) => setReason(e.target.value)}>
                              {Object.entries(REFUND_REASONS).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busyKey === `rf-${i.id}`}
                              onClick={() =>
                                act(
                                  `rf-${i.id}`,
                                  () =>
                                    api('/refund-requests', {
                                      method: 'POST',
                                      body: JSON.stringify({ orderItem: i.id, reason }),
                                    }),
                                  'İade talebin alındı.',
                                )
                              }
                            >
                              İade Talep Et
                            </button>
                          </div>
                        )
                      )}
                    </div>

                    {/* 4 Adımlı Kargo Takip Çizelgesi */}
                    {!isCancelledOrRefunded && o.status !== 'pending_payment' && (
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(4, 1fr)',
                          gap: 6,
                          paddingTop: 4,
                        }}
                      >
                        {TRACKING_STEPS.map((st, idx) => {
                          const done = idx <= stepIdx
                          return (
                            <div key={st.key} style={{ display: 'grid', gap: 4 }}>
                              <div
                                style={{
                                  height: 6,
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
                    )}

                    {/* Teslimat Kodu (OTP) Kartı */}
                    {sh?.deliveryCode && !isDelivered && !isCancelledOrRefunded && (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 8,
                          background: '#fff7ed',
                          border: '1px dashed #fb923c',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 8,
                        }}
                      >
                        <div style={{ fontSize: 13 }}>
                          <strong>Teslimat Doğrulama Kodu:</strong>{' '}
                          <span style={{ color: '#9a3412' }}>
                            Kurye teslimat sırasında bu 6 haneli kodu isteyecektir.
                          </span>
                        </div>
                        <span
                          style={{
                            fontFamily: 'monospace',
                            fontSize: 18,
                            fontWeight: 800,
                            letterSpacing: 3,
                            padding: '4px 12px',
                            borderRadius: 6,
                            background: '#ffffff',
                            border: '1px solid #fdba74',
                            color: '#ea580c',
                          }}
                        >
                          {sh.deliveryCode}
                        </span>
                      </div>
                    )}

                    {/* Kargo Hareket Geçmişi */}
                    {history.length > 0 && (
                      <div style={{ fontSize: 12, color: '#475569', display: 'grid', gap: 3 }}>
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

                    {/* Kargo & Teslimat Süreci Simülasyon Paneli */}
                    {!isDelivered && !isCancelledOrRefunded && o.status !== 'pending_payment' && (
                      <div
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          display: 'grid',
                          gap: 8,
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>
                          Kargo & Teslimat Süreci Simülasyonu (Test)
                        </div>

                        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                          {!sh && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={busyKey === `${simKey}-init`}
                              onClick={() =>
                                act(
                                  `${simKey}-init`,
                                  () =>
                                    api('/shipments/simulate', {
                                      method: 'POST',
                                      body: JSON.stringify({ orderId: o.id, action: 'init' }),
                                    }),
                                  'Kargo kaydı ve 6 haneli teslimat kodu oluşturuldu.',
                                )
                              }
                            >
                              Kargo & Kod Oluştur
                            </button>
                          )}

                          <button
                            type="button"
                            className="secondary"
                            disabled={busyKey === `${simKey}-ship`}
                            onClick={() =>
                              act(
                                `${simKey}-ship`,
                                () =>
                                  api('/shipments/simulate', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      ...(sh ? { shipmentId: sh.id } : { orderId: o.id }),
                                      action: 'ship',
                                    }),
                                  }),
                                'Kargoya verildi olarak simüle edildi.',
                              )
                            }
                          >
                            1. Kargoya Ver
                          </button>

                          <button
                            type="button"
                            className="secondary"
                            disabled={busyKey === `${simKey}-out`}
                            onClick={() =>
                              act(
                                `${simKey}-out`,
                                () =>
                                  api('/shipments/simulate', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      ...(sh ? { shipmentId: sh.id } : { orderId: o.id }),
                                      action: 'out_for_delivery',
                                    }),
                                  }),
                                'Dağıtıma çıktı olarak simüle edildi.',
                              )
                            }
                          >
                            2. Dağıtıma Çıkar
                          </button>
                        </div>

                        {sh?.deliveryCode && (
                          <div className="row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                            <input
                              placeholder="6 haneli teslimat kodu"
                              maxLength={6}
                              value={enteredCode}
                              onChange={(e) =>
                                setCodeInputs((prev) => ({
                                  ...prev,
                                  [simKey]: e.target.value.replace(/\D/g, ''),
                                }))
                              }
                              style={{ width: 180 }}
                            />
                            <button
                              type="button"
                              className="secondary"
                              onClick={() =>
                                setCodeInputs((prev) => ({
                                  ...prev,
                                  [simKey]: String(sh.deliveryCode),
                                }))
                              }
                            >
                              Kodu Doldur
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `${simKey}-deliver` || enteredCode.length < 6}
                              onClick={() =>
                                act(
                                  `${simKey}-deliver`,
                                  () =>
                                    api('/shipments/simulate', {
                                      method: 'POST',
                                      body: JSON.stringify({
                                        shipmentId: sh.id,
                                        action: 'deliver',
                                        deliveryCode: enteredCode,
                                      }),
                                    }),
                                  'Teslimat kodu doğrulandı! Ürün teslim edildi.',
                                )
                              }
                            >
                              3. Kod ile Teslim Et
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              {o.status === 'pending_payment' && (
                <div className="row" style={{ gap: 8 }}>
                  {process.env.NODE_ENV !== 'production' && (
                    <button
                      type="button"
                      disabled={busyKey === `pay-${o.id}`}
                      onClick={() =>
                        act(
                          `pay-${o.id}`,
                          () =>
                            api('/payments/simulate', {
                              method: 'POST',
                              body: JSON.stringify({ orderId: o.id }),
                            }),
                          'Ödeme simüle edildi.',
                        )
                      }
                    >
                      Ödemeyi Tamamla (test)
                    </button>
                  )}
                  <button
                    type="button"
                    className="danger"
                    disabled={busyKey === `cancel-${o.id}`}
                    onClick={() =>
                      confirm('Sipariş iptal edilsin mi?') &&
                      act(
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
    </>
  )
}