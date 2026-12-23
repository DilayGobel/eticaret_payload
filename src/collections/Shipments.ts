// src/collections/Shipments.ts
import type { Access, CollectionConfig, Where } from 'payload'
import { randomInt } from 'node:crypto'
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
        if (doc.status === previousDoc?.status) return doc

        let targetItemStatus: string | null = null
        if (doc.status === 'in_transit' || doc.status === 'out_for_delivery') targetItemStatus = 'shipped'
        else if (doc.status === 'delivered') targetItemStatus = 'delivered'

        if (!targetItemStatus) return doc

        const orderId = String(typeof doc.order === 'object' ? doc.order.id : doc.order)
        const sellerId = String(typeof doc.seller === 'object' ? doc.seller.id : doc.seller)

        const itemsRes = await req.payload.find({
          collection: 'order-items',
          where: {
            and: [{ order: { equals: orderId } }, { seller: { equals: sellerId } }],
          },
          pagination: false,
          depth: 0,
          overrideAccess: true,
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
              })
              .catch(() => null)
            if (ord && ord.status !== 'completed' && ord.status !== 'cancelled') {
              await req.payload.update({
                collection: 'orders',
                id: orderId,
                data: { status: 'completed' },
                depth: 0,
                overrideAccess: true,
              })
            }
          }
        }

        return doc
      },
    ],

    afterRead: [
      async ({ doc, req }) => {
        if (!doc?.id || doc.status !== 'in_transit') return doc
        if (!doc.trackingHistory && !doc.updatedAt) return doc
        const db = (req.payload.db as any)?.drizzle
        const t = (req.payload.db as any)?.tables
        if (!db || !t?.shipments) return doc
        return autoPromoteShipmentIfDue(db, t, doc, req.payload.logger)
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

        // Kargo süreci adımları (hazırlama / kargoya verme / dağıtım) sadece satıcı veya yetkili personel içindir
        if (!isStaff && action !== 'deliver' && req.user.role !== 'seller') {
          return Response.json(
            { error: 'Kargo süreci güncellemeleri yalnızca satıcı tarafından yapılabilir.' },
            { status: 403 },
          )
        }
        if (!isStaff && action === 'out_for_delivery') {
          return Response.json(
            { error: 'Dağıtıma çıkma adımı kargoya verildikten 2 dakika sonra otomatik gerçekleşir.' },
            { status: 403 },
          )
        }

        let targetShipments: any[] = []

        if (shipmentId) {
          const single = await req.payload
            .findByID({
              collection: 'shipments',
              id: String(shipmentId),
              depth: 0,
              overrideAccess: true,
            })
            .catch(() => null)
          if (!single) {
            return Response.json({ error: 'Kargo kaydı bulunamadı.' }, { status: 404 })
          }
          targetShipments = [single]
        } else if (orderId) {
          const ord = await req.payload
            .findByID({
              collection: 'orders',
              id: String(orderId),
              depth: 0,
              overrideAccess: true,
            })
            .catch(() => null)
          if (!ord) {
            return Response.json({ error: 'Sipariş bulunamadı.' }, { status: 404 })
          }

          const existing = await req.payload.find({
            collection: 'shipments',
            where: { order: { equals: String(orderId) } },
            pagination: false,
            depth: 0,
            overrideAccess: true,
          })

          if (existing.docs.length > 0) {
            targetShipments = existing.docs
          } else {
            const orderItems = await req.payload.find({
              collection: 'order-items',
              where: { order: { equals: String(orderId) } },
              pagination: false,
              depth: 0,
              overrideAccess: true,
            })
            const sellerIds = [
              ...new Set(
                orderItems.docs.map((i: any) => String(typeof i.seller === 'object' ? i.seller.id : i.seller)),
              ),
            ]
            for (const sId of sellerIds) {
              const created = await req.payload.create({
                collection: 'shipments',
                data: {
                  order: String(orderId),
                  seller: sId,
                  orderNumber: ord.orderNumber,
                  shippingAddress: ord.shippingAddress,
                  status: 'label_created',
                  deliveryCode: String(randomInt(100000, 999999)),
                } as any,
                depth: 0,
                overrideAccess: true,
              })
              targetShipments.push(created)
            }
          }
        } else {
          return Response.json({ error: 'orderId veya shipmentId zorunlu.' }, { status: 400 })
        }

        // İşlem bazlı sahiplik kontrolü:
        // - deliver: siparişin alıcısı (customer veya seller olabilir)
        // - diğer adımlar: kargonun mağaza sahibi (seller)
        for (const sh of targetShipments) {
          if (isStaff) continue

          const shOrderId = String(typeof sh.order === 'object' ? sh.order.id : sh.order)
          const shSellerId = String(typeof sh.seller === 'object' ? sh.seller.id : sh.seller)

          if (action === 'deliver') {
            const ownOrders = await getOwnOrderIds(req)
            if (!ownOrders.includes(shOrderId)) {
              return Response.json({ error: 'Bu sipariş size ait değil.' }, { status: 403 })
            }
          } else {
            const ownSeller = await getOwnSellerId(req)
            if (!ownSeller || String(ownSeller) !== shSellerId) {
              return Response.json({ error: 'Bu kargo mağazanıza ait değil.' }, { status: 403 })
            }
          }
        }

        const updatedDocs: any[] = []

        for (const sh of targetShipments) {
          const currentCode = sh.deliveryCode || String(randomInt(100000, 999999))
          const patch: Record<string, any> = {}
          if (!sh.deliveryCode) patch.deliveryCode = currentCode

          if (action === 'init') {
            patch.status = 'label_created'
          } else if (action === 'preparing') {
            patch.status = 'label_created'

            const shOrderId = String(typeof sh.order === 'object' ? sh.order.id : sh.order)
            const shSellerId = String(typeof sh.seller === 'object' ? sh.seller.id : sh.seller)
            const sellerItems = await req.payload.find({
              collection: 'order-items',
              where: {
                and: [{ order: { equals: shOrderId } }, { seller: { equals: shSellerId } }],
              },
              pagination: false,
              depth: 0,
              overrideAccess: true,
            })

            let movedToPreparing = false
            for (const it of sellerItems.docs) {
              if (it.itemStatus === 'pending') {
                await req.payload.update({
                  collection: 'order-items',
                  id: it.id,
                  data: { itemStatus: 'preparing' },
                  depth: 0,
                  overrideAccess: true,
                })
                movedToPreparing = true
              }
            }

            if (movedToPreparing) {
              const prevHistory = Array.isArray(sh.trackingHistory) ? sh.trackingHistory : []
              patch.trackingHistory = [
                ...prevHistory,
                {
                  status: 'label_created',
                  label: 'Satıcı siparişi hazırlıyor',
                  timestamp: new Date().toISOString(),
                },
              ]
            }
          } else if (action === 'ship') {
            const chosenCarrier =
              carrier || sh.carrier || DEFAULT_CARRIERS[randomInt(0, DEFAULT_CARRIERS.length)]
            const chosenTracking =
              trackingNumber || sh.trackingNumber || `TRK${randomInt(10000000, 99999999)}`
            patch.status = 'in_transit'
            patch.carrier = chosenCarrier
            patch.trackingNumber = chosenTracking
              ; (req.context as any).trackingNote = `${chosenCarrier} (${chosenTracking}) ile yola çıktı`
          } else if (action === 'out_for_delivery') {
            patch.status = 'out_for_delivery'
            if (!sh.carrier) patch.carrier = DEFAULT_CARRIERS[0]
            if (!sh.trackingNumber) patch.trackingNumber = `TRK${randomInt(10000000, 99999999)}`
          } else if (action === 'deliver') {
            const inputCode = String(deliveryCode || '').trim()
            if (!inputCode || inputCode !== String(currentCode)) {
              return Response.json(
                { error: 'Teslimat kodu hatalı! Lütfen 6 haneli teslimat kodunu doğru girin.' },
                { status: 400 },
              )
            }
            patch.status = 'delivered'
              ; (req.context as any).codeVerified = true
          } else {
            return Response.json({ error: 'Geçersiz aksiyon.' }, { status: 400 })
          }

          const updated = await req.payload.update({
            collection: 'shipments',
            id: sh.id,
            data: patch as any,
            depth: 0,
            overrideAccess: true,
            req,
          })
          updatedDocs.push(updated)
        }

        return Response.json({ ok: true, shipments: updatedDocs })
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