import type { CollectionConfig } from 'payload'
import { and, eq, ne } from '@payloadcms/db-postgres/drizzle'

export const Addresses: CollectionConfig = {
  slug: 'addresses',
  admin: {
    useAsTitle: 'title',
    hidden: ({ user }) => user?.role === 'seller',
  },
  access: {
    read: ({ req: { user } }) => {
      if (user?.role === 'admin' || user?.role === 'support') return true
      if (user) return { user: { equals: user.id } }
      return false
    },
    create: ({ req: { user } }) => Boolean(user),
    update: ({ req: { user } }) => {
      if (user?.role === 'admin') return true
      if (user) return { user: { equals: user.id } }
      return false
    },
    delete: ({ req: { user } }) => {
      if (user?.role === 'admin') return true
      if (user) return { user: { equals: user.id } }
      return false
    },
  },
  hooks: {
    beforeValidate: [
      ({ operation, data, req }) => {
        if (!data) return data
        if (operation === 'create') {
          if (req.user?.role !== 'admin') {
            data.user = req.user?.id
          } else if (!data.user && req.user) {
            data.user = req.user.id
          }
        }
        if (operation === 'update' && req.user?.role !== 'admin') {
          delete data.user
        }
        return data
      },
    ],
    afterChange: [
      async ({ doc, req }) => {
        if ((req.context as any)?.skipDefaultReset) return doc
        const userId = String(typeof doc.user === 'object' ? doc.user?.id : doc.user)
        if (!userId) return doc

        const clearFlag = async (field: 'isDefaultShipping' | 'isDefaultBilling') => {
          const others = await req.payload.find({
            collection: 'addresses',
            where: {
              and: [
                { user: { equals: userId } },
                { id: { not_equals: doc.id } },
                { [field]: { equals: true } },
              ],
            },
            depth: 0,
            pagination: false,
            overrideAccess: true,
            req,
          })
          for (const other of others.docs) {
            await req.payload.update({
              collection: 'addresses',
              id: other.id,
              data: { [field]: false },
              depth: 0,
              overrideAccess: true,
              req,
              context: { ...(req.context || {}), skipDefaultReset: true },
            })
          }
        }

        if (doc.isDefaultShipping) await clearFlag('isDefaultShipping')
        if (doc.isDefaultBilling) await clearFlag('isDefaultBilling')

        return doc
      },
    ],
  },
  endpoints: [
    // ───────────────────────── VARSAYILAN ADRES BELİRLE ─────────────────────────
    {
      path: '/:id/set-default',
      method: 'post',
      handler: async (req) => {
        if (!req.user) {
          return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        }

        const addressId = (req.routeParams as any)?.id as string
        const body =
          ((typeof req.json === 'function' ? await req.json().catch(() => ({})) : (req as any).data) ||
            {}) as any
        const target = body.target as 'shipping' | 'billing' | 'both'

        if (!addressId || !['shipping', 'billing', 'both'].includes(target)) {
          return Response.json({ error: 'Geçersiz adres veya varsayılan türü.' }, { status: 400 })
        }

        const db = (req.payload.db as any).drizzle
        const t = (req.payload.db as any).tables
        const now = new Date().toISOString()

        try {
          const updated = await db.transaction(async (tx: any) => {
            const [addr] = await tx
              .select()
              .from(t.addresses)
              .where(eq(t.addresses.id, String(addressId)))
              .for('update')

            if (
              !addr ||
              (req.user!.role !== 'admin' && String(addr.user) !== String(req.user!.id))
            ) {
              return { error: 'Adres bulunamadı.', status: 404 }
            }

            const ownerId = String(addr.user)
            const setShipping = target === 'shipping' || target === 'both'
            const setBilling = target === 'billing' || target === 'both'

            if (setShipping && addr.type === 'billing') {
              return {
                error: 'Fatura tipindeki adres varsayılan teslimat adresi yapılamaz. Önce tipini "Her ikisi" yapın.',
                status: 400,
              }
            }
            if (setBilling && addr.type === 'shipping') {
              return {
                error: 'Teslimat tipindeki adres varsayılan fatura adresi yapılamaz. Önce tipini "Her ikisi" yapın.',
                status: 400,
              }
            }

            if (setShipping) {
              await tx
                .update(t.addresses)
                .set({ isDefaultShipping: false, updatedAt: now })
                .where(and(eq(t.addresses.user, ownerId), ne(t.addresses.id, addr.id)))
            }
            if (setBilling) {
              await tx
                .update(t.addresses)
                .set({ isDefaultBilling: false, updatedAt: now })
                .where(and(eq(t.addresses.user, ownerId), ne(t.addresses.id, addr.id)))
            }

            const patch: Record<string, any> = { updatedAt: now }
            if (setShipping) patch.isDefaultShipping = true
            if (setBilling) patch.isDefaultBilling = true

            const [saved] = await tx
              .update(t.addresses)
              .set(patch)
              .where(eq(t.addresses.id, addr.id))
              .returning()

            return { doc: saved, status: 200 }
          })

          if ('error' in updated) {
            return Response.json({ error: updated.error }, { status: updated.status })
          }
          return Response.json({ ok: true, address: updated.doc })
        } catch (err) {
          req.payload.logger.error({ err, msg: 'Varsayılan adres güncellenemedi' })
          return Response.json({ error: 'Varsayılan adres güncellenemedi.' }, { status: 500 })
        }
      },
    },
  ],
  fields: [
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      index: true,
      access: {
        update: ({ req: { user } }) => user?.role === 'admin',
      },
    },
    { name: 'title', type: 'text', required: true, admin: { description: 'Örn: "Ev", "İş"' } },
    { name: 'fullName', type: 'text', required: true },
    { name: 'phone', type: 'text', required: true },
    {
      name: 'type',
      type: 'select',
      required: true,
      defaultValue: 'shipping',
      options: [
        { label: 'Teslimat', value: 'shipping' },
        { label: 'Fatura', value: 'billing' },
        { label: 'Her ikisi', value: 'both' },
      ],
    },
    { name: 'city', type: 'text', required: true },
    { name: 'district', type: 'text', required: true },
    { name: 'neighborhood', type: 'text', label: 'Mahalle' },
    { name: 'addressLine', type: 'textarea', required: true },
    { name: 'postalCode', type: 'text' },
    {
      name: 'isDefaultShipping',
      type: 'checkbox',
      defaultValue: false,
      index: true,
      label: 'Varsayılan Teslimat Adresi',
    },
    {
      name: 'isDefaultBilling',
      type: 'checkbox',
      defaultValue: false,
      index: true,
      label: 'Varsayılan Fatura Adresi',
    },
    {
      name: 'taxNumber',
      type: 'text',
      admin: { description: 'Kurumsal fatura için VKN/TCKN (opsiyonel).' },
    },
    { name: 'taxOffice', type: 'text' },
  ],
}