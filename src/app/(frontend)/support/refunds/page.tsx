'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSupport } from '@/components/SupportGate'
import { api } from '@/lib/api'
import { formatTRY } from '@/lib/money'

const REASON_LABEL: Record<string, string> = {
  damaged_product: 'Hasarlı Ürün',
  wrong_item: 'Yanlış Ürün',
  size_exchange: 'Beden/Ürün Değişimi',
  not_as_described: 'Açıklamaya Uygun Değil',
}

const STATUS_LABEL: Record<string, string> = {
  pending_review: 'İnceleniyor',
  approved: 'Onaylandı',
  rejected: 'Reddedildi',
  refunded: 'İade Edildi',
}

export default function SupportRefundsPage() {
  const user = useSupport()
  const [refunds, setRefunds] = useState<any[]>([])
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const res = await api('/refund-requests?sort=-createdAt&limit=100&depth=2')
    setRefunds(res.docs)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const updateStatus = async (id: string, status: string, okMsg: string) => {
    setMsg('')
    try {
      await api(`/refund-requests/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
      setMsg(okMsg)
      await load()
    } catch (e: any) {
      setMsg(e.message)
    }
  }

  return (
    <div className="stack">
      <h1>İade Talepleri</h1>
      {msg && <p className="muted">{msg}</p>}

      {refunds.length === 0 ? (
        <p className="muted">Henüz iade talebi bulunmuyor.</p>
      ) : (
        <div className="stack">
          {refunds.map((r) => {
            const customer = typeof r.user === 'object' ? r.user : null
            const item = typeof r.orderItem === 'object' ? r.orderItem : null
            const productName = item?.variant?.product?.name ?? 'Sipariş Kalemi'

            return (
              <div key={r.id} className="panel stack">
                <div className="row between">
                  <strong>{productName}</strong>
                  <span className="tag">{STATUS_LABEL[r.status] ?? r.status}</span>
                </div>

                <div className="muted" style={{ fontSize: 13 }}>
                  <div>
                    Müşteri: <strong>{customer ? `${customer.firstName ?? ''} ${customer.lastName ?? ''} (${customer.email})` : '—'}</strong>
                  </div>
                  <div>Sebep: {REASON_LABEL[r.reason] ?? r.reason}</div>
                  <div>Talep Tutarı: <strong>{formatTRY(r.refundAmount)}</strong></div>
                </div>

                {r.status === 'pending_review' && (
                  <div className="row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => updateStatus(String(r.id), 'approved', 'İade talebi onaylandı.')}
                    >
                      Onayla
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => updateStatus(String(r.id), 'rejected', 'İade talebi reddedildi.')}
                    >
                      Reddet
                    </button>
                  </div>
                )}

                {r.status === 'approved' && user.role === 'admin' && (
                  <div>
                    <button
                      type="button"
                      onClick={() => updateStatus(String(r.id), 'refunded', 'İade ödemesi tamamlandı.')}
                    >
                      İadeyi Sonuçlandır (Admin)
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}