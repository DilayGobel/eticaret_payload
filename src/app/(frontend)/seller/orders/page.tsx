// src/app/(frontend)/seller/orders/page.tsx
'use client'
import { useCallback, useEffect, useState } from 'react'
import { useSeller } from '@/components/SellerGate'
import { api } from '@/lib/api'
import { formatTRY } from '@/lib/money'

const AUTO_OUT_FOR_DELIVERY_MS = 2 * 60 * 1000 // 2 dakika

const SHIP_STATUS: Record<string, string> = {
  label_created: 'Kargolanacak',
  in_transit: 'Kargoda (Yolda)',
  out_for_delivery: 'Dağıtımda',
  delivered: 'Teslim Edildi',
  failed: 'Başarısız',
}

const CARRIER_SUGGESTIONS = [
  'Yurtiçi Kargo',
  'Aras Kargo',
  'MNG Kargo',
  'Hepsijet',
  'Trendyol Express',
  'PTT Kargo',
]

const idOf = (x: any) => String(typeof x === 'object' && x ? x.id : x)

function getShippedAtMs(sh: any): number | null {
  const history = Array.isArray(sh?.trackingHistory) ? sh.trackingHistory : []
  const shipEntry = [...history]
    .reverse()
    .find((h: any) => h?.status === 'in_transit' && h?.timestamp)
  const raw = shipEntry?.timestamp || sh?.updatedAt
  if (!raw) return null
  const ms = new Date(raw).getTime()
  return Number.isNaN(ms) ? null : ms
}

function formatCountdown(ms: number) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0')
  const s = String(totalSec % 60).padStart(2, '0')
  return `${m}:${s}`
}

