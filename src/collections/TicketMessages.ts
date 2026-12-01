import type { CollectionConfig, Where } from 'payload'

const isRequester = (role?: string) => role === 'customer' || role === 'seller'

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
      if (req.user && isRequester(req.user.role)) {
        const ownTickets = await req.payload.find({
          collection: 'tickets',
          where: { customer: { equals: req.user.id } },
          pagination: false,
          depth: 0,
          overrideAccess: true,
        })
        const ticketIds = ownTickets.docs.map((t) => String(t.id))
        if (ticketIds.length === 0) return false
        // İç notlar talep sahibinden her zaman gizlidir
        return {
          and: [{ ticket: { in: ticketIds } }, { isInternalNote: { equals: false } }],
        } as Where
      }
      return false
    },
    create: async ({ req, data }) => {
      if (req.user?.role === 'admin' || req.user?.role === 'support') return true
      if (req.user && isRequester(req.user.role)) {
        if (!data?.ticket) return false
        const ticket = await req.payload
          .findByID({
            collection: 'tickets',
            id: String(data.ticket),
            depth: 0,
            overrideAccess: true,
          })
          .catch(() => null)
        if (!ticket) return false
        const ownerId = typeof ticket.customer === 'object' ? ticket.customer.id : ticket.customer
        return String(ownerId) === String(req.user.id)
      }
      return false
    },
    update: ({ req: { user } }) => Boolean(user?.role === 'admin'),
    delete: ({ req: { user } }) => Boolean(user?.role === 'admin'),
  },
  hooks: {
    beforeChange: [
      async ({ operation, data, req }) => {
        if (!data) return data
        if (operation === 'create') {
          data.sender = req.user?.id
          if (isRequester(req.user?.role)) {
            data.isInternalNote = false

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
        } else if (isRequester(role) && ticket.status === 'resolved') {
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