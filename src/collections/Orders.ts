import type { CollectionConfig } from 'payload'
import { randomInt } from 'node:crypto'
import { eq, sql } from '@payloadcms/db-postgres/drizzle'
import { integerMoney } from '../utils/money'
import { calcDiscount, calcShipping } from '../utils/coupon'
import { autoPromoteShipmentIfDue } from '../utils/shipmentAutoProgress'

const PROVIDERS = ['iyzico', 'stripe', 'paytr', 'bank_transfer']
const SEP = '|||'

class HttpError extends Error {
  constructor(message: string, public status = 409) {
    super(message)
  }
}

const readBody = async (req: any) =>
  ((typeof req.json === 'function' ? await req.json().catch(() => ({})) : req.data) || {}) as any

function extractVariantImage(images: any[], options?: Record<string, any> | null): string | null {
  const validImgs = (Array.isArray(images) ? images : []).filter(
    (img) => typeof img === 'object' && Boolean(img?.url || img?.alt),
  )
  if (!validImgs.length) return null

  const norm = (s: string) =>
    s
      .toLocaleLowerCase('tr-TR')
      .replace(/ı/g, 'i')
      .replace(/ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/ş/g, 's')
      .replace(/ö/g, 'o')
      .replace(/ç/g, 'c')
      .trim()

  const colorVal = options?.renk || options?.color || options?.Renk
  let chosen = validImgs[0]
  if (colorVal && typeof colorVal === 'string') {
    const target = norm(colorVal.split(',')[0])
    const matched = validImgs.find((img) => {
      const cleanAlt = String(img.alt || '').split(SEP)[0]
      return norm(cleanAlt).includes(target) || norm(String(img.filename || '')).includes(target)
    })
    if (matched) chosen = matched
  }

  const rawAlt = String(chosen?.alt || '')
  const embeddedB64 = rawAlt.includes(SEP) ? rawAlt.split(SEP)[1] : ''
  return embeddedB64 || chosen?.url || null
}

