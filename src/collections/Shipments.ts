// src/collections/Shipments.ts
import type { Access, CollectionConfig, Where } from 'payload'
import { randomInt } from 'node:crypto'
import { and, eq } from '@payloadcms/db-postgres/drizzle'
import { getOwnOrderIds } from '../access/orderScope'
import { getOwnSellerId } from '../access/sellerScope'
import { autoPromoteShipmentIfDue } from '../utils/shipmentAutoProgress'

const STATUS_LABELS: Record<string, string> = {
  label_created: 'Sipariş alındı, satıcının hazırlaması bekleniyor',
  in_transit: 'Kargoya verildi, transfer merkezinde',
  out_for_delivery: 'Dağıtıma çıktı, kurye yolda',
  delivered: 'Teslimat kodu doğrulandı ve teslim edildi',
  failed: 'Teslimat başarısız oldu',
}

const DEFAULT_CARRIERS = ['Yurtiçi Kargo', 'Aras Kargo', 'MNG Kargo', 'Hepsijet']

class SimError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

const readBody = async (req: any) =>
  ((typeof req.json === 'function' ? await req.json().catch(() => ({})) : req.data) || {}) as any

const readAccess: Access = async ({ req }) => {
  if (req.user?.role === 'admin' || req.user?.role === 'support') return true

  if (req.user?.role === 'seller') {
    const [sellerId, orderIds] = await Promise.all([
      getOwnSellerId(req),
      getOwnOrderIds(req),
    ])

    const conditions: Where[] = []
    if (sellerId) conditions.push({ seller: { equals: sellerId } })
    if (orderIds && orderIds.length > 0) conditions.push({ order: { in: orderIds } })

    if (conditions.length === 0) return false
    if (conditions.length === 1) return conditions[0]
    return { or: conditions } as Where
  }

  if (req.user?.role === 'customer') {
    const orderIds = await getOwnOrderIds(req)
    if (!orderIds || orderIds.length === 0) return false

    const query: Where = {
      order: { in: orderIds },
    }
    return query
  }

  return false
}

