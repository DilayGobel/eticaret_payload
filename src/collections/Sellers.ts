import type { CollectionConfig } from 'payload'

const isAdmin = ({ req: { user } }: { req: { user: any } }) => user?.role === 'admin'
const isAdminOrOwner = ({ req, doc }: { req: { user: any }; doc?: any }) => {
  if (req.user?.role === 'admin') return true
  if (!doc || !req.user) return false
  const ownerId = typeof doc.owner === 'object' ? doc.owner?.id : doc.owner
  return String(ownerId) === String(req.user.id)
}

export const Sellers: CollectionConfig = {
  slug: 'sellers',
  admin: {
    useAsTitle: 'storeName',
    hidden: ({ user }) => user?.role === 'support',
  },
  access: {
    read: () => true,
    // Satıcı mağazası yalnızca admin tarafından veya /seller-applications/:id/approve ile oluşturulur
    create: isAdmin,
    update: ({ req: { user } }) => {
      if (user?.role === 'admin') return true
      if (user?.role === 'seller') return { owner: { equals: user.id } }
      return false
    },
    delete: isAdmin,
  },
  hooks: {
    beforeValidate: [
      ({ operation, data, req }) => {
        if (!data) return data

        // Boş string UNIQUE kısıtında çakışma üretmesin
        if (typeof data.taxId === 'string' && !data.taxId.trim()) data.taxId = null
        if (typeof data.payoutIban === 'string' && !data.payoutIban.trim()) data.payoutIban = null

        if (operation === 'create') {
          const owner = data.owner || req.user?.id
          if (req.user?.role !== 'admin') {
            data = { ...data, owner, status: 'pending', commissionRate: 10 }
          } else {
            data = { ...data, owner }
          }
        }
        return data
      },
    ],
    afterChange: [
      async ({ doc, previousDoc, req }) => {
        if ((req.context as any)?.skipSellerRoleSync) return doc
        if (doc.status === 'approved' && previousDoc?.status !== 'approved') {
          const ownerId = typeof doc.owner === 'object' ? doc.owner.id : doc.owner
          const ownerUser = await req.payload
            .findByID({
              collection: 'users',
              id: String(ownerId),
              depth: 0,
              overrideAccess: true,
              req,
            })
            .catch(() => null)

          // Admin veya support hesabının rolünü düşürme
          if (ownerUser && ownerUser.role === 'customer') {
            await req.payload.update({
              collection: 'users',
              id: String(ownerId),
              data: { role: 'seller' },
              overrideAccess: true,
              req,
            })
          }
        }
        return doc
      },
    ],
  },
  fields: [
    {
      name: 'owner',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      unique: true,
      index: true,
      access: { update: isAdmin },
    },
    { name: 'storeName', type: 'text', required: true, unique: true },
    { name: 'slug', type: 'text', required: true, unique: true, index: true },
    { name: 'description', type: 'textarea', label: 'Mağaza Açıklaması' },
    { name: 'contactEmail', type: 'email', label: 'İletişim E-posta' },
    { name: 'contactPhone', type: 'text', label: 'İletişim Telefonu' },
    {
      name: 'categories',
      type: 'relationship',
      relationTo: 'categories',
      hasMany: true,
      label: 'Satış Kategorileri',
    },
    {
      name: 'businessType',
      type: 'select',
      label: 'İşletme Türü',
      options: [
        { label: 'Bireysel / Şahıs', value: 'individual' },
        { label: 'Kurumsal / Şirket', value: 'company' },
      ],
    },
    { name: 'businessName', type: 'text', label: 'İşletme / Şirket Adı' },
    {
      name: 'businessAddress',
      type: 'textarea',
      label: 'İşletme Adresi',
      access: { read: isAdminOrOwner, update: isAdminOrOwner },
    },
    {
      name: 'taxId',
      type: 'text',
      required: false,
      unique: true,
      label: 'VKN / TCKN (Opsiyonel)',
      access: { read: isAdminOrOwner, update: isAdminOrOwner },
    },
    {
      name: 'commissionRate',
      type: 'number',
      required: true,
      defaultValue: 10,
      min: 0,
      max: 100,
      admin: { description: 'Yüzde (%) cinsinden komisyon oranı' },
      access: { update: isAdmin },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'pending',
      index: true,
      options: [
        { label: 'Onay Bekliyor', value: 'pending' },
        { label: 'Onaylandı', value: 'approved' },
        { label: 'Reddedildi', value: 'rejected' },
        { label: 'Askıya Alındı', value: 'suspended' },
      ],
      access: { update: isAdmin },
    },
    {
      name: 'payoutIban',
      type: 'text',
      required: false,
      label: 'IBAN (Opsiyonel)',
      access: { read: isAdminOrOwner, update: isAdminOrOwner },
    },
  ],
}