export const Orders: CollectionConfig = {
  slug: 'orders',
  admin: {
    useAsTitle: 'orderNumber',
    hidden: ({ user }) => user?.role === 'seller',
  },
  access: {
    read: ({ req: { user } }) => {
      if (user?.role === 'admin' || user?.role === 'support') return true
      if (user?.role === 'customer' || user?.role === 'seller') {
        return { customer: { equals: user.id } }
      }
      return false
    },
    create: () => false,
    update: ({ req: { user } }) => user?.role === 'admin' || user?.role === 'support',
    delete: ({ req: { user } }) => user?.role === 'admin',
  },
  hooks: {
    afterChange: [
      async ({ operation, doc, previousDoc, req }) => {
        if ((req.context as any)?.skipOrderSync) return doc
        if (operation !== 'update' || doc.status === previousDoc?.status) return doc

        if (doc.status === 'paid' || doc.status === 'completed') {
          const syncCtx = { ...(req.context || {}), skipShipmentSync: true }

          const orderItems = await req.payload.find({
            collection: 'order-items',
            where: { order: { equals: doc.id } },
            pagination: false,
            depth: 0,
            overrideAccess: true,
            req,
          })

          const existingShipments = await req.payload.find({
            collection: 'shipments',
            where: { order: { equals: doc.id } },
            pagination: false,
            depth: 0,
            overrideAccess: true,
            req,
          })

          const existingSellerIds = new Set(
            existingShipments.docs.map((s: any) =>
              String(typeof s.seller === 'object' ? s.seller.id : s.seller),
            ),
          )

          const allSellerIds = [
            ...new Set(
              orderItems.docs.map((i: any) =>
                String(typeof i.seller === 'object' ? i.seller.id : i.seller),
              ),
            ),
          ]

          for (const sellerId of allSellerIds) {
            if (!existingSellerIds.has(sellerId)) {
              const created = await req.payload.create({
                collection: 'shipments',
                data: {
                  order: doc.id,
                  seller: sellerId,
                  orderNumber: doc.orderNumber,
                  shippingAddress: doc.shippingAddress,
                  status: doc.status === 'completed' ? 'delivered' : 'label_created',
                  deliveryCode: String(randomInt(100000, 999999)),
                } as any,
                depth: 0,
                overrideAccess: true,
                req,
                context: syncCtx,
              })
              existingShipments.docs.push(created)
            }
          }

          if (doc.status === 'completed') {
            for (const item of orderItems.docs) {
              if (!['cancelled', 'refunded', 'delivered'].includes(item.itemStatus)) {
                await req.payload.update({
                  collection: 'order-items',
                  id: item.id,
                  data: { itemStatus: 'delivered' },
                  depth: 0,
                  overrideAccess: true,
                  req,
                  context: syncCtx,
                })
              }
            }

            for (const sh of existingShipments.docs) {
              if (sh.status !== 'delivered' && sh.status !== 'failed') {
                await req.payload.update({
                  collection: 'shipments',
                  id: sh.id,
                  data: { status: 'delivered' },
                  depth: 0,
                  overrideAccess: true,
                  req,
                  context: syncCtx,
                })
              }
            }
          }
        }

        return doc
      },
    ],
  },
  endpoints: [

    // ───────────────────────── HIZLI SİPARİŞ LİSTESİ (TEK İSTEK - DRIZZLE) ─────────────────────────
    {
      path: '/my-list',
      method: 'get',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })

        const db = (req.payload.db as any).drizzle
        const t = (req.payload.db as any).tables

        const inList = (col: any, ids: string[]) =>
          sql`${col} IN (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `,
          )})`

        const orders = await db
          .select({
            id: t.orders.id,
            orderNumber: t.orders.orderNumber,
            status: t.orders.status,
            finalAmount: t.orders.finalAmount,
            createdAt: t.orders.createdAt,
          })
          .from(t.orders)
          .where(eq(t.orders.customer, req.user.id))
          .orderBy(sql`${t.orders.createdAt} DESC`)
          .limit(50)

        if (!orders || orders.length === 0) {
          return Response.json({ orders: [], items: [], refunds: [], shipments: [] })
        }

        const orderIds = orders.map((o: any) => String(o.id))

        const [rawItems, shipments] = await Promise.all([
          db
            .select({
              id: t.order_items.id,
              order: t.order_items.order,
              seller: t.order_items.seller,
              quantity: t.order_items.quantity,
              unitPrice: t.order_items.unitPrice,
              itemStatus: t.order_items.itemStatus,
              variantId: t.product_variants.id,
              variantSku: t.product_variants.sku,
              variantPrice: t.product_variants.price,
              variantOptions: t.product_variants.options,
              productId: t.products.id,
              productName: t.products.name,
              productSlug: t.products.slug,
            })
            .from(t.order_items)
            .leftJoin(t.product_variants, eq(t.order_items.variant, t.product_variants.id))
            .leftJoin(t.products, eq(t.product_variants.product, t.products.id))
            .where(inList(t.order_items.order, orderIds)),
          db
            .select({
              id: t.shipments.id,
              order: t.shipments.order,
              seller: t.shipments.seller,
              carrier: t.shipments.carrier,
              trackingNumber: t.shipments.trackingNumber,
              deliveryCode: t.shipments.deliveryCode,
              status: t.shipments.status,
            })
            .from(t.shipments)
            .where(inList(t.shipments.order, orderIds)),
          db
            .select({
              id: t.shipments.id,
              order: t.shipments.order,
              seller: t.shipments.seller,
              carrier: t.shipments.carrier,
              trackingNumber: t.shipments.trackingNumber,
              deliveryCode: t.shipments.deliveryCode,
              status: t.shipments.status,
              trackingHistory: t.shipments.trackingHistory,
              updatedAt: t.shipments.updatedAt,
            })
            .from(t.shipments)
            .where(inList(t.shipments.order, orderIds)),
        ])

        for (const sh of shipments) {
          if (!sh.deliveryCode && sh.status !== 'delivered' && sh.status !== 'failed') {
            const code = String(randomInt(100000, 999999))
            await db
              .update(t.shipments)
              .set({ deliveryCode: code })
              .where(eq(t.shipments.id, sh.id))
            sh.deliveryCode = code
          }
        }
        const promotedShipments = await Promise.all(
          shipments.map((sh: any) =>
            sh.status === 'in_transit'
              ? autoPromoteShipmentIfDue(db, t, sh, req.payload.logger)
              : sh,
          ),
        )

        const itemIds = rawItems.map((i: any) => String(i.id))
        const refunds =
          itemIds.length > 0
            ? await db
              .select({
                id: t.refund_requests.id,
                orderItem: t.refund_requests.orderItem,
                status: t.refund_requests.status,
              })
              .from(t.refund_requests)
              .where(inList(t.refund_requests.orderItem, itemIds))
            : []

        const items = rawItems.map((it: any) => ({
          id: it.id,
          order: it.order,
          seller: it.seller,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          itemStatus: it.itemStatus,
          variant: it.variantId
            ? {
              id: it.variantId,
              sku: it.variantSku,
              price: it.variantPrice,
              options: it.variantOptions,
              product: it.productId
                ? {
                  id: it.productId,
                  name: it.productName,
                  slug: it.productSlug,
                }
                : null,
            }
            : null,
        }))

        return Response.json({
          orders,
          items,
          refunds,
          shipments: promotedShipments,
        })
      },
    },

    // ───────────────────────── TEK SİPARİŞ KALEMİ DETAYI ─────────────────────────
    {
      path: '/item/:itemId',
      method: 'get',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })

        const itemId = (req.routeParams as any)?.itemId as string
        if (!itemId) return Response.json({ error: 'Ürün kalemi ID zorunlu.' }, { status: 400 })

        const itemDoc: any = await req.payload
          .findByID({
            collection: 'order-items',
            id: String(itemId),
            depth: 3,
            overrideAccess: true,
          })
          .catch(() => null)

        if (!itemDoc) return Response.json({ error: 'Sipariş ürünü bulunamadı.' }, { status: 404 })

        const orderId = String(typeof itemDoc.order === 'object' ? itemDoc.order?.id : itemDoc.order)
        const sellerId = String(typeof itemDoc.seller === 'object' ? itemDoc.seller?.id : itemDoc.seller)

        const orderDoc: any = await req.payload
          .findByID({
            collection: 'orders',
            id: orderId,
            depth: 0,
            overrideAccess: true,
          })
          .catch(() => null)

        if (!orderDoc) return Response.json({ error: 'Sipariş bulunamadı.' }, { status: 404 })

        const ownerId = String(
          typeof orderDoc.customer === 'object' ? orderDoc.customer?.id : orderDoc.customer,
        )
        if (
          req.user.role !== 'admin' &&
          req.user.role !== 'support' &&
          ownerId !== String(req.user.id)
        ) {
          return Response.json({ error: 'Bu siparişi görüntüleme yetkiniz yok.' }, { status: 403 })
        }

        const [shipmentsRes, refundsRes] = await Promise.all([
          req.payload.find({
            collection: 'shipments',
            where: {
              and: [{ order: { equals: orderId } }, { seller: { equals: sellerId } }],
            },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          }),
          req.payload.find({
            collection: 'refund-requests',
            where: { orderItem: { equals: String(itemId) } },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          }),
        ])

        const shipment: any = shipmentsRes.docs[0] ?? null
        if (
          shipment &&
          !shipment.deliveryCode &&
          shipment.status !== 'delivered' &&
          shipment.status !== 'failed'
        ) {
          const code = String(randomInt(100000, 999999))
          await req.payload.update({
            collection: 'shipments',
            id: shipment.id,
            data: { deliveryCode: code } as any,
            depth: 0,
            overrideAccess: true,
          })
          shipment.deliveryCode = code
        }

        const v = typeof itemDoc.variant === 'object' && itemDoc.variant ? itemDoc.variant : null
        const p = v && typeof v.product === 'object' && v.product ? v.product : null
        const imageUrl = p ? extractVariantImage(p.images, v?.options) : null

        return Response.json({
          order: orderDoc,
          shipment,
          refund: refundsRes.docs[0] ?? null,
          item: {
            id: itemDoc.id,
            order: orderId,
            seller: sellerId,
            quantity: itemDoc.quantity,
            unitPrice: itemDoc.unitPrice,
            itemStatus: itemDoc.itemStatus,
            imageUrl,
            variant: v
              ? {
                id: v.id,
                sku: v.sku,
                price: v.price,
                options: v.options,
                product: p
                  ? {
                    id: p.id,
                    name: p.name,
                    slug: p.slug,
                  }
                  : null,
              }
              : null,
          },
        })
      },
    },

    // ───────────────────────── ÖDEME ONAYLA (TEST / SİMÜLASYON) ─────────────────────────
    {
      path: '/confirm-payment',
      method: 'post',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })

        const { orderId } = await readBody(req)
        if (!orderId) return Response.json({ error: 'orderId zorunlu.' }, { status: 400 })

        const order = await req.payload
          .findByID({
            collection: 'orders',
            id: String(orderId),
            depth: 0,
            overrideAccess: true,
          })
          .catch(() => null)

        if (!order) return Response.json({ error: 'Sipariş bulunamadı.' }, { status: 404 })

        const ownerId = typeof order.customer === 'object' ? order.customer.id : order.customer
        if (
          req.user.role !== 'admin' &&
          req.user.role !== 'support' &&
          String(ownerId) !== String(req.user.id)
        ) {
          return Response.json({ error: 'Bu sipariş size ait değil.' }, { status: 403 })
        }

        if (order.status === 'cancelled') {
          return Response.json({ error: 'İptal edilmiş sipariş ödenemez.' }, { status: 400 })
        }

        const payments = await req.payload.find({
          collection: 'payments',
          where: { order: { equals: String(orderId) } },
          pagination: false,
          depth: 0,
          overrideAccess: true,
        })
        for (const p of payments.docs) {
          if (p.status !== 'success') {
            await req.payload.update({
              collection: 'payments',
              id: p.id,
              data: { status: 'success' },
              depth: 0,
              overrideAccess: true,
            })
          }
        }

        if (order.status === 'pending_payment') {
          await req.payload.update({
            collection: 'orders',
            id: String(orderId),
            data: { status: 'paid' },
            depth: 0,
            overrideAccess: true,
          })
        } else {
          const existingShipments = await req.payload.find({
            collection: 'shipments',
            where: { order: { equals: String(orderId) } },
            limit: 1,
            depth: 0,
            overrideAccess: true,
          })
          const orderItems = await req.payload.find({
            collection: 'order-items',
            where: { order: { equals: String(orderId) } },
            pagination: false,
            depth: 0,
            overrideAccess: true,
          })

          if (existingShipments.docs.length === 0) {
            const sellerIds = [
              ...new Set(
                orderItems.docs.map((i: any) =>
                  String(typeof i.seller === 'object' ? i.seller.id : i.seller),
                ),
              ),
            ]
            for (const sellerId of sellerIds) {
              await req.payload.create({
                collection: 'shipments',
                data: {
                  order: String(orderId),
                  seller: sellerId,
                  orderNumber: order.orderNumber,
                  shippingAddress: order.shippingAddress,
                  status: 'label_created',
                  deliveryCode: String(randomInt(100000, 999999)),
                } as any,
                depth: 0,
                overrideAccess: true,
              })
            }
          }
        }

        return Response.json({ ok: true })
      },
    },

    // ───────────────────────── SİPARİŞ VER ─────────────────────────
    {
      path: '/place-from-cart',
      method: 'post',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })

        const { addressId, shippingAddress: rawAddress, couponCode, paymentProvider } = await readBody(req)

        const provider = paymentProvider || 'bank_transfer'
        if (!PROVIDERS.includes(provider)) {
          return Response.json({ error: 'Geçersiz ödeme yöntemi.' }, { status: 400 })
        }

        let shippingAddress: any = rawAddress
        if (addressId) {
          const addr = await req.payload.findByID({
            collection: 'addresses',
            id: String(addressId),
            depth: 0,
            overrideAccess: true,
          }).catch(() => null)
          if (!addr || String((addr as any).user) !== String(req.user.id)) {
            return Response.json({ error: 'Adres bulunamadı.' }, { status: 400 })
          }
          const { id, createdAt, updatedAt, user, ...snapshot } = addr as any
          shippingAddress = snapshot
        }
        if (!shippingAddress || typeof shippingAddress !== 'object') {
          return Response.json({ error: 'Teslimat adresi zorunlu.' }, { status: 400 })
        }

        const cartsRes = await req.payload.find({
          collection: 'carts',
          where: { user: { equals: req.user.id } },
          pagination: false,
          overrideAccess: true,
        })
        if (!cartsRes.docs || cartsRes.docs.length === 0) {
          return Response.json({ error: 'Sepetiniz boş.' }, { status: 400 })
        }

        const userCartIds = cartsRes.docs.map((c) => c.id)

        const itemsRes = await req.payload.find({
          collection: 'cart-items',
          where: { cart: { in: userCartIds } },
          depth: 3,
          pagination: false,
          overrideAccess: true,
        })
        if (itemsRes.docs.length === 0) return Response.json({ error: 'Sepetiniz boş.' }, { status: 400 })

        for (const item of itemsRes.docs as any[]) {
          const variant = item.variant
          const product = variant?.product
          const seller = product?.seller
          if (!variant || !product || !seller?.id) {
            return Response.json({ error: 'Sepette geçersiz ürün var.' }, { status: 400 })
          }
          if (product.status !== 'published' || seller.status !== 'approved') {
            return Response.json({ error: `"${product.name}" şu an satın alınamıyor.` }, { status: 400 })
          }
        }

        const db = (req.payload.db as any).drizzle
        const t = (req.payload.db as any).tables
        const orderNumber = `ORD-${new Date().getFullYear()}-${randomInt(100000, 999999)}`
        const now = () => new Date().toISOString()

        try {
          const result = await db.transaction(async (tx: any) => {
            const items = [...(itemsRes.docs as any[])].sort((a, b) =>
              String(a.variant.id).localeCompare(String(b.variant.id)),
            )

            let subtotal = 0
            const lines: any[] = []

            for (const item of items) {
              const variant = item.variant
              const seller = variant.product.seller

              const [row] = await tx
                .select({ price: t.product_variants.price, stock: t.product_variants.stock })
                .from(t.product_variants)
                .where(eq(t.product_variants.id, variant.id))
                .for('update')
              if (!row) throw new HttpError(`Varyant bulunamadı: ${variant.sku}`)
              if (Number(row.stock) < item.quantity) {
                throw new HttpError(`Yetersiz stok: ${variant.sku} (kalan: ${row.stock})`)
              }

              const newStock = Number(row.stock) - item.quantity
              await tx
                .update(t.product_variants)
                .set({ stock: newStock, updatedAt: now() })
                .where(eq(t.product_variants.id, variant.id))

              await tx.insert(t.inventory_logs).values({
                variant: variant.id,
                change: -item.quantity,
                newStock,
                reason: 'order_placed',
                referenceId: orderNumber,
                createdAt: now(),
                updatedAt: now(),
              })

              const unitPrice = Number(row.price)
              const commissionRate = Number(seller.commissionRate)
              const lineTotal = unitPrice * item.quantity
              const commissionAmount = Math.round((lineTotal * commissionRate) / 100)

              subtotal += lineTotal
              lines.push({
                seller: seller.id,
                variant: variant.id,
                quantity: item.quantity,
                unitPrice,
                commissionRate,
                sellerPayout: lineTotal - commissionAmount,
              })
            }

            let couponId: string | null = null
            let discountAmount = 0
            if (couponCode) {
              const [coupon] = await tx
                .select()
                .from(t.coupons)
                .where(eq(t.coupons.code, String(couponCode).toUpperCase().trim()))
                .for('update')
              try {
                discountAmount = calcDiscount(coupon, subtotal)
              } catch (e: any) {
                throw new HttpError(e.message, 400)
              }
              couponId = coupon.id
              await tx
                .update(t.coupons)
                .set({ usageCount: sql`coalesce(${t.coupons.usageCount}, 0) + 1`, updatedAt: now() })
                .where(eq(t.coupons.id, coupon.id))
            }

            const shippingFee = calcShipping(subtotal - discountAmount)
            const finalAmount = subtotal - discountAmount + shippingFee

            const [order] = await tx
              .insert(t.orders)
              .values({
                orderNumber,
                customer: req.user!.id,
                coupon: couponId,
                shippingAddress,
                subtotal,
                discountAmount,
                shippingFee,
                finalAmount,
                status: 'pending_payment',
                createdAt: now(),
                updatedAt: now(),
              })
              .returning({ id: t.orders.id })

            for (const line of lines) {
              await tx.insert(t.order_items).values({
                order: order.id,
                ...line,
                itemStatus: 'pending',
                createdAt: now(),
                updatedAt: now(),
              })
            }

            await tx.insert(t.payments).values({
              order: order.id,
              provider,
              status: 'pending',
              amount: finalAmount,
              createdAt: now(),
              updatedAt: now(),
            })

            for (const cartId of userCartIds) {
              await tx.delete(t.cart_items).where(eq(t.cart_items.cart, cartId))
              await tx.delete(t.carts).where(eq(t.carts.id, cartId))
            }

            return { orderId: order.id, orderNumber, subtotal, discountAmount, shippingFee, finalAmount }
          })

          return Response.json(result)
        } catch (err: any) {
          const status = err instanceof HttpError ? err.status : 500
          if (status === 500) req.payload.logger.error(err)
          return Response.json(
            { error: status === 500 ? 'Sipariş oluşturulamadı.' : err.message },
            { status },
          )
        }
      },
    },

    // ───────────────────────── SİPARİŞ İPTAL ─────────────────────────
    {
      path: '/:id/cancel',
      method: 'post',
      handler: async (req) => {
        if (!req.user) return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        const orderId = (req.routeParams as any)?.id as string
        if (!orderId) return Response.json({ error: 'Sipariş ID zorunlu.' }, { status: 400 })

        const db = (req.payload.db as any).drizzle
        const t = (req.payload.db as any).tables
        const now = () => new Date().toISOString()

        try {
          await db.transaction(async (tx: any) => {
            const [order] = await tx
              .select()
              .from(t.orders)
              .where(eq(t.orders.id, orderId))
              .for('update')

            if (!order || (req.user!.role !== 'admin' && String(order.customer) !== String(req.user!.id))) {
              throw new HttpError('Sipariş bulunamadı.', 404)
            }
            if (order.status !== 'pending_payment') {
              throw new HttpError('Sadece ödeme bekleyen siparişler iptal edilebilir.', 400)
            }

            const items = (
              await tx.select().from(t.order_items).where(eq(t.order_items.order, orderId))
            ).sort((a: any, b: any) => String(a.variant).localeCompare(String(b.variant)))

            for (const item of items) {
              const [updated] = await tx
                .update(t.product_variants)
                .set({ stock: sql`${t.product_variants.stock} + ${item.quantity}`, updatedAt: now() })
                .where(eq(t.product_variants.id, item.variant))
                .returning({ stock: t.product_variants.stock })

              await tx.insert(t.inventory_logs).values({
                variant: item.variant,
                change: item.quantity,
                newStock: updated.stock,
                reason: 'order_cancelled',
                referenceId: order.orderNumber,
                createdAt: now(),
                updatedAt: now(),
              })
            }

            await tx
              .update(t.order_items)
              .set({ itemStatus: 'cancelled', updatedAt: now() })
              .where(eq(t.order_items.order, orderId))
            await tx
              .update(t.payments)
              .set({ status: 'failed', updatedAt: now() })
              .where(eq(t.payments.order, orderId))
            await tx
              .update(t.orders)
              .set({ status: 'cancelled', updatedAt: now() })
              .where(eq(t.orders.id, orderId))

            if (order.coupon) {
              await tx
                .update(t.coupons)
                .set({ usageCount: sql`greatest(coalesce(${t.coupons.usageCount}, 0) - 1, 0)`, updatedAt: now() })
                .where(eq(t.coupons.id, order.coupon))
            }
          })
          return Response.json({ cancelled: true })
        } catch (err: any) {
          const status = err instanceof HttpError ? err.status : 500
          if (status === 500) req.payload.logger.error(err)
          return Response.json(
            { error: status === 500 ? 'Sipariş iptal edilemedi.' : err.message },
            { status },
          )
        }
      },
    },
  ],
  fields: [
    { name: 'orderNumber', type: 'text', required: true, unique: true, index: true },
    { name: 'customer', type: 'relationship', relationTo: 'users', required: true, index: true },
    { name: 'coupon', type: 'relationship', relationTo: 'coupons' },
    { name: 'shippingAddress', type: 'json', required: true, admin: { description: 'Sipariş anında dondurulmuş adres kopyası.' } },
    { name: 'subtotal', type: 'number', required: true, validate: integerMoney },
    { name: 'discountAmount', type: 'number', defaultValue: 0, validate: integerMoney },
    { name: 'shippingFee', type: 'number', required: true, defaultValue: 0, validate: integerMoney },
    { name: 'finalAmount', type: 'number', required: true, validate: integerMoney },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'pending_payment',
      index: true,
      options: [
        { label: 'Ödeme Bekleniyor', value: 'pending_payment' },
        { label: 'Ödendi', value: 'paid' },
        { label: 'İptal Edildi', value: 'cancelled' },
        { label: 'Tamamlandı', value: 'completed' },
      ],
    },
  ],
}