export const Shipments: CollectionConfig = {
  slug: 'shipments',
  admin: { useAsTitle: 'id' },
  access: {
    read: readAccess,
    create: ({ req: { user } }) => Boolean(user?.role === 'admin'),
    update: async ({ req }) => {
      if (req.user?.role === 'admin' || req.user?.role === 'support') return true
      if (req.user?.role === 'seller') {
        const sellerId = await getOwnSellerId(req)
        if (!sellerId) return false

        const query: Where = {
          seller: { equals: sellerId },
        }
        return query
      }
      return false
    },
    delete: ({ req: { user } }) => Boolean(user?.role === 'admin'),
  },
  hooks: {
    afterRead: [
      async ({ doc, req }) => {
        if (!doc?.id || doc.status !== 'in_transit') return doc
        if ((req as any)?.transactionID) return doc
        if (!doc.trackingHistory && !doc.updatedAt) return doc
        const db = (req.payload.db as any)?.drizzle
        const t = (req.payload.db as any)?.tables
        if (!db || !t?.shipments) return doc
        return autoPromoteShipmentIfDue(db, t, doc, req.payload.logger)
      },
    ],
    beforeChange: [
      async ({ operation, data, originalDoc, req }) => {
        if (!data) return data
        const now = new Date().toISOString()

        if (operation === 'create') {
          if (!data.deliveryCode) {
            data.deliveryCode = String(randomInt(100000, 999999))
          }

          if (data.order && (!data.orderNumber || !data.shippingAddress)) {
            const orderId = typeof data.order === 'object' ? data.order.id : data.order
            const ord = await req.payload
              .findByID({
                collection: 'orders',
                id: String(orderId),
                depth: 0,
                overrideAccess: true,
                req,
              })
              .catch(() => null)
            if (ord) {
              if (!data.orderNumber) data.orderNumber = ord.orderNumber
              if (!data.shippingAddress) data.shippingAddress = ord.shippingAddress
            }
          }

          const initialStatus = data.status || 'label_created'
          if (!Array.isArray(data.trackingHistory) || data.trackingHistory.length === 0) {
            data.trackingHistory = [
              {
                status: initialStatus,
                label: STATUS_LABELS[initialStatus] ?? initialStatus,
                timestamp: now,
              },
            ]
          }
        }

        if (operation === 'update') {
          if (!data.deliveryCode && !originalDoc?.deliveryCode) {
            data.deliveryCode = String(randomInt(100000, 999999))
          }

          if (
            data.status === 'out_for_delivery' &&
            originalDoc?.status !== 'out_for_delivery' &&
            req.user?.role === 'seller'
          ) {
            throw new Error('Dağıtıma çıkma adımı kargoya verildikten 2 dakika sonra otomatik gerçekleşir.')
          }

          if (
            data.status === 'delivered' &&
            originalDoc?.status !== 'delivered' &&
            req.user?.role === 'seller' &&
            !(req.context as any)?.codeVerified
          ) {
            throw new Error('Teslimat onayı yalnızca sipariş sahibi tarafından teslimat kodu girilerek tamamlanabilir.')
          }

          if (data.status && data.status !== originalDoc?.status) {
            const prevHistory = Array.isArray(originalDoc?.trackingHistory)
              ? originalDoc.trackingHistory
              : []
            const carrierName = data.carrier || originalDoc?.carrier
            const trackNo = data.trackingNumber || originalDoc?.trackingNumber
            const defaultShipLabel =
              data.status === 'in_transit' && carrierName && trackNo
                ? `${carrierName} (${trackNo}) ile yola çıktı`
                : STATUS_LABELS[data.status] || data.status
            const customNote = (req.context as any)?.trackingNote

            data.trackingHistory = [
              ...prevHistory,
              {
                status: data.status,
                label: customNote || defaultShipLabel,
                timestamp: now,
              },
            ]
            if (data.status === 'delivered' && !data.deliveredAt) {
              data.deliveredAt = now
            }
          }
        }

        return data
      },
    ],
    afterChange: [
      async ({ doc, previousDoc, req }) => {
        if ((req.context as any)?.skipShipmentSync) return doc
        if (doc.status === previousDoc?.status) return doc

        let targetItemStatus: string | null = null
        if (doc.status === 'in_transit' || doc.status === 'out_for_delivery') targetItemStatus = 'shipped'
        else if (doc.status === 'delivered') targetItemStatus = 'delivered'

        if (!targetItemStatus) return doc

        const orderId = String(typeof doc.order === 'object' ? doc.order.id : doc.order)
        const sellerId = String(typeof doc.seller === 'object' ? doc.seller.id : doc.seller)
        const syncCtx = { ...(req.context || {}), skipOrderSync: true }

        const itemsRes = await req.payload.find({
          collection: 'order-items',
          where: {
            and: [{ order: { equals: orderId } }, { seller: { equals: sellerId } }],
          },
          pagination: false,
          depth: 0,
          overrideAccess: true,
          req,
        })

        for (const item of itemsRes.docs) {
          if (['cancelled', 'refunded'].includes(item.itemStatus)) continue
          if (item.itemStatus !== targetItemStatus) {
            await req.payload.update({
              collection: 'order-items',
              id: item.id,
              data: { itemStatus: targetItemStatus as any },
              depth: 0,
              overrideAccess: true,
              req,
              context: syncCtx,
            })
          }
        }

        if (doc.status === 'delivered') {
          const allOrderItems = await req.payload.find({
            collection: 'order-items',
            where: { order: { equals: orderId } },
            pagination: false,
            depth: 0,
            overrideAccess: true,
            req,
          })

          const allDone = allOrderItems.docs.every((i: any) =>
            ['delivered', 'cancelled', 'refunded'].includes(i.itemStatus),
          )

          if (allDone) {
            const ord = await req.payload
              .findByID({
                collection: 'orders',
                id: orderId,
                depth: 0,
                overrideAccess: true,
                req,
              })
              .catch(() => null)
            if (ord && ord.status !== 'completed' && ord.status !== 'cancelled') {
              await req.payload.update({
                collection: 'orders',
                id: orderId,
                data: { status: 'completed' },
                depth: 0,
                overrideAccess: true,
                req,
                context: syncCtx,
              })
            }
          }
        }

        return doc
      },
    ],
  },
  endpoints: [
    {
      path: '/simulate',
      method: 'post',
      handler: async (req) => {
        if (!req.user) {
          return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        }

        const { orderId, shipmentId, action, deliveryCode, carrier, trackingNumber } = await readBody(req)
        if (!action) {
          return Response.json({ error: 'action parametresi zorunlu.' }, { status: 400 })
        }

        const isStaff = req.user.role === 'admin' || req.user.role === 'support'

        if (!isStaff && action === 'out_for_delivery') {
          return Response.json(
            { error: 'Dağıtıma çıkma adımı kargoya verildikten 2 dakika sonra otomatik gerçekleşir.' },
            { status: 403 },
          )
        }

        if (!isStaff && action !== 'deliver' && req.user.role !== 'seller') {
          return Response.json(
            { error: 'Kargo süreci güncellemeleri yalnızca satıcı tarafından yapılabilir.' },
            { status: 403 },
          )
        }

        if (!shipmentId && !orderId) {
          return Response.json({ error: 'orderId veya shipmentId zorunlu.' }, { status: 400 })
        }

        const db = (req.payload.db as any).drizzle
        const t = (req.payload.db as any).tables
        const now = new Date().toISOString()

        try {
          const ownSellerId = !isStaff && action !== 'deliver' ? await getOwnSellerId(req) : null

          const updatedDocs = await db.transaction(async (tx: any) => {
            let targets: any[] = []

            if (shipmentId) {
              const [single] = await tx
                .select()
                .from(t.shipments)
                .where(eq(t.shipments.id, String(shipmentId)))
                .for('update')
              if (!single) throw new SimError('Kargo kaydı bulunamadı.', 404)
              targets = [single]
            } else {
              const [ord] = await tx
                .select({
                  id: t.orders.id,
                  orderNumber: t.orders.orderNumber,
                  customer: t.orders.customer,
                  shippingAddress: t.orders.shippingAddress,
                })
                .from(t.orders)
                .where(eq(t.orders.id, String(orderId)))
                .limit(1)
              if (!ord) throw new SimError('Sipariş bulunamadı.', 404)

              if (!isStaff && action === 'deliver' && String(ord.customer) !== String(req.user!.id)) {
                throw new SimError('Bu sipariş size ait değil.', 403)
              }

              const existing = await tx
                .select()
                .from(t.shipments)
                .where(eq(t.shipments.order, String(orderId)))
                .for('update')

              if (existing.length > 0) {
                targets = existing
              } else {
                const orderItems = await tx
                  .select({ seller: t.order_items.seller })
                  .from(t.order_items)
                  .where(eq(t.order_items.order, String(orderId)))

                const sellerIds = [...new Set(orderItems.map((i: any) => String(i.seller)))]
                for (const sId of sellerIds) {
                  const [created] = await tx
                    .insert(t.shipments)
                    .values({
                      order: String(orderId),
                      seller: sId,
                      orderNumber: ord.orderNumber,
                      shippingAddress: ord.shippingAddress,
                      status: 'label_created',
                      deliveryCode: String(randomInt(100000, 999999)),
                      trackingHistory: [
                        {
                          status: 'label_created',
                          label: STATUS_LABELS.label_created,
                          timestamp: now,
                        },
                      ],
                      createdAt: now,
                      updatedAt: now,
                    })
                    .returning()
                  targets.push(created)
                }
              }
            }

            // İşlem bazlı sahiplik kontrolü
            for (const sh of targets) {
              if (isStaff) continue
              const shOrderId = String(sh.order)
              const shSellerId = String(sh.seller)

              if (action === 'deliver') {
                const [ordOwner] = await tx
                  .select({ customer: t.orders.customer })
                  .from(t.orders)
                  .where(eq(t.orders.id, shOrderId))
                  .limit(1)
                if (!ordOwner || String(ordOwner.customer) !== String(req.user!.id)) {
                  throw new SimError('Bu sipariş size ait değil.', 403)
                }
              } else if (!ownSellerId || String(ownSellerId) !== shSellerId) {
                throw new SimError('Bu kargo mağazanıza ait değil.', 403)
              }
            }

            const results: any[] = []

            for (const sh of targets) {
              const shOrderId = String(sh.order)
              const shSellerId = String(sh.seller)
              const currentCode = sh.deliveryCode || String(randomInt(100000, 999999))
              const prevHistory = Array.isArray(sh.trackingHistory) ? sh.trackingHistory : []

              const allOrderItems = await tx
                .select({
                  id: t.order_items.id,
                  seller: t.order_items.seller,
                  itemStatus: t.order_items.itemStatus,
                })
                .from(t.order_items)
                .where(eq(t.order_items.order, shOrderId))

              const sellerItems = allOrderItems.filter((i: any) => String(i.seller) === shSellerId)

              if (action === 'init') {
                if (!sh.deliveryCode) {
                  const [updated] = await tx
                    .update(t.shipments)
                    .set({ deliveryCode: currentCode, updatedAt: now })
                    .where(eq(t.shipments.id, sh.id))
                    .returning()
                  results.push(updated)
                } else {
                  results.push(sh)
                }
              } else if (action === 'preparing') {
                let moved = false
                for (const it of sellerItems) {
                  if (it.itemStatus === 'pending') {
                    await tx
                      .update(t.order_items)
                      .set({ itemStatus: 'preparing', updatedAt: now })
                      .where(eq(t.order_items.id, it.id))
                    it.itemStatus = 'preparing'
                    moved = true
                  }
                }

                const nextHistory = moved
                  ? [
                      ...prevHistory,
                      {
                        status: 'label_created',
                        label: 'Satıcı siparişi hazırlıyor',
                        timestamp: now,
                      },
                    ]
                  : prevHistory

                const [updated] = await tx
                  .update(t.shipments)
                  .set({
                    status: 'label_created',
                    deliveryCode: currentCode,
                    trackingHistory: nextHistory,
                    updatedAt: now,
                  })
                  .where(eq(t.shipments.id, sh.id))
                  .returning()
                results.push(updated)
              } else if (action === 'ship') {
                const chosenCarrier =
                  carrier || sh.carrier || DEFAULT_CARRIERS[randomInt(0, DEFAULT_CARRIERS.length)]
                const chosenTracking =
                  trackingNumber || sh.trackingNumber || `TRK${randomInt(10000000, 99999999)}`

                const nextHistory = [
                  ...prevHistory,
                  {
                    status: 'in_transit',
                    label: `${chosenCarrier} (${chosenTracking}) ile yola çıktı`,
                    timestamp: now,
                  },
                ]

                const [updated] = await tx
                  .update(t.shipments)
                  .set({
                    status: 'in_transit',
                    carrier: chosenCarrier,
                    trackingNumber: chosenTracking,
                    deliveryCode: currentCode,
                    trackingHistory: nextHistory,
                    updatedAt: now,
                  })
                  .where(eq(t.shipments.id, sh.id))
                  .returning()

                for (const it of sellerItems) {
                  if (!['cancelled', 'refunded', 'delivered', 'shipped'].includes(it.itemStatus)) {
                    await tx
                      .update(t.order_items)
                      .set({ itemStatus: 'shipped', updatedAt: now })
                      .where(eq(t.order_items.id, it.id))
                    it.itemStatus = 'shipped'
                  }
                }
                results.push(updated)
              } else if (action === 'out_for_delivery') {
                const chosenCarrier = sh.carrier || DEFAULT_CARRIERS[0]
                const chosenTracking = sh.trackingNumber || `TRK${randomInt(10000000, 99999999)}`
                const nextHistory = [
                  ...prevHistory,
                  {
                    status: 'out_for_delivery',
                    label: STATUS_LABELS.out_for_delivery,
                    timestamp: now,
                  },
                ]

                const [updated] = await tx
                  .update(t.shipments)
                  .set({
                    status: 'out_for_delivery',
                    carrier: chosenCarrier,
                    trackingNumber: chosenTracking,
                    deliveryCode: currentCode,
                    trackingHistory: nextHistory,
                    updatedAt: now,
                  })
                  .where(eq(t.shipments.id, sh.id))
                  .returning()

                for (const it of sellerItems) {
                  if (!['cancelled', 'refunded', 'delivered', 'shipped'].includes(it.itemStatus)) {
                    await tx
                      .update(t.order_items)
                      .set({ itemStatus: 'shipped', updatedAt: now })
                      .where(eq(t.order_items.id, it.id))
                    it.itemStatus = 'shipped'
                  }
                }
                results.push(updated)
              } else if (action === 'deliver') {
                if (sh.status !== 'delivered') {
                  const inputCode = String(deliveryCode || '').trim()
                  if (!inputCode || !sh.deliveryCode || inputCode !== String(sh.deliveryCode)) {
                    throw new SimError(
                      'Teslimat kodu hatalı! Lütfen 6 haneli teslimat kodunu doğru girin.',
                      400,
                    )
                  }
                }

                const alreadyDelivered = sh.status === 'delivered'
                const nextHistory = alreadyDelivered
                  ? prevHistory
                  : [
                      ...prevHistory,
                      {
                        status: 'delivered',
                        label: STATUS_LABELS.delivered,
                        timestamp: now,
                      },
                    ]

                const [updated] = alreadyDelivered
                  ? [sh]
                  : await tx
                      .update(t.shipments)
                      .set({
                        status: 'delivered',
                        deliveryCode: currentCode,
                        trackingHistory: nextHistory,
                        deliveredAt: sh.deliveredAt || now,
                        updatedAt: now,
                      })
                      .where(eq(t.shipments.id, sh.id))
                      .returning()

                for (const it of sellerItems) {
                  if (!['cancelled', 'refunded', 'delivered'].includes(it.itemStatus)) {
                    await tx
                      .update(t.order_items)
                      .set({ itemStatus: 'delivered', updatedAt: now })
                      .where(eq(t.order_items.id, it.id))
                    it.itemStatus = 'delivered'
                  }
                }

                const allDone = allOrderItems.every((i: any) =>
                  ['delivered', 'cancelled', 'refunded'].includes(i.itemStatus),
                )
                if (allDone) {
                  const [ordRow] = await tx
                    .select({ status: t.orders.status })
                    .from(t.orders)
                    .where(eq(t.orders.id, shOrderId))
                    .limit(1)
                  if (ordRow && ordRow.status !== 'completed' && ordRow.status !== 'cancelled') {
                    await tx
                      .update(t.orders)
                      .set({ status: 'completed', updatedAt: now })
                      .where(and(eq(t.orders.id, shOrderId), eq(t.orders.status, ordRow.status)))
                  }
                }

                results.push(updated)
              } else {
                throw new SimError('Geçersiz aksiyon.', 400)
              }
            }

            return results
          })

          return Response.json({ ok: true, shipments: updatedDocs })
        } catch (err: any) {
          const status = err instanceof SimError ? err.status : 500
          if (status === 500) req.payload.logger.error({ err, msg: 'Shipment simulate hatası' })
          return Response.json(
            { error: status === 500 ? 'Kargo işlemi tamamlanamadı.' : err.message },
            { status },
          )
        }
      },
    },
  ],
  fields: [
    {
      name: 'order',
      type: 'relationship',
      relationTo: 'orders',
      required: true,
      index: true,
      access: { update: ({ req }) => Boolean(req.user?.role === 'admin') },
    },
    {
      name: 'seller',
      type: 'relationship',
      relationTo: 'sellers',
      required: true,
      index: true,
      access: { update: ({ req }) => Boolean(req.user?.role === 'admin') },
    },
    {
      name: 'orderNumber',
      type: 'text',
      admin: { readOnly: true },
      access: { update: ({ req }) => Boolean(req.user?.role === 'admin') },
    },
    {
      name: 'shippingAddress',
      type: 'json',
      admin: { readOnly: true, description: 'Ödeme sonrası siparişten kopyalanan teslimat adresi.' },
      access: { update: ({ req }) => Boolean(req.user?.role === 'admin') },
    },
    { name: 'carrier', type: 'text', admin: { description: 'Örn: Yurtiçi Kargo, MNG, Aras, Hepsijet' } },
    { name: 'trackingNumber', type: 'text', index: true },
    {
      name: 'deliveryCode',
      type: 'text',
      admin: {
        readOnly: true,
        description: 'Teslimat sırasında girilen 6 haneli doğrulama kodu.',
      },
      access: {
        update: ({ req }) => Boolean(req.user?.role === 'admin'),
      },
    },
    {
      name: 'trackingHistory',
      type: 'json',
      admin: { readOnly: true, description: 'Kargo hareket geçmişi zaman çizelgesi.' },
    },
    {
      name: 'deliveredAt',
      type: 'date',
      admin: { readOnly: true },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'label_created',
      index: true,
      options: [
        { label: 'Etiket Oluşturuldu', value: 'label_created' },
        { label: 'Yolda', value: 'in_transit' },
        { label: 'Dağıtıma Çıktı', value: 'out_for_delivery' },
        { label: 'Teslim Edildi', value: 'delivered' },
        { label: 'Başarısız', value: 'failed' },
      ],
    },
  ],
}