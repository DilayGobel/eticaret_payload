'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/components/Providers'
import { api } from '@/lib/api'

const STATUS_LABEL: Record<string, string> = {
  open: 'Açık',
  in_progress: 'İnceleniyor',
  resolved: 'Çözüldü',
  closed: 'Kapatıldı',
}

export default function HelpTicketDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { user, loading: authLoading } = useAuth()
  const [ticket, setTicket] = useState<any>(null)
  const [messages, setMessages] = useState<any[]>([])
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!user) return
    const [t, m] = await Promise.all([
      api(`/tickets/${id}?depth=1`),
      api(`/ticket-messages?where[ticket][equals]=${id}&sort=createdAt&limit=200&depth=1`),
    ])
    setTicket(t)
    setMessages(m.docs ?? [])
  }, [id, user])

  useEffect(() => {
    load()
  }, [load])

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reply.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await api('/ticket-messages', {
        method: 'POST',
        body: JSON.stringify({
          ticket: id,
          message: reply.trim(),
        }),
      })
      setReply('')
      await load()
    } catch (err: any) {
      setError(err.message || 'Mesaj gönderilemedi.')
    } finally {
      setBusy(false)
    }
  }

  if (authLoading || (!ticket && !error)) return <p className="muted">Yükleniyor…</p>

  if (!user) {
    return (
      <div className="panel stack">
        <p>Bu talebi görüntülemek için giriş yapmalısın.</p>
        <Link className="btn" href="/login">Giriş Yap</Link>
      </div>
    )
  }

  if (!ticket) return <p className="error">Talep bulunamadı.</p>

  const order = typeof ticket.relatedOrder === 'object' ? ticket.relatedOrder : null

  return (
    <div className="stack">
      <div className="row between" style={{ alignItems: 'center' }}>
        <Link href="/help" className="muted" style={{ fontSize: 13 }}>
          ← Taleplerime dön
        </Link>
        <span className="tag">{STATUS_LABEL[ticket.status] ?? ticket.status}</span>
      </div>

      <div className="panel stack" style={{ gap: 6 }}>
        <div className="muted" style={{ fontSize: 13 }}>{ticket.ticketNumber}</div>
        <h2 style={{ margin: 0 }}>{ticket.subject}</h2>
        <div className="muted" style={{ fontSize: 13 }}>
          Oluşturulma: {new Date(ticket.createdAt).toLocaleString('tr-TR')}
          {order?.orderNumber && ` · İlgili Sipariş: ${order.orderNumber}`}
        </div>
      </div>

      <div className="panel stack">
        <h3 style={{ margin: 0 }}>Mesajlar</h3>

        {messages.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Henüz mesaj bulunmuyor.</p>
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {messages.map((m) => {
              const sender = typeof m.sender === 'object' ? m.sender : null
              const isStaff = sender?.role === 'support' || sender?.role === 'admin'
              const senderName = isStaff
                ? 'Müşteri Hizmetleri'
                : `${sender?.firstName ?? ''} ${sender?.lastName ?? ''}`.trim() || 'Siz'

              return (
                <div
                  key={m.id}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: isStaff ? '1px solid #fed7aa' : '1px solid #e2e8f0',
                    background: isStaff ? '#fff7ed' : '#f8fafc',
                    color: '#0f172a',
                  }}
                >
                  <div className="row between" style={{ marginBottom: 6, fontSize: 12 }}>
                    <strong>{senderName}</strong>
                    <span className="muted">{new Date(m.createdAt).toLocaleString('tr-TR')}</span>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{m.message}</div>
                </div>
              )
            })}
          </div>
        )}

        {ticket.status === 'closed' ? (
          <p className="muted" style={{ margin: '8px 0 0' }}>
            Bu destek talebi kapatılmıştır. Yeni bir sorunuz varsa{' '}
            <Link href="/help" style={{ textDecoration: 'underline' }}>yeni talep oluşturabilirsiniz</Link>.
          </p>
        ) : (
          <>
            <hr style={{ border: 'none', borderTop: '1px solid #e2e8f0', margin: '4px 0' }} />
            <form onSubmit={sendReply} className="stack" style={{ gap: 10 }}>
              <textarea
                rows={3}
                placeholder="Yanıtınızı yazın..."
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                required
              />
              {error && <div className="error">{error}</div>}
              <button type="submit" className="btn" disabled={busy || !reply.trim()} style={{ maxWidth: 200 }}>
                {busy ? 'Gönderiliyor…' : 'Yanıt Gönder'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}