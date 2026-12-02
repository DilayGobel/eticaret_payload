import type { CollectionConfig, Where } from 'payload'
import { getOwnOrderIds } from '../access/orderScope'

const isStaff = (role?: string) => role === 'admin' || role === 'support'
const isRequester = (role?: string) => role === 'customer' || role === 'seller'

const ALLOWED_CUSTOMER_SUBJECTS = [
  'İade',
  'Eksik Ürün Gelimi Bildirimi',
  'Yanlış Ürün Gelimi Bildirimi',
  'Değişiklik',
  'Adres Değişikliği',
  'Siparişi İptal',
]

export const Tickets: CollectionConfig = {
  slug: 'tickets',
  defaultSort: '-updatedAt',
  admin: {
    useAsTitle: 'ticketNumber',
    group: 'Destek',
    defaultColumns: ['ticketNumber', 'subject', 'status', 'priority', 'assignedTo', 'updatedAt'],
    listSearchableFields: ['ticketNumber', 'subject'],
    hidden: ({ user }) => Boolean(user && user.role === 'seller'),
  },
  access: {
    read: ({ req: { user } }) => {
      if (user && isStaff(user.role)) return true
      if (user && isRequester(user.role)) {
        return { customer: { equals: user.id } } as Where
      }
      return false
    },
    create: ({ req: { user } }) => Boolean(user),
    update: ({ req: { user } }) => Boolean(user && isStaff(user.role)),
    delete: ({ req: { user } }) => Boolean(user && user.role === 'admin'),
  },
  hooks: {
    beforeChange: [
      async ({ operation, data, originalDoc, req }) => {
        if (!data) return data
        const role = req.user?.role

        if (operation === 'create') {
          if (!data.ticketNumber) {
            data.ticketNumber = `TCK-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`
          }
          if (isRequester(role)) {
            data.customer = req.user!.id

            if (role === 'customer') {
              if (!data.relatedOrder) {
                throw new Error('Lütfen destek talebiyle ilgili ürünü seçin.')
              }
              if (!ALLOWED_CUSTOMER_SUBJECTS.includes(String(data.subject || '').trim())) {
                throw new Error('Lütfen geçerli bir talep konusu seçin.')
              }
              const own = await getOwnOrderIds(req)
              if (!own.includes(String(data.relatedOrder))) {
                throw new Error('Bu sipariş size ait değil.')
              }
            }
          }
        }

        if (operation === 'update' && role === 'support') {
          if (!data.assignedTo && !originalDoc?.assignedTo) {
            data.assignedTo = req.user!.id
          }
        }

        return data
      },
    ],
  },
  fields: [
    { name: 'ticketNumber', type: 'text', unique: true, index: true, admin: { readOnly: true } },
    { name: 'subject', type: 'text', required: true },
    { name: 'customer', type: 'relationship', relationTo: 'users', required: true, index: true },
    {
      name: 'assignedTo',
      type: 'relationship',
      relationTo: 'users',
      index: true,
      filterOptions: { role: { in: ['admin', 'support'] } },
      access: {
        create: ({ req: { user } }) => Boolean(user && isStaff(user.role)),
        update: ({ req: { user } }) => Boolean(user && isStaff(user.role)),
      },
      admin: { description: 'Devralan destek temsilcisi veya admin.' },
    },
    { name: 'relatedOrder', type: 'relationship', relationTo: 'orders' },
    {
      name: 'priority',
      type: 'select',
      required: true,
      defaultValue: 'medium',
      access: {
        create: ({ req: { user } }) => Boolean(user && isStaff(user.role)),
      },
      options: [
        { label: 'Düşük', value: 'low' },
        { label: 'Orta', value: 'medium' },
        { label: 'Yüksek', value: 'high' },
        { label: 'Acil', value: 'urgent' },
      ],
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'open',
      index: true,
      access: {
        create: ({ req: { user } }) => Boolean(user && isStaff(user.role)),
      },
      options: [
        { label: 'Açık', value: 'open' },
        { label: 'İşlemde', value: 'in_progress' },
        { label: 'Çözüldü', value: 'resolved' },
        { label: 'Kapatıldı', value: 'closed' },
      ],
    },
    {
      name: 'messages',
      type: 'join',
      collection: 'ticket-messages',
      on: 'ticket',
      defaultSort: 'createdAt',
      admin: {
        defaultColumns: ['sender', 'message', 'isInternalNote', 'createdAt'],
        allowCreate: true,
      },
    },
  ],
}