export default function SellerOrders() {
  const seller = useSeller()
  const [shipments, setShipments] = useState<any[]>([])
  const [items, setItems] = useState<any[]>([])
  const [edit, setEdit] = useState<Record<string, { carrier: string; trackingNumber: string }>>({})
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(async () => {
    const [sh, it] = await Promise.all([
      api(`/shipments?where[seller][equals]=${seller.id}&limit=200&sort=-createdAt&depth=0`),
      api(`/order-items?where[seller][equals]=${seller.id}&limit=500&depth=2`),
    ])
    setShipments(sh.docs)
    setItems(it.docs)
    setEdit((cur) => {
      const next = { ...cur }
      for (const s of sh.docs) {
        next[s.id] ??= { carrier: s.carrier || '', trackingNumber: s.trackingNumber || '' }
      }
      return next
    })
  }, [seller.id])

  useEffect(() => {
    load()
  }, [load])

  const hasInTransit = shipments.some((s) => s.status === 'in_transit')

  // Kalan süre geri sayımı (yalnızca kargoda ürün varken çalışır)
  useEffect(() => {
    if (!hasInTransit) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [hasInTransit])

  // 2 dakika dolduğunda listeyi otomatik yenile
  useEffect(() => {
    const inTransit = shipments.filter((s) => s.status === 'in_transit')
    if (inTransit.length === 0) return

    let minDelay = Infinity
    for (const s of inTransit) {
      const shippedAt = getShippedAtMs(s)
      if (!shippedAt) continue
      const remaining = shippedAt + AUTO_OUT_FOR_DELIVERY_MS - Date.now()
      if (remaining < minDelay) minDelay = remaining
    }

    if (minDelay === Infinity) return
    const timer = setTimeout(() => {
      load()
    }, Math.max(minDelay + 1000, 5000))

    return () => clearTimeout(timer)
  }, [shipments, load])

  const run = async (key: string, fn: () => Promise<any>, ok: string) => {
    setMsg(null)
    setBusyId(key)
    try {
      await fn()
      setMsg({ ok: true, text: ok })
      await load()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || 'İşlem başarısız oldu.' })
    } finally {
      setBusyId(null)
    }
  }

  const prepare = (s: any) =>
    run(
      `prep-${s.id}`,
      () =>
        api('/shipments/simulate', {
          method: 'POST',
          body: JSON.stringify({ shipmentId: s.id, action: 'preparing' }),
        }),
      'Hazırlanıyor olarak işaretlendi.',
    )

  const ship = (s: any) => {
    const f = edit[s.id]
    if (!f?.carrier?.trim() || !f?.trackingNumber?.trim()) {
      setMsg({ ok: false, text: 'Kargo firması ve takip numarası zorunludur.' })
      return
    }
    run(
      `ship-${s.id}`,
      () =>
        api('/shipments/simulate', {
          method: 'POST',
          body: JSON.stringify({
            shipmentId: s.id,
            action: 'ship',
            carrier: f.carrier.trim(),
            trackingNumber: f.trackingNumber.trim(),
          }),
        }),
      'Kargoya verildi. 2 dakika sonra otomatik dağıtıma çıkacaktır.',
    )
  }

  return (
    <>
      <h1>Siparişler</h1>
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

      {shipments.length === 0 && <p className="muted">Ödemesi tamamlanmış sipariş yok.</p>}

      <datalist id="carrier-list">
        {CARRIER_SUGGESTIONS.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div className="stack">
        {shipments.map((s) => {
          const lines = items.filter(
            (i) =>
              idOf(i.order) === idOf(s.order) &&
              !['cancelled', 'refunded'].includes(i.itemStatus),
          )
          const a = s.shippingAddress || {}
          const f = edit[s.id] || { carrier: '', trackingNumber: '' }
          const isPreparing = lines.length > 0 && lines.every((i) => i.itemStatus === 'preparing')
          const shippedAt = s.status === 'in_transit' ? getShippedAtMs(s) : null
          const remainingMs = shippedAt ? shippedAt + AUTO_OUT_FOR_DELIVERY_MS - now : null

          return (
            <div key={s.id} className="panel stack">
              <div className="row between">
                <strong>{s.orderNumber || `#${String(s.order).slice(0, 8)}`}</strong>
                <span className="tag">
                  {s.status === 'label_created'
                    ? isPreparing
                      ? 'Hazırlanıyor'
                      : 'Kargolanacak (Bekliyor)'
                    : (SHIP_STATUS[s.status] ?? s.status)}
                </span>
              </div>

              <div className="muted">
                <div>
                  <strong>{a.fullName}</strong> · {a.phone}
                </div>
                <div>
                  {a.addressLine}, {a.district}/{a.city} {a.postalCode}
                </div>
              </div>

              {lines.map((i) => (
                <div key={i.id} className="row between">
                  <span>
                    {i.variant?.product?.name ?? 'Ürün'}{' '}
                    <span className="muted">
                      ({i.variant?.sku}) × {i.quantity}
                    </span>
                  </span>
                  <span>{formatTRY(i.unitPrice * i.quantity)}</span>
                </div>
              ))}

              {s.status === 'label_created' && (
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <input
                    list="carrier-list"
                    placeholder="Kargo firması (örn. Yurtiçi Kargo)"
                    value={f.carrier}
                    onChange={(e) =>
                      setEdit({ ...edit, [s.id]: { ...f, carrier: e.target.value } })
                    }
                  />
                  <input
                    placeholder="Takip no"
                    value={f.trackingNumber}
                    onChange={(e) =>
                      setEdit({ ...edit, [s.id]: { ...f, trackingNumber: e.target.value } })
                    }
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={isPreparing || busyId === `prep-${s.id}`}
                    onClick={() => prepare(s)}
                  >
                    {isPreparing ? 'Hazırlanıyor ✓' : busyId === `prep-${s.id}` ? 'Güncelleniyor…' : 'Hazırlanıyor'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === `ship-${s.id}`}
                    onClick={() => ship(s)}
                  >
                    {busyId === `ship-${s.id}` ? 'Kaydediliyor…' : 'Kargoya Ver'}
                  </button>
                </div>
              )}

              {s.status === 'in_transit' && (
                <div className="muted" style={{ fontSize: 13 }}>
                  {s.carrier} · <strong>#{s.trackingNumber}</strong> ·{' '}
                  {remainingMs !== null && remainingMs > 0
                    ? `${formatCountdown(remainingMs)} sonra otomatik dağıtıma çıkacak`
                    : 'Otomatik dağıtıma çıkıyor…'}
                </div>
              )}

              {s.status === 'out_for_delivery' && (
                <div className="muted" style={{ fontSize: 13 }}>
                  {s.carrier} · <strong>#{s.trackingNumber}</strong> · Müşterinin teslim alması bekleniyor
                </div>
              )}

              {s.status === 'delivered' && s.carrier && s.trackingNumber && (
                <div className="muted" style={{ fontSize: 13 }}>
                  {s.carrier} · <strong>#{s.trackingNumber}</strong>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}