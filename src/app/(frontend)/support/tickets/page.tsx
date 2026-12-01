'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { useSupport } from '@/components/SupportGate'
import { api } from '@/lib/api'

const STATUS_LABEL: Record<string, string> = {
  open: 'Açık',
  in_progress: 'İşlemde',
  resolved: 'Çözüldü',
  closed: 'Kapatıldı',
}

const PRIORITY_LABEL: Record<string, string> = {
  low: 'Düşük',
  medium: 'Orta',
  high: 'Yüksek',
  urgent: 'Acil',
}

function TicketsListContent() {
  const user = useSupport()
  const searchParams = useSearchParams()
  const filter = searchParams.get('filter') || 'all'
  const [tickets, setTickets] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      let query = '/tickets?sort=-updatedAt&limit=100&depth=1'
      if (filter === 'unassigned') {
        query += '&where[status][equals]=open&where[assignedTo][exists]=false'
      } else if (filter === 'mine') {
        query += `&where[assignedTo][equals]=${user.id}&where[status][in]=open,in_progress`
      } else if (filter === 'urgent') {
        query += '&where[priority][equals]=urgent&where[status][in]=open,in_progress'
      } else if (filter === 'closed') {
        query += '&where[status][in]=resolved,closed'
      }
      const res = await api(query)
      setTickets(res.docs)
    } finally {
      setLoading(false)
    }
  }, [filter, user.id])

  useEffect(() => {
    load()
  }, [load])

  const filters = [
    { key: 'all', label: 'Tümü', href: '/support/tickets' },
    { key: 'unassigned', label: 'Sahipsiz', href: '/support/tickets?filter=unassigned' },
    { key: 'mine', label: 'Bana Atananlar', href: '/support/tickets?filter=mine' },
    { key: 'urgent', label: 'Acil', href: '/support/tickets?filter=urgent' },
    { key: 'closed', label: 'Çözülen / Kapalı', href: '/support/tickets?filter=closed' },
  ]

  return (
    <div className="stack">
      <h1>Destek Talepleri</h1>

      <div className="chips">
        {filters.map((f) => (
          <Link
            key={f.key}
            href={f.href}
            className="chip"
            style={filter === f.key ? { fontWeight: 700, borderColor: '#ea580c' } : undefined}
          >
            {f.label}
          </Link>
        ))}
      </div>

      {loading ? (
        <p className="muted">Yükleniyor…</p>
      ) : tickets.length === 0 ? (
        <p className="muted">Bu filtreye uygun destek talebi bulunamadı.</p>
      ) : (
        <div className="stack">
          {tickets.map((t) => {
            const customer = typeof t.customer === 'object' ? t.customer : null
            const assignee = typeof t.assignedTo === 'object' ? t.assignedTo : null
            const order = typeof t.relatedOrder === 'object' ? t.relatedOrder : null

            return (
              <Link
                key={t.id}
                href={`/support/tickets/${t.id}`}
                className="panel stack"
                style={{ gap: 8 }}
              >
                <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>{t.ticketNumber}</strong> — {t.subject}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="tag">{PRIORITY_LABEL[t.priority] ?? t.priority}</span>
                    <span className="tag">{STATUS_LABEL[t.status] ?? t.status}</span>
                  </div>
                </div>

                <div className="muted" style={{ fontSize: 13 }}>
                  Müşteri:{' '}
                  <strong>
                    {customer ? `${customer.firstName ?? ''} ${customer.lastName ?? ''} (${customer.email})` : '—'}
                  </strong>
                  {order?.orderNumber && ` · Sipariş: ${order.orderNumber}`}
                  {' · '}Temsilci: <strong>{assignee ? `${assignee.firstName ?? ''} ${assignee.lastName ?? ''}` : 'Atanmadı'}</strong>
                  {' · '}Son güncelleme: {new Date(t.updatedAt).toLocaleString('tr-TR')}
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function SupportTicketsPage() {
  return (
    <Suspense fallback={<p className="muted">Yükleniyor…</p>}>
      <TicketsListContent />
    </Suspense>
  )
}