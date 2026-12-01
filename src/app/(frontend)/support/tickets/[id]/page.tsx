'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { useSupport } from '@/components/SupportGate'
import { api } from '@/lib/api'

const STATUS_OPTIONS = [
  { value: 'open', label: 'Açık' },
  { value: 'in_progress', label: 'İşlemde' },
  { value: 'resolved', label: 'Çözüldü' },
  { value: 'closed', label: 'Kapatıldı' },
]

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Düşük' },
  { value: 'medium', label: 'Orta' },
  { value: 'high', label: 'Yüksek' },
  { value: 'urgent', label: 'Acil' },
]

export default function SupportTicketDetailPage() {
  const { id } = useParams<{ id: string }>()
  const user = useSupport()
  const [ticket, setTicket] = useState<any>(null)
  const [messages, setMessages] = useState<any[]>([])
  const [reply, setReply] = useState('')
  const [isInternalNote, setIsInternalNote] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const [t, m] = await Promise.all([
      api(`/tickets/${id}?depth=1`),
      api(`/ticket-messages?where[ticket][equals]=${id}&sort=createdAt&limit=200&depth=1`),
    ])
    setTicket(t)
    setMessages(m.docs)
  }, [id])

  useEffect(() => {
    load()
  }, [load])

  const patchTicket = async (patch: Record<string, any>, okText: string) => {
    setMsg('')
    try {
      await api(`/tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
      setMsg(okText)
      await load()
    } catch (e: any) {
      setMsg(e.message)
    }
  }

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reply.trim() || busy) return
    setBusy(true)
    setMsg('')
    try {
      await api('/ticket-messages', {
        method: 'POST',
        body: JSON.stringify({
          ticket: id,
          message: reply.trim(),
          isInternalNote,
        }),
      })
      setReply('')
      setIsInternalNote(false)
      setMsg(isInternalNote ? 'İç not kaydedildi.' : 'Yanıt müşteriye gönderildi.')
      await load()
    } catch (e: any) {
      setMsg(e.message)
    } finally {
      setBusy(false)
    }
  }

  if (!ticket) return <p className="muted">Yükleniyor…</p>

  const customer = typeof ticket.customer === 'object' ? ticket.customer : null
  const assignee = typeof ticket.assignedTo === 'object' ? ticket.assignedTo : null
  const order = typeof ticket.relatedOrder === 'object' ? ticket.relatedOrder : null
  const isAssignedToMe = assignee && String(assignee.id) === String(user.id)

  return (
    <div className="stack">
      <div className="row between" style={{ alignItems: 'center' }}>
        <Link href="/support/tickets" className="muted" style={{ fontSize: 13 }}>
          ← Taleplere dön
        </Link>
        {msg && <span className="muted" style={{ fontWeight: 600 }}>{msg}</span>}
      </div>

      <div className="panel stack">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div className="muted" style={{ fontSize: 13 }}>{ticket.ticketNumber}</div>
            <h2 style={{ margin: '4px 0 0' }}>{ticket.subject}</h2>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {!isAssignedToMe && (
              <button
                type="button"
                className="secondary"
                onClick={() => patchTicket({ assignedTo: user.id }, 'Talep üzerinize atandı.')}
              >
                Üzerime Al
              </button>
            )}

            <select
              value={ticket.priority}
              onChange={(e) => patchTicket({ priority: e.target.value }, 'Öncelik güncellendi.')}
            >
              {PRIORITY_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  Öncelik: {p.label}
                </option>
              ))}
            </select>

            <select
              value={ticket.status}
              onChange={(e) => patchTicket({ status: e.target.value }, 'Talep durumu güncellendi.')}
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  Durum: {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="muted" style={{ fontSize: 13 }}>
          <div>
            Müşteri:{' '}
            <strong>
              {customer ? `${customer.firstName ?? ''} ${customer.lastName ?? ''} (${customer.email})` : '—'}
            </strong>
          </div>
          <div>
            İlgili Temsilci:{' '}
            <strong>{assignee ? `${assignee.firstName ?? ''} ${assignee.lastName ?? ''}` : 'Henüz atanmadı'}</strong>
            {order?.orderNumber && ` · İlgili Sipariş: ${order.orderNumber}`}
          </div>
        </div>
      </div>

      <div className="panel stack">
        <h3 style={{ margin: 0 }}>Konuşma Geçmişi</h3>

        {messages.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Henüz mesaj yok.</p>
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {messages.map((m) => {
              const sender = typeof m.sender === 'object' ? m.sender : null
              const isStaffSender = sender?.role === 'support' || sender?.role === 'admin'
              const senderName = sender
                ? `${sender.firstName ?? ''} ${sender.lastName ?? ''}`.trim() || sender.email
                : 'Kullanıcı'

              return (
                <div
                  key={m.id}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: m.isInternalNote
                      ? '1px solid #facc15'
                      : isStaffSender
                        ? '1px solid #fed7aa'
                        : '1px solid #e2e8f0',
                    background: m.isInternalNote
                      ? '#fefce8'
                      : isStaffSender
                        ? '#fff7ed'
                        : '#f8fafc',
                    color: '#0f172a',
                  }}
                >
                  <div className="row between" style={{ marginBottom: 6, fontSize: 12 }}>
                    <div>
                      <strong>{senderName}</strong>{' '}
                      <span className="muted">
                        ({m.isInternalNote ? 'İç Not — Müşteri Görmez' : isStaffSender ? 'Müşteri Hizmetleri' : 'Müşteri'})
                      </span>
                    </div>
                    <span className="muted">{new Date(m.createdAt).toLocaleString('tr-TR')}</span>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{m.message}</div>
                </div>
              )
            })}
          </div>
        )}

        <hr style={{ border: 'none', borderTop: '1px solid #e2e8f0', margin: '4px 0' }} />

        <form onSubmit={sendMessage} className="stack" style={{ gap: 10 }}>
          <textarea
            rows={4}
            placeholder={
              isInternalNote
                ? 'Ekip içi not yazın (müşteriye gösterilmez)...'
                : 'Müşteriye yanıtınızı yazın...'
            }
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            required
          />

          <div className="row between" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={isInternalNote}
                onChange={(e) => setIsInternalNote(e.target.checked)}
              />
              <span>İç not olarak kaydet (Müşteri görmez)</span>
            </label>

            <button type="submit" className="btn" disabled={busy || !reply.trim()}>
              {busy ? 'Gönderiliyor…' : isInternalNote ? 'İç Not Ekle' : 'Yanıtı Gönder'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}