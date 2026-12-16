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

const REFUND_STATUS: Record<string, string> = {
  pending_review: 'İnceleniyor',
  approved: 'Onaylandı',
  rejected: 'Reddedildi',
  refunded: 'İade Edildi',
}

export default function OrdersPage() {
  const { user, loading: authLoading } = useAuth()
  const [orders, setOrders] = useState<any[]>([])
  const [items, setItems] = useState<any[]>([])
  const [refunds, setRefunds] = useState<any[]>([])
  const [shipments, setShipments] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const data = await api('/orders/my-list')
      setOrders(data.orders || [])
      setItems(data.items || [])
      setRefunds(data.refunds || [])
      setShipments(data.shipments || [])
    } catch (e: any) {
      setLoadError(e.message || 'Siparişler yüklenemedi.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (user) {
      load()
    } else if (!authLoading) {
      setLoading(false)
    }
  }, [user, authLoading, load])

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

  if (authLoading || loading) return <p className="muted">Yükleniyor…</p>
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

      {loadError ? (
        <div className="panel stack" style={{ gap: 10 }}>
          <p className="error" style={{ margin: 0 }}>{loadError}</p>
          <div>
            <button
              type="button"
              onClick={() => {
                setLoading(true)
                load()
              }}
            >
              Tekrar Dene
            </button>
          </div>
        </div>
      ) : (
        orders.length === 0 && <p className="muted">Henüz siparişin yok.</p>
      )}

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

              <div className="stack" style={{ gap: 8 }}>
                {lines.map((i) => {
                  const sellerId = String(typeof i.seller === 'object' ? i.seller.id : i.seller)
                  const sh = shipments.find(
                    (s) => String(s.seller) === sellerId && String(s.order) === String(o.id),
                  )
                  const rf = refunds.find((r) => String(r.orderItem) === String(i.id))
                  const optionText = i.variant?.options
                    ? Object.entries(i.variant.options)
                        .map(([k, val]) => `${k.charAt(0).toUpperCase() + k.slice(1)}: ${String(val).split(',')[0].trim()}`)
                        .join(' / ')
                    : ''

                  return (
                    <Link
                      key={i.id}
                      href={`/orders/${i.id}`}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 10,
                        border: '1px solid #e2e8f0',
                        background: '#ffffff',
                        color: '#0f172a',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                        textDecoration: 'none',
                      }}
                    >
                      <div>
                        <div>
                          <strong>{i.variant?.product?.name ?? 'Ürün'}</strong>
                          {optionText && <span className="muted"> ({optionText})</span>} × {i.quantity}
                        </div>
                        <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                          {formatTRY(i.unitPrice)} ·{' '}
                          <span className="tag">{ITEM_STATUS[i.itemStatus] ?? i.itemStatus}</span>
                          {sh?.carrier && sh?.trackingNumber && (
                            <>
                              {' '}
                              · <strong>{sh.carrier}</strong> #{sh.trackingNumber}
                            </>
                          )}
                          {rf && (
                            <>
                              {' '}
                              · <span className="tag">İade: {REFUND_STATUS[rf.status] ?? rf.status}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <span style={{ fontSize: 13, fontWeight: 600, color: '#ea580c' }}>
                        Ayrıntılar & Kargo Takibi →
                      </span>
                    </Link>
                  )
                })}
              </div>

              {o.status === 'pending_payment' && (
                <div className="row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    disabled={busyKey === `pay-${o.id}`}
                    onClick={() =>
                      act(
                        `pay-${o.id}`,
                        () =>
                          api('/orders/confirm-payment', {
                            method: 'POST',
                            body: JSON.stringify({ orderId: o.id }),
                          }),
                        'Ödeme onaylandı! Ürün ayrıntılarından kargo sürecini takip edebilirsiniz.',
                      )
                    }
                  >
                    {busyKey === `pay-${o.id}` ? 'Onaylanıyor…' : 'Ödemeyi Tamamla (Test)'}
                  </button>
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
                    {busyKey === `cancel-${o.id}` ? 'İptal ediliyor…' : 'İptal Et'}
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