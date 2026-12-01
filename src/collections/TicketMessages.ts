import type { CollectionConfig, Where } from 'payload'
import { getOwnTicketIds } from '../access/ticketScope'

export const TicketMessages: CollectionConfig = {
  slug: 'ticket-messages',
  labels: { singular: 'Ticket Message', plural: 'Ticket Messages' },
  defaultSort: '-createdAt',
  admin: {
    useAsTitle: 'id',
    group: 'Destek',
    defaultColumns: ['ticket', 'sender', 'message', 'isInternalNote', 'createdAt'],
    hidden: ({ user }) => user?.role === 'seller',
  },
  access: {
    read: async ({ req }) => {
      if (req.user?.role === 'admin' || req.user?.role === 'support') return true
      if (req.user?.role === 'customer') {
        const ticketIds = await getOwnTicketIds(req)
        if (ticketIds.length === 0) return false
        // iç not'lar (isInternalNote: true) müşteriden her zaman gizli
        return {
          and: [{ ticket: { in: ticketIds } }, { isInternalNote: { equals: false } }],
        } as Where
      }
      return false
    },
    create: async ({ req, data }) => {
      if (req.user?.role === 'admin' || req.user?.role === 'support') return true
      if (req.user?.role === 'customer') {
        const ticketIds = await getOwnTicketIds(req)
        return ticketIds.includes(String(data?.ticket))
      }
      return false
    },
    update: ({ req: { user } }) => Boolean(user?.role === 'admin'),
    delete: ({ req: { user } }) => Boolean(user?.role === 'admin'),
  },
  hooks: {
    beforeChange: [
      async ({ operation, data, req }) => {
        if (operation === 'create') {
          data.sender = req.user?.id
          if (req.user?.role === 'customer') {
            data.isInternalNote = false // müşteri asla iç not oluşturamaz

            // Kapatılmış talebe mesaj yazılamaz; yeni talep açılmalı.
            const ticket = await req.payload.findByID({
              collection: 'tickets',
              id: data.ticket,
              depth: 0,
              overrideAccess: true,
              req,
            })
            if (ticket.status === 'closed') {
              throw new Error('Bu talep kapatılmış. Lütfen yeni bir destek talebi açın.')
            }
          }
        }
        return data
      },
    ],
    afterChange: [
      // Mesaj akışı bilet durumunu otomatik yönetir:
      //  - personel (iç not değil) cevap yazarsa: açık -> işlemde, sahipsizse üstlen
      //  - müşteri "çözüldü" bir talebe yazarsa: tekrar açılır
      async ({ operation, doc, req }) => {
        if (operation !== 'create') return doc
        const role = req.user?.role

        const ticketId = typeof doc.ticket === 'object' ? doc.ticket.id : doc.ticket
        const ticket = await req.payload.findByID({
          collection: 'tickets',
          id: ticketId,
          depth: 0,
          overrideAccess: true,
          req,
        })

        const patch: Record<string, unknown> = {}

        if (role === 'support' || role === 'admin') {
          if (doc.isInternalNote) return doc
          if (ticket.status === 'open') patch.status = 'in_progress'
          if (!ticket.assignedTo && role === 'support') patch.assignedTo = req.user!.id
        } else if (role === 'customer' && ticket.status === 'resolved') {
          patch.status = 'open'
        }

        if (Object.keys(patch).length > 0) {
          await req.payload.update({
            collection: 'tickets',
            id: ticketId,
            data: patch,
            overrideAccess: true,
            req,
          })
        }
        return doc
      },
    ],
  },
  fields: [
    { name: 'ticket', type: 'relationship', relationTo: 'tickets', required: true, index: true },
    {
      name: 'sender',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      access: { update: () => false },
    },
    { name: 'message', type: 'textarea', required: true },
    {
      name: 'isInternalNote',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'İşaretlenirse sadece admin/support görür, müşteriden gizlenir.' },
      access: { update: () => false },
    },
  ],
}