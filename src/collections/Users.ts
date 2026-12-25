import type { CollectionConfig } from 'payload'
import { eq, sql } from '@payloadcms/db-postgres/drizzle'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const readBody = async (req: any) =>
  ((typeof req.json === 'function' ? await req.json().catch(() => ({})) : req.data) || {}) as any

export const Users: CollectionConfig = {
  slug: 'users',
  auth: true,
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'firstName', 'lastName', 'role', 'status'],
  },
  access: {
    admin: ({ req: { user } }) => {
      return user?.role === 'admin' || user?.role === 'support'
    },
    create: () => true,
    read: ({ req: { user } }) => {
      if (!user) return false
      if (user.role === 'admin' || user.role === 'support') return true
      return { id: { equals: user.id } }
    },
    update: ({ req: { user } }) => {
      if (!user) return false
      if (user.role === 'admin' || user.role === 'support') return true
      return { id: { equals: user.id } }
    },
    delete: ({ req: { user } }) => user?.role === 'admin',
  },
  hooks: {
    beforeChange: [
      async ({ operation, data, originalDoc, req }) => {
        if (!data) return data

        if (operation === 'create') {
          const { totalDocs } = await req.payload.count({ collection: 'users' })

          if (totalDocs === 0) {
            data.role = 'admin'
          } else if (req.user?.role === 'admin') {
            // Admin panelden eklerken seçtiği rolü koru
          } else {
            data.role = 'customer'
          }
          return data
        }

        if (operation === 'update' && req.user && req.user.role !== 'admin') {
          // E-posta değişimini şifre doğrulamalı /change-email ucuna zorla
          if (
            typeof data.email === 'string' &&
            originalDoc?.email &&
            data.email.trim().toLowerCase() !== String(originalDoc.email).trim().toLowerCase() &&
            !(req.context as any)?.emailVerifiedByPassword
          ) {
            throw new Error('E-posta değişikliği için mevcut şifre doğrulaması gereklidir.')
          }

          // Şifre değişimini mevcut şifre doğrulamalı /change-password ucuna zorla
          if (data.password && !(req.context as any)?.passwordVerifiedByCurrent) {
            throw new Error('Şifre değişikliği için mevcut şifre doğrulaması gereklidir.')
          }
        }

        return data
      },
    ],
    beforeLogin: [
      ({ user }) => {
        if (user.status !== 'active') {
          throw new Error('Hesabınız aktif değil. Destek ile iletişime geçin.')
        }
        return user
      },
    ],
  },
  endpoints: [
    // ───────────────────────── HESABIM ÖZETİ ─────────────────────────
    {
      path: '/account-summary',
      method: 'get',
      handler: async (req) => {
        if (!req.user) {
          return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        }

        const db = (req.payload.db as any).drizzle
        const t = (req.payload.db as any).tables

        const [profile, orderStatsRows, addressCount, applicationRes, sellerRes] =
          await Promise.all([
            req.payload.findByID({
              collection: 'users',
              id: String(req.user.id),
              depth: 0,
              overrideAccess: true,
            }),
            db
              .select({
                total: sql<number>`count(*)::int`,
                pending: sql<number>`count(*) filter (where ${t.orders.status} in ('pending_payment', 'paid'))::int`,
                pendingPayment: sql<number>`count(*) filter (where ${t.orders.status} = 'pending_payment')::int`,
                completed: sql<number>`count(*) filter (where ${t.orders.status} = 'completed')::int`,
                cancelled: sql<number>`count(*) filter (where ${t.orders.status} = 'cancelled')::int`,
              })
              .from(t.orders)
              .where(eq(t.orders.customer, req.user.id)),
            req.payload.count({
              collection: 'addresses',
              where: { user: { equals: req.user.id } },
              overrideAccess: true,
            }),
            req.payload
              .find({
                collection: 'seller-applications',
                where: { applicant: { equals: req.user.id } },
                sort: '-createdAt',
                limit: 1,
                depth: 1,
                overrideAccess: true,
              })
              .catch(() => ({ docs: [] })),
            req.payload.find({
              collection: 'sellers',
              where: { owner: { equals: req.user.id } },
              limit: 1,
              depth: 0,
              overrideAccess: true,
            }),
          ])

        const stats = orderStatsRows?.[0] ?? {
          total: 0,
          pending: 0,
          pendingPayment: 0,
          completed: 0,
          cancelled: 0,
        }

        return Response.json({
          user: {
            id: profile.id,
            email: profile.email,
            firstName: profile.firstName,
            lastName: profile.lastName,
            phone: (profile as any).phone ?? null,
            birthDate: (profile as any).birthDate ?? null,
            role: profile.role,
            status: profile.status,
            createdAt: profile.createdAt,
          },
          orders: stats,
          addressesCount: addressCount.totalDocs ?? 0,
          sellerApplication: applicationRes.docs[0] ?? null,
          sellerStore: sellerRes.docs[0] ?? null,
        })
      },
    },

    // ───────────────────────── KİŞİSEL BİLGİ GÜNCELLE ─────────────────────────
    {
      path: '/profile',
      method: 'patch',
      handler: async (req) => {
        if (!req.user) {
          return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        }

        const body = await readBody(req)
        const patch: Record<string, any> = {}

        if (body.firstName !== undefined) {
          const val = String(body.firstName).trim()
          if (val.length < 2) {
            return Response.json({ error: 'Ad en az 2 karakter olmalıdır.' }, { status: 400 })
          }
          patch.firstName = val
        }

        if (body.lastName !== undefined) {
          const val = String(body.lastName).trim()
          if (val.length < 2) {
            return Response.json({ error: 'Soyad en az 2 karakter olmalıdır.' }, { status: 400 })
          }
          patch.lastName = val
        }

        if (body.phone !== undefined) {
          const val = String(body.phone ?? '').trim()
          if (val && !/^[0-9+\s()-]{7,20}$/.test(val)) {
            return Response.json({ error: 'Geçerli bir telefon numarası girin.' }, { status: 400 })
          }
          patch.phone = val || null
        }

        if (body.birthDate !== undefined) {
          if (!body.birthDate) {
            patch.birthDate = null
          } else {
            const parsed = new Date(body.birthDate)
            if (Number.isNaN(parsed.getTime()) || parsed.getTime() > Date.now()) {
              return Response.json({ error: 'Geçerli bir doğum tarihi girin.' }, { status: 400 })
            }
            patch.birthDate = parsed.toISOString()
          }
        }

        if (Object.keys(patch).length === 0) {
          return Response.json({ error: 'Güncellenecek alan bulunamadı.' }, { status: 400 })
        }

        const updated = await req.payload.update({
          collection: 'users',
          id: String(req.user.id),
          data: patch,
          depth: 0,
          overrideAccess: true,
        })

        return Response.json({
          ok: true,
          user: {
            id: updated.id,
            email: updated.email,
            firstName: updated.firstName,
            lastName: updated.lastName,
            phone: (updated as any).phone ?? null,
            birthDate: (updated as any).birthDate ?? null,
            role: updated.role,
            status: updated.status,
            createdAt: updated.createdAt,
          },
        })
      },
    },

    // ───────────────────────── E-POSTA DEĞİŞTİR (ŞİFRE DOĞRULAMALI) ─────────────────────────
    {
      path: '/change-email',
      method: 'post',
      handler: async (req) => {
        if (!req.user) {
          return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        }

        const { newEmail, currentPassword } = await readBody(req)
        const normalized = String(newEmail ?? '').trim().toLowerCase()

        if (!EMAIL_REGEX.test(normalized)) {
          return Response.json({ error: 'Geçerli bir e-posta adresi girin.' }, { status: 400 })
        }
        if (!currentPassword) {
          return Response.json(
            { error: 'E-posta değişikliği için mevcut şifrenizi girmelisiniz.' },
            { status: 400 },
          )
        }

        const currentUser = await req.payload.findByID({
          collection: 'users',
          id: String(req.user.id),
          depth: 0,
          overrideAccess: true,
        })

        if (normalized === String(currentUser.email).toLowerCase()) {
          return Response.json({ error: 'Yeni e-posta adresi mevcut adresinizle aynı.' }, { status: 400 })
        }

        try {
          await req.payload.login({
            collection: 'users',
            data: { email: currentUser.email, password: String(currentPassword) },
          })
        } catch {
          return Response.json({ error: 'Mevcut şifreniz hatalı.' }, { status: 401 })
        }

        const existing = await req.payload.find({
          collection: 'users',
          where: { email: { equals: normalized } },
          limit: 1,
          depth: 0,
          overrideAccess: true,
        })
        if (existing.docs.length > 0 && String(existing.docs[0].id) !== String(req.user.id)) {
          return Response.json({ error: 'Bu e-posta adresi başka bir hesapta kullanılıyor.' }, { status: 409 })
        }

        const updated = await req.payload.update({
          collection: 'users',
          id: String(req.user.id),
          data: { email: normalized },
          depth: 0,
          overrideAccess: true,
          context: { emailVerifiedByPassword: true },
        })

        return Response.json({
          ok: true,
          email: updated.email,
        })
      },
    },

    // ───────────────────────── ŞİFRE DEĞİŞTİR ─────────────────────────
    {
      path: '/change-password',
      method: 'post',
      handler: async (req) => {
        if (!req.user) {
          return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        }

        const { currentPassword, newPassword } = await readBody(req)
        if (!currentPassword || !newPassword) {
          return Response.json({ error: 'Mevcut ve yeni şifre alanları zorunludur.' }, { status: 400 })
        }
        if (String(newPassword).length < 8) {
          return Response.json({ error: 'Yeni şifre en az 8 karakter olmalıdır.' }, { status: 400 })
        }
        if (String(currentPassword) === String(newPassword)) {
          return Response.json({ error: 'Yeni şifre mevcut şifrenizden farklı olmalıdır.' }, { status: 400 })
        }

        const currentUser = await req.payload.findByID({
          collection: 'users',
          id: String(req.user.id),
          depth: 0,
          overrideAccess: true,
        })

        try {
          await req.payload.login({
            collection: 'users',
            data: { email: currentUser.email, password: String(currentPassword) },
          })
        } catch {
          return Response.json({ error: 'Mevcut şifreniz hatalı.' }, { status: 401 })
        }

        await req.payload.update({
          collection: 'users',
          id: String(req.user.id),
          data: { password: String(newPassword) },
          depth: 0,
          overrideAccess: true,
          context: { passwordVerifiedByCurrent: true },
        })

        return Response.json({ ok: true })
      },
    },
  ],
  fields: [
    {
      name: 'firstName',
      type: 'text',
      required: true,
    },
    {
      name: 'lastName',
      type: 'text',
      required: true,
    },
    {
      name: 'phone',
      type: 'text',
      label: 'Telefon',
    },
    {
      name: 'birthDate',
      type: 'date',
      label: 'Doğum Tarihi',
    },
    {
      name: 'role',
      type: 'select',
      required: true,
      defaultValue: 'customer',
      index: true,
      options: [
        { label: 'Admin', value: 'admin' },
        { label: 'Destek (Support)', value: 'support' },
        { label: 'Satıcı (Seller)', value: 'seller' },
        { label: 'Müşteri (Customer)', value: 'customer' },
      ],
      access: {
        update: ({ req: { user } }) => user?.role === 'admin',
      },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'active',
      options: [
        { label: 'Aktif', value: 'active' },
        { label: 'Pasif', value: 'inactive' },
        { label: 'Yasaklı', value: 'banned' },
      ],
      access: {
        update: ({ req: { user } }) => user?.role === 'admin' || user?.role === 'support',
      },
    },
  ],
}