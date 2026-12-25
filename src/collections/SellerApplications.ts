import type { CollectionConfig } from 'payload'
import { randomInt } from 'node:crypto'
import { eq, sql } from '@payloadcms/db-postgres/drizzle'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

class AppError extends Error {
    constructor(message: string, public status = 400) {
        super(message)
    }
}

const readBody = async (req: any) =>
    ((typeof req.json === 'function' ? await req.json().catch(() => ({})) : req.data) || {}) as any

const toSlug = (text: string, fallbackPrefix = 'magaza') =>
    text
        .replace(/Ğ/g, 'g').replace(/ğ/g, 'g')
        .replace(/Ü/g, 'u').replace(/ü/g, 'u')
        .replace(/Ş/g, 's').replace(/ş/g, 's')
        .replace(/İ/g, 'i').replace(/I/g, 'i').replace(/ı/g, 'i')
        .replace(/Ö/g, 'o').replace(/ö/g, 'o')
        .replace(/Ç/g, 'c').replace(/ç/g, 'c')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || `${fallbackPrefix}-${randomInt(1000, 9999)}`

export const SellerApplications: CollectionConfig = {
    slug: 'seller-applications',
    labels: {
        singular: 'Satıcı Başvurusu',
        plural: 'Satıcı Başvuruları',
    },
    admin: {
        useAsTitle: 'applicationNumber',
        defaultColumns: [
            'applicationNumber',
            'storeName',
            'fullName',
            'email',
            'status',
            'createdAt',
        ],
        hidden: ({ user }) => user?.role !== 'admin',
    },
    access: {
        read: ({ req: { user } }) => {
            if (!user) return false
            if (user.role === 'admin') return true
            if (user.role === 'support') return false
            return { applicant: { equals: user.id } }
        },
        // Başvurular yalnızca /api/seller-applications/submit üzerinden doğrulanarak oluşturulur
        create: () => false,
        // Durum geçişleri yalnızca /approve ve /reject transaction uçlarından yapılır
        update: () => false,
        delete: ({ req: { user } }) => user?.role === 'admin',
    },
    endpoints: [
        // ───────────────────────── BAŞVURU GÖNDER ─────────────────────────
        {
            path: '/submit',
            method: 'post',
            handler: async (req) => {
                if (!req.user) {
                    return Response.json({ error: 'Başvuru için giriş yapmalısınız.' }, { status: 401 })
                }

                const body = await readBody(req)
                const storeName = String(body.storeName ?? '').trim()
                const fullName = String(body.fullName ?? '').trim()
                const email = String(body.email ?? '').trim().toLowerCase()
                const phone = String(body.phone ?? '').trim()
                const description = String(body.description ?? '').trim()
                const businessType = String(body.businessType ?? 'individual')
                const businessName = String(body.businessName ?? '').trim()
                const taxId = String(body.taxId ?? '').trim()
                const businessAddress = String(body.businessAddress ?? '').trim()
                const payoutIban = String(body.payoutIban ?? '').trim()

                const rawCategories = Array.isArray(body.categories) ? body.categories : []
                const categoryIds = [...new Set(rawCategories.map((c: any) => String(c)).filter(Boolean))]

                const rawCustom = Array.isArray(body.customCategories) ? body.customCategories : []
                const seenCustom = new Set<string>()
                const customCategories: string[] = []
                for (const item of rawCustom) {
                    const clean = String(item ?? '').trim().replace(/\s+/g, ' ')
                    if (clean.length < 2 || clean.length > 60) continue
                    const key = clean.toLocaleLowerCase('tr-TR')
                    if (seenCustom.has(key)) continue
                    seenCustom.add(key)
                    customCategories.push(clean)
                    if (customCategories.length >= 10) break
                }
                if (storeName.length < 2) {
                    return Response.json({ error: 'Mağaza adı en az 2 karakter olmalıdır.' }, { status: 400 })
                }
                if (fullName.length < 3) {
                    return Response.json({ error: 'Ad ve soyad alanı zorunludur.' }, { status: 400 })
                }
                if (!EMAIL_REGEX.test(email)) {
                    return Response.json({ error: 'Geçerli bir iletişim e-posta adresi girin.' }, { status: 400 })
                }
                if (!/^[0-9+\s()-]{7,20}$/.test(phone)) {
                    return Response.json({ error: 'Geçerli bir telefon numarası girin.' }, { status: 400 })
                }
                if (categoryIds.length === 0 && customCategories.length === 0) {
                    return Response.json(
                        { error: 'En az bir satış kategorisi seçmeli veya yeni kategori eklemelisiniz.' },
                        { status: 400 },
                    )
                }
                if (description.length < 15) {
                    return Response.json(
                        { error: 'Lütfen mağazanız ve satacağınız ürünler hakkında en az 15 karakterlik açıklama yazın.' },
                        { status: 400 },
                    )
                }
                if (!['individual', 'company'].includes(businessType)) {
                    return Response.json({ error: 'Geçersiz işletme türü.' }, { status: 400 })
                }
                if (businessType === 'company' && businessName.length < 2) {
                    return Response.json({ error: 'Kurumsal başvuruda işletme/şirket adı zorunludur.' }, { status: 400 })
                }

                // 1) Mevcut mağaza kontrolü
                const existingSeller = await req.payload.find({
                    collection: 'sellers',
                    where: { owner: { equals: req.user.id } },
                    limit: 1,
                    depth: 0,
                    overrideAccess: true,
                })
                if (existingSeller.docs.length > 0) {
                    const st = existingSeller.docs[0].status
                    if (st === 'approved') {
                        return Response.json({ error: 'Zaten onaylanmış bir satıcı mağazanız bulunuyor.' }, { status: 409 })
                    }
                    if (st === 'suspended') {
                        return Response.json(
                            { error: 'Mevcut mağazanız askıya alınmış durumda. Lütfen destek ekibiyle iletişime geçin.' },
                            { status: 409 },
                        )
                    }
                }

                // 2) Bekleyen başvuru kontrolü
                const pendingRes = await req.payload.find({
                    collection: 'seller-applications',
                    where: {
                        and: [
                            { applicant: { equals: req.user.id } },
                            { status: { equals: 'pending' } },
                        ],
                    },
                    limit: 1,
                    depth: 0,
                    overrideAccess: true,
                })
                if (pendingRes.docs.length > 0) {
                    return Response.json(
                        { error: 'Zaten incelenmeyi bekleyen bir satıcı başvurunuz var.' },
                        { status: 409 },
                    )
                }

                // 3) Mağaza adı müsaitlik kontrolü
                const storeNameCheck = await req.payload.find({
                    collection: 'sellers',
                    where: { storeName: { equals: storeName } },
                    limit: 1,
                    depth: 0,
                    overrideAccess: true,
                })
                if (
                    storeNameCheck.docs.length > 0 &&
                    String(
                        typeof storeNameCheck.docs[0].owner === 'object'
                            ? storeNameCheck.docs[0].owner.id
                            : storeNameCheck.docs[0].owner,
                    ) !== String(req.user.id)
                ) {
                    return Response.json(
                        { error: 'Bu mağaza adı başka bir satıcı tarafından kullanılıyor.' },
                        { status: 409 },
                    )
                }

                // 4) Kategori ID doğrulaması (mevcut Categories koleksiyonundan)
                const validCats = await req.payload.find({
                    collection: 'categories',
                    where: { id: { in: categoryIds } },
                    pagination: false,
                    depth: 0,
                    overrideAccess: true,
                })
                if (validCats.docs.length !== categoryIds.length) {
                    return Response.json({ error: 'Seçilen kategorilerden biri geçersiz.' }, { status: 400 })
                }

                const applicationNumber = `APP-${new Date().getFullYear()}-${randomInt(100000, 999999)}`

                try {
                    const created = await req.payload.create({
                        collection: 'seller-applications',
                        data: {
                            applicationNumber,
                            applicant: req.user.id,
                            storeName,
                            fullName,
                            email,
                            phone,
                            // ⬇️ Sadece şu satırı bulup değiştir:
                            // categories: categoryIds,
                            categories: categoryIds.length > 0 ? categoryIds : undefined, // ⬅️ yeni
                            customCategories,                                               // ⬅️ yeni
                            description,
                            businessType,
                            businessName: businessName || undefined,
                            taxId: taxId || undefined,
                            businessAddress: businessAddress || undefined,
                            payoutIban: payoutIban || undefined,
                            status: 'pending',
                        } as any,
                        depth: 1,
                        overrideAccess: true,
                    })

                    return Response.json({
                        ok: true,
                        application: created,
                    })
                } catch (err: any) {
                    const pgCode = err?.code || err?.cause?.code
                    if (pgCode === '23505') {
                        return Response.json(
                            { error: 'Zaten bekleyen bir satıcı başvurunuz bulunuyor.' },
                            { status: 409 },
                        )
                    }
                    req.payload.logger.error({ err, msg: 'Satıcı başvurusu kaydedilemedi' })
                    return Response.json({ error: 'Başvuru oluşturulamadı.' }, { status: 500 })
                }
            },
        },

        // ───────────────────────── ADMIN: BAŞVURUYU ONAYLA (TRANSACTION) ─────────────────────────
        {
            path: '/:id/approve',
            method: 'post',
            handler: async (req) => {
                if (!req.user) {
                    return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
                }
                if (req.user.role !== 'admin') {
                    return Response.json({ error: 'Bu işlem için admin yetkisi gereklidir.' }, { status: 403 })
                }

                const applicationId = (req.routeParams as any)?.id as string
                if (!applicationId) {
                    return Response.json({ error: 'Başvuru ID zorunlu.' }, { status: 400 })
                }

                // Kategori ilişkilerini transaction dışında oku
                const appDoc: any = await req.payload
                    .findByID({
                        collection: 'seller-applications',
                        id: String(applicationId),
                        depth: 0,
                        overrideAccess: true,
                    })
                    .catch(() => null)

                if (!appDoc) {
                    return Response.json({ error: 'Başvuru bulunamadı.' }, { status: 404 })
                }

                const categoryIds = Array.isArray(appDoc.categories)

                    ? appDoc.categories.map((c: any) => String(typeof c === 'object' ? c.id : c))
                    : []
                const customCategoryNames: string[] = Array.isArray(appDoc.customCategories)
                    ? appDoc.customCategories
                        .map((c: any) => String(c ?? '').trim().replace(/\s+/g, ' '))
                        .filter((c: string) => c.length >= 2)
                    : []
                const db = (req.payload.db as any).drizzle
                const t = (req.payload.db as any).tables
                const now = new Date().toISOString()

                try {
                    const txResult = await db.transaction(async (tx: any) => {
                        const [appRow] = await tx
                            .select()
                            .from(t.seller_applications)
                            .where(eq(t.seller_applications.id, String(applicationId)))
                            .for('update')

                        if (!appRow) throw new AppError('Başvuru bulunamadı.', 404)
                        if (appRow.status !== 'pending') {
                            throw new AppError('Yalnızca beklemedeki başvurular onaylanabilir.', 409)
                        }

                        const applicantId = String(appRow.applicant)
                        const [applicantRow] = await tx
                            .select({ id: t.users.id, role: t.users.role })
                            .from(t.users)
                            .where(eq(t.users.id, applicantId))
                            .for('update')

                        if (!applicantRow) throw new AppError('Başvuru sahibi kullanıcı bulunamadı.', 404)

                        const [existingSeller] = await tx
                            .select()
                            .from(t.sellers)
                            .where(eq(t.sellers.owner, applicantId))
                            .for('update')

                        let sellerId: string

                        if (existingSeller) {
                            const [updatedSeller] = await tx
                                .update(t.sellers)
                                .set({
                                    status: 'approved',
                                    storeName: appRow.storeName,
                                    description: appRow.description || existingSeller.description,
                                    contactEmail: appRow.email || existingSeller.contactEmail,
                                    contactPhone: appRow.phone || existingSeller.contactPhone,
                                    businessType: appRow.businessType || existingSeller.businessType,
                                    businessName: appRow.businessName || existingSeller.businessName,
                                    businessAddress: appRow.businessAddress || existingSeller.businessAddress,
                                    taxId: appRow.taxId || existingSeller.taxId || null,
                                    payoutIban: appRow.payoutIban || existingSeller.payoutIban || null,
                                    updatedAt: now,
                                })
                                .where(eq(t.sellers.id, existingSeller.id))
                                .returning({ id: t.sellers.id })
                            sellerId = String(updatedSeller.id)
                        } else {
                            let baseSlug = toSlug(String(appRow.storeName))
                            const [slugCollision] = await tx
                                .select({ id: t.sellers.id })
                                .from(t.sellers)
                                .where(eq(t.sellers.slug, baseSlug))
                                .limit(1)
                            if (slugCollision) {
                                baseSlug = `${baseSlug}-${randomInt(100, 999)}`
                            }

                            const [createdSeller] = await tx
                                .insert(t.sellers)
                                .values({
                                    owner: applicantId,
                                    storeName: appRow.storeName,
                                    slug: baseSlug,
                                    description: appRow.description || null,
                                    contactEmail: appRow.email || null,
                                    contactPhone: appRow.phone || null,
                                    businessType: appRow.businessType || 'individual',
                                    businessName: appRow.businessName || null,
                                    businessAddress: appRow.businessAddress || null,
                                    taxId: appRow.taxId || null,
                                    payoutIban: appRow.payoutIban || null,
                                    commissionRate: 10,
                                    status: 'approved',
                                    createdAt: now,
                                    updatedAt: now,
                                })
                                .returning({ id: t.sellers.id })
                            sellerId = String(createdSeller.id)
                        }

                        // Admin ve support rollerini düşürmeden sadece customer -> seller yükseltmesi yap
                        if (applicantRow.role === 'customer') {
                            await tx
                                .update(t.users)
                                .set({ role: 'seller', updatedAt: now })
                                .where(eq(t.users.id, applicantId))
                        }

                        await tx
                            .update(t.seller_applications)
                            .set({
                                status: 'approved',
                                rejectionReason: null,
                                reviewedBy: req.user!.id,
                                reviewedAt: now,
                                createdSeller: sellerId,
                                updatedAt: now,
                            })
                            .where(eq(t.seller_applications.id, appRow.id))

                        return { sellerId }
                    })

                    // Özel önerilen kategorileri oluştur (varsa eskisini kullan) ve hasMany ilişkilerini eşitle
                    const allCategoryIds = new Set<string>(categoryIds)
                    const failedCustomCategories: string[] = []

                    for (const rawName of customCategoryNames) {
                        const slug = toSlug(rawName, 'kategori')
                        try {
                            const existingCat = await req.payload.find({
                                collection: 'categories',
                                where: { slug: { equals: slug } },
                                limit: 1,
                                depth: 0,
                                overrideAccess: true,
                            })

                            if (existingCat.docs.length > 0) {
                                allCategoryIds.add(String(existingCat.docs[0].id))
                            } else {
                                const createdCat = await req.payload.create({
                                    collection: 'categories',
                                    data: { name: rawName, slug } as any,
                                    depth: 0,
                                    overrideAccess: true,
                                })
                                allCategoryIds.add(String(createdCat.id))
                            }
                        } catch (catErr) {
                            failedCustomCategories.push(rawName)
                            req.payload.logger.error({
                                err: catErr,
                                msg: `Özel kategori oluşturulamadı: ${rawName}`,
                            })
                        }
                    }

                    const finalCategoryIds = [...allCategoryIds]
                    if (finalCategoryIds.length > 0) {
                        await req.payload.update({
                            collection: 'sellers',
                            id: txResult.sellerId,
                            data: { categories: finalCategoryIds } as any,
                            depth: 0,
                            overrideAccess: true,
                            context: { skipSellerRoleSync: true },
                        })
                    }

                    return Response.json({
                        ok: true,
                        sellerId: txResult.sellerId,
                        status: 'approved',
                        failedCustomCategories,
                    })

                    return Response.json({ ok: true, sellerId: txResult.sellerId, status: 'approved' })
                } catch (err: any) {
                    const pgCode = err?.code || err?.cause?.code
                    if (pgCode === '23505') {
                        return Response.json(
                            { error: 'Mağaza adı, slug veya vergi numarası başka bir mağazada zaten kayıtlı.' },
                            { status: 409 },
                        )
                    }
                    const status = err instanceof AppError ? err.status : 500
                    if (status === 500) req.payload.logger.error({ err, msg: 'Satıcı başvurusu onaylanamadı' })
                    return Response.json(
                        { error: status === 500 ? 'Başvuru onaylanamadı.' : err.message },
                        { status },
                    )
                }
            },
        },

        // ───────────────────────── ADMIN: BAŞVURUYU REDDET (TRANSACTION) ─────────────────────────
        {
            path: '/:id/reject',
            method: 'post',
            handler: async (req) => {
                if (!req.user) {
                    return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
                }
                if (req.user.role !== 'admin') {
                    return Response.json({ error: 'Bu işlem için admin yetkisi gereklidir.' }, { status: 403 })
                }

                const applicationId = (req.routeParams as any)?.id as string
                const { rejectionReason } = await readBody(req)
                const reason = String(rejectionReason ?? '').trim()

                if (reason.length < 5) {
                    return Response.json(
                        { error: 'Lütfen en az 5 karakterlik bir ret gerekçesi girin.' },
                        { status: 400 },
                    )
                }

                const db = (req.payload.db as any).drizzle
                const t = (req.payload.db as any).tables
                const now = new Date().toISOString()

                try {
                    await db.transaction(async (tx: any) => {
                        const [appRow] = await tx
                            .select({ id: t.seller_applications.id, status: t.seller_applications.status })
                            .from(t.seller_applications)
                            .where(eq(t.seller_applications.id, String(applicationId)))
                            .for('update')

                        if (!appRow) throw new AppError('Başvuru bulunamadı.', 404)
                        if (appRow.status !== 'pending') {
                            throw new AppError('Yalnızca beklemedeki başvurular reddedilebilir.', 409)
                        }

                        await tx
                            .update(t.seller_applications)
                            .set({
                                status: 'rejected',
                                rejectionReason: reason,
                                reviewedBy: req.user!.id,
                                reviewedAt: now,
                                updatedAt: now,
                            })
                            .where(eq(t.seller_applications.id, appRow.id))
                    })

                    return Response.json({ ok: true, status: 'rejected', rejectionReason: reason })
                } catch (err: any) {
                    const status = err instanceof AppError ? err.status : 500
                    if (status === 500) req.payload.logger.error({ err, msg: 'Satıcı başvurusu reddedilemedi' })
                    return Response.json(
                        { error: status === 500 ? 'Başvuru reddedilemedi.' : err.message },
                        { status },
                    )
                }
            },
        },

        // ───────────────────────── ADMIN: KATEGORİ FİLTRELİ LİSTE (OPSİYONEL) ─────────────────────────
        {
            path: '/stats',
            method: 'get',
            handler: async (req) => {
                if (!req.user || req.user.role !== 'admin') {
                    return Response.json({ error: 'Yetkisiz.' }, { status: 403 })
                }
                const db = (req.payload.db as any).drizzle
                const t = (req.payload.db as any).tables
                const [rows] = await db.select({
                    all: sql<number>`count(*)::int`,
                    pending: sql<number>`count(*) filter (where ${t.seller_applications.status} = 'pending')::int`,
                    approved: sql<number>`count(*) filter (where ${t.seller_applications.status} = 'approved')::int`,
                    rejected: sql<number>`count(*) filter (where ${t.seller_applications.status} = 'rejected')::int`,
                }).from(t.seller_applications)

                return Response.json(rows || { all: 0, pending: 0, approved: 0, rejected: 0 })
            },
        },
    ],
    fields: [
        {
            name: 'adminActions',
            type: 'ui',
            admin: {
                position: 'sidebar',
                components: {
                    Field: '/components/admin/SellerApplicationActions#SellerApplicationActions',
                },
            },
        },
        {
            name: 'applicationNumber',
            type: 'text',
            required: true,
            unique: true,
            index: true,
            label: 'Başvuru No',
            admin: { readOnly: true },
        },
        {
            name: 'applicant',
            type: 'relationship',
            relationTo: 'users',
            required: true,
            index: true,
            label: 'Başvuru Sahibi',
            admin: { readOnly: true },
        },
        { name: 'storeName', type: 'text', required: true, label: 'Mağaza Adı', admin: { readOnly: true } },
        { name: 'fullName', type: 'text', required: true, label: 'Ad Soyad', admin: { readOnly: true } },
        { name: 'email', type: 'email', required: true, label: 'İletişim E-posta', admin: { readOnly: true } },
        { name: 'phone', type: 'text', required: true, label: 'Telefon', admin: { readOnly: true } },
        {
            name: 'categories',
            type: 'relationship',
            relationTo: 'categories',
            hasMany: true,
            required: false,
            label: 'Mevcut Satış Kategorileri',
            admin: { readOnly: true },
        },
        {
            name: 'customCategories',
            type: 'json',
            label: 'Önerilen Yeni Kategoriler',
            admin: {
                readOnly: true,
                description:
                    'Başvuru sahibinin listede olmadığı için eklediği yeni kategoriler. Onaylandığında otomatik olarak kategorilere eklenir.',
            },
        },
        {
            name: 'description',
            type: 'textarea',
            required: true,
            label: 'Başvuru Açıklaması',
            admin: { readOnly: true },
        },
        {
            name: 'businessType',
            type: 'select',
            required: true,
            defaultValue: 'individual',
            label: 'İşletme Türü',
            options: [
                { label: 'Bireysel / Şahıs', value: 'individual' },
                { label: 'Kurumsal / Şirket', value: 'company' },
            ],
            admin: { readOnly: true },
        },
        { name: 'businessName', type: 'text', label: 'İşletme Adı', admin: { readOnly: true } },
        {
            name: 'taxId',
            type: 'text',
            label: 'Vergi No / VKN (Opsiyonel)',
            admin: { readOnly: true },
        },
        {
            name: 'businessAddress',
            type: 'textarea',
            label: 'İşletme Adresi',
            admin: { readOnly: true },
        },
        {
            name: 'payoutIban',
            type: 'text',
            label: 'IBAN (Opsiyonel)',
            admin: { readOnly: true },
        },
        {
            name: 'status',
            type: 'select',
            required: true,
            defaultValue: 'pending',
            index: true,
            label: 'Başvuru Durumu',
            options: [
                { label: 'Beklemede', value: 'pending' },
                { label: 'Onaylandı', value: 'approved' },
                { label: 'Reddedildi', value: 'rejected' },
            ],
            admin: { readOnly: true },
        },
        {
            name: 'rejectionReason',
            type: 'textarea',
            label: 'Ret Gerekçesi',
            admin: { readOnly: true },
        },
        {
            name: 'reviewedBy',
            type: 'relationship',
            relationTo: 'users',
            label: 'İnceleyen Admin',
            admin: { readOnly: true },
        },
        {
            name: 'reviewedAt',
            type: 'date',
            label: 'İnceleme Tarihi',
            admin: { readOnly: true },
        },
        {
            name: 'createdSeller',
            type: 'relationship',
            relationTo: 'sellers',
            label: 'Oluşturulan Mağaza',
            admin: { readOnly: true },
        },
    ],
}