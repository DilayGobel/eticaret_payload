'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useSupport } from '@/components/SupportGate'
import { api } from '@/lib/api'

export default function SupportHomePage() {
  const user = useSupport()
  const [counts, setCounts] = useState({
    unassigned: 0,
    mine: 0,
    urgent: 0,
    pendingRefunds: 0,
  })
  const [queue, setQueue] = useState<any[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [u, m, urg, ref, q] = await Promise.all([
      api('/tickets?where[status][equals]=open&where[assignedTo][exists]=false&limit=1&depth=0'),
      api(`/tickets?where[assignedTo][equals]=${user.id}&where[status][in]=open,in_progress&limit=1&depth=0`),
      api('/tickets?where[priority][equals]=urgent&where[status][in]=open,in_progress&limit=1&depth=0'),
      api('/refund-requests?where[status][equals]=pending_review&limit=1&depth=0'),
      api('/tickets?where[status][equals]=open&where[assignedTo][exists]=false&sort=createdAt&limit=10&depth=1'),
    ])
    setCounts({
      unassigned: u.totalDocs,
      mine: m.totalDocs,
      urgent: urg.totalDocs,
      pendingRefunds: ref.totalDocs,
    })
    setQueue(q.docs)
  }, [user.id])

  useEffect(() => {
    load()
  }, [load])

  const claimTicket = async (e: React.MouseEvent, ticketId: string) => {
    e.preventDefault()
    e.stopPropagation()
    setBusyId(ticketId)
    try {
      await api(`/tickets/${ticketId}`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedTo: user.id, status: 'in_progress' }),
      })
      await load()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="stack">
      <h1>Müşteri Hizmetleri Paneli</h1>

      <div className="grid">
        <Link href="/support/tickets?filter=unassigned" className="panel">
          <div className="muted">Sahipsiz açık talepler</div>
          <div className="price" style={{ fontSize: 28 }}>{counts.unassigned}</div>
        </Link>
        <Link href="/support/tickets?filter=mine" className="panel">
          <div className="muted">Bana atanan aktif talepler</div>
          <div className="price" style={{ fontSize: 28 }}>{counts.mine}</div>
        </Link>
        <Link href="/support/tickets?filter=urgent" className="panel">
          <div className="muted">Acil talepler</div>
          <div className="price" style={{ fontSize: 28 }}>{counts.urgent}</div>
        </Link>
        <Link href="/support/refunds" className="panel">
          <div className="muted">İncelenmeyi bekleyen iadeler</div>
          <div className="price" style={{ fontSize: 28 }}>{counts.pendingRefunds}</div>
        </Link>
      </div>

      <div className="panel stack">
        <div className="row between">
          <h3 style={{ margin: 0 }}>Sırada Bekleyen Talepler</h3>
          <Link href="/support/tickets" className="muted" style={{ fontSize: 13 }}>
            Tümünü gör →
          </Link>
        </div>

        {queue.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Sahipsiz talep yok. Yeni gelen şikayet ve yardım istekleri burada listelenir.
          </p>
        ) : (
          <div className="stack">
            {queue.map((t) => {
              const customer = typeof t.customer === 'object' ? t.customer : null
              return (
                <Link
                  key={t.id}
                  href={`/support/tickets/${t.id}`}
                  className="line"
                  style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
                >
                  <div>
                    <strong>{t.ticketNumber}</strong> — {t.subject}
                    <div className="muted" style={{ fontSize: 12 }}>
                      {customer ? `${customer.firstName ?? ''} ${customer.lastName ?? ''} (${customer.email}) · ` : ''}
                      {new Date(t.createdAt).toLocaleString('tr-TR')}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                    {t.priority === 'urgent' && <span className="tag">Acil</span>}
                    <button
                      type="button"
                      className="secondary"
                      disabled={busyId === String(t.id)}
                      onClick={(e) => claimTicket(e, String(t.id))}
                    >
                      {busyId === String(t.id) ? 'Alınıyor…' : 'Üzerime Al'}
                    </button>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}