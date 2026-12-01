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

export default function HelpCenterPage() {
  const { user, loading: authLoading } = useAuth()
  const router = useRouter()
  const [tickets, setTickets] = useState<any[]>([])
  const [orders, setOrders] = useState<any[]>([])
  const [subject, setSubject] = useState('')
  const [relatedOrder, setRelatedOrder] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isSeller = user?.role === 'seller'
  const isCustomer = user?.role === 'customer'

  const load = useCallback(async () => {
    if (!user || (!isCustomer && !isSeller)) return
    const reqs: Promise<any>[] = [
      api(`/tickets?where[customer][equals]=${user.id}&sort=-updatedAt&limit=100&depth=1`),
    ]
    if (isCustomer) {
      reqs.push(api(`/orders?where[customer][equals]=${user.id}&sort=-createdAt&limit=50&depth=0`))
    }
    const [tRes, oRes] = await Promise.all(reqs)
    setTickets(tRes.docs ?? [])
    if (oRes) setOrders(oRes.docs ?? [])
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
    setBusy(true)
    setError('')
    try {
      const created = await api('/tickets', {
        method: 'POST',
        body: JSON.stringify({
          subject: subject.trim(),
          ...(isCustomer && relatedOrder ? { relatedOrder } : {}),
        }),
      })
      const ticketId = created.doc.id
      await api('/ticket-messages', {
        method: 'POST',
        body: JSON.stringify({
          ticket: ticketId,
          message: message.trim(),
        }),
      })
      router.push(`/help/${ticketId}`)
    } catch (err: any) {
      setError(err.message || 'Talep oluşturulamadı.')
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 style={{ margin: 0 }}>{isSeller ? 'Satıcı Destek Merkezi' : 'Müşteri Destek Merkezi'}</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>
            {isSeller
              ? 'Mağazanız, ürünleriniz, kargo veya hakediş işlemlerinizle ilgili taleplerinizi buradan iletebilirsiniz.'
              : 'Siparişleriniz, iade süreçleriniz veya hesabınızla ilgili sorularınızı buradan iletebilirsiniz.'}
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

        <input
          placeholder={isSeller ? 'Konu (örn. Ürün onayı veya hakediş hakkında)' : 'Konu (örn. Kargom hakkında bilgi)'}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          required
        />

        {isCustomer && orders.length > 0 && (
          <select value={relatedOrder} onChange={(e) => setRelatedOrder(e.target.value)}>
            <option value="">İlgili Sipariş Seç (Opsiyonel)</option>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber} ({new Date(o.createdAt).toLocaleDateString('tr-TR')})
              </option>
            ))}
          </select>
        )}

        <textarea
          rows={4}
          placeholder="Talebinizi veya yaşadığınız sorunu detaylıca yazın..."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
        />

        {error && <div className="error">{error}</div>}

        <button type="submit" className="btn" disabled={busy} style={{ maxWidth: 220 }}>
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