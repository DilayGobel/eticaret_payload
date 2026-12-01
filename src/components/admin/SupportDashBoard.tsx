import type { CollectionSlug, ServerProps, Where } from 'payload'

// Payload /admin ana sayfasının üstünde görünen müşteri hizmetleri özeti.
// Sadece admin ve support rollerine gösterilir.
export default async function SupportDashboard({ payload, user }: ServerProps) {
  if (!user || (user.role !== 'admin' && user.role !== 'support')) return null

  const adminRoute = payload.config.routes.admin
  const base = `${adminRoute}/collections`

  const count = async (collection: CollectionSlug, where: Where) =>
    (await payload.count({ collection, where, user, overrideAccess: false })).totalDocs

  const activeStatuses = ['open', 'in_progress']

  const [unassigned, mine, urgent, pendingRefunds, failedShipments] = await Promise.all([
    count('tickets', {
      and: [{ status: { equals: 'open' } }, { assignedTo: { exists: false } }],
    }),
    count('tickets', {
      and: [{ assignedTo: { equals: user.id } }, { status: { in: activeStatuses } }],
    }),
    count('tickets', {
      and: [{ priority: { equals: 'urgent' } }, { status: { in: activeStatuses } }],
    }),
    count('refund-requests', { status: { equals: 'pending_review' } }),
    count('shipments', { status: { equals: 'failed' } }),
  ])

  const queue = await payload.find({
    collection: 'tickets',
    where: { and: [{ status: { equals: 'open' } }, { assignedTo: { exists: false } }] },
    sort: 'createdAt', // en eski bekleyen en üstte
    limit: 5,
    depth: 0,
    user,
    overrideAccess: false,
  })

  const cards = [
    {
      label: 'Sahipsiz açık talepler',
      value: unassigned,
      href: `${base}/tickets?where[status][equals]=open&where[assignedTo][exists]=false`,
    },
    {
      label: 'Bana atanan aktif talepler',
      value: mine,
      href: `${base}/tickets?where[assignedTo][equals]=${user.id}&where[status][in]=open,in_progress`,
    },
    {
      label: 'Acil talepler',
      value: urgent,
      href: `${base}/tickets?where[priority][equals]=urgent&where[status][in]=open,in_progress`,
    },
    {
      label: 'İncelenmeyi bekleyen iadeler',
      value: pendingRefunds,
      href: `${base}/refund-requests?where[status][equals]=pending_review`,
    },
    {
      label: 'Teslimatı başarısız kargolar',
      value: failedShipments,
      href: `${base}/shipments?where[status][equals]=failed`,
    },
  ]

  const box: React.CSSProperties = {
    background: 'var(--theme-elevation-50)',
    border: '1px solid var(--theme-elevation-150)',
    borderRadius: 4,
    padding: 16,
    color: 'var(--theme-text)',
    textDecoration: 'none',
    display: 'block',
  }

  return (
    <section style={{ marginBottom: 32 }}>
      <h2 style={{ marginBottom: 16 }}>Müşteri hizmetleri</h2>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 12,
          marginBottom: 24,
        }}
      >
        {cards.map((c) => (
          <a key={c.label} href={c.href} style={box}>
            <div style={{ fontSize: 28, fontWeight: 600 }}>{c.value}</div>
            <div style={{ fontSize: 13, color: 'var(--theme-elevation-600)' }}>{c.label}</div>
          </a>
        ))}
      </div>

      <h3 style={{ marginBottom: 8 }}>Sırada bekleyenler</h3>
      {queue.docs.length === 0 ? (
        <p style={{ color: 'var(--theme-elevation-600)' }}>
          Sahipsiz talep yok. Yeni talepler burada listelenir.
        </p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          {queue.docs.map((t) => (
            <li key={t.id}>
              <a href={`${base}/tickets/${t.id}`} style={box}>
                <strong>{t.ticketNumber}</strong> – {t.subject}
                <span style={{ float: 'right', fontSize: 12 }}>
                  {new Date(t.createdAt).toLocaleString('tr-TR')}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}