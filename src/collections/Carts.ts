import type { CollectionConfig, Where } from 'payload'
import { getGuestToken } from '../access/cartScope'

const codeSlug = (s: string) =>
  s
    .toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I')
    .replace(/Ğ/g, 'G')
    .replace(/Ü/g, 'U')
    .replace(/Ş/g, 'S')
    .replace(/Ö/g, 'O')
    .replace(/Ç/g, 'C')
    .replace(/[^A-Z0-9]/g, '')

const isExactMatch = (
  a: Record<string, any> | null | undefined,
  b: Record<string, string>,
) => {
  if (!a) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  return keysB.every((k) => String(a[k]).trim() === String(b[k]).trim())
}

export const Carts: CollectionConfig = {
  slug: 'carts',
  admin: {
    useAsTitle: 'id',
    hidden: ({ user }) => user?.role === 'support' || user?.role === 'seller',
  },
  access: {
    read: async ({ req }): Promise<boolean | Where> => {
      if (req.user?.role === 'admin') return true
      if (req.user) return { user: { equals: req.user.id } }
      const guestToken = getGuestToken(req)
      if (!guestToken) return false
      return { guestToken: { equals: guestToken } }
    },
    create: () => true,
    update: async ({ req }): Promise<boolean | Where> => {
      if (req.user?.role === 'admin') return true
      if (req.user) return { user: { equals: req.user.id } }
      const guestToken = getGuestToken(req)
      if (!guestToken) return false
      return { guestToken: { equals: guestToken } }
    },
    delete: ({ req: { user } }) => user?.role === 'admin',
  },
  hooks: {
    beforeChange: [
      ({ operation, data, req }) => {
        if (operation !== 'create') return data

        if (req.user) {
          data.user = req.user.id
          data.guestToken = null
        } else {
          const guestToken = getGuestToken(req)
          if (!guestToken) {
            throw new Error('Misafir sepeti için x-guest-token header zorunludur.')
          }
          data.user = null
          data.guestToken = guestToken
        }

        return data
      },
    ],
  },
  endpoints: [
    {
      path: '/merge-guest',
      method: 'post',
      handler: async (req) => {
        if (!req.user) {
          return Response.json({ error: 'Giriş yapmalısınız.' }, { status: 401 })
        }

        const body = (typeof req.json === 'function' ? await req.json() : req.data) as
          | Record<string, unknown>
          | undefined
        const guestToken = body?.guestToken as string | undefined
        if (!guestToken) {
          return Response.json({ error: 'guestToken zorunlu.' }, { status: 400 })
        }

        const guestCarts = await req.payload.find({
          collection: 'carts',
          where: { guestToken: { equals: guestToken } },
          limit: 1,
          overrideAccess: true,
        })
        const guestCart = guestCarts.docs[0]
        if (!guestCart) {
          return Response.json({ merged: false, reason: 'Misafir sepeti bulunamadı.' })
        }

        const userCarts = await req.payload.find({
          collection: 'carts',
          where: { user: { equals: req.user.id } },
          limit: 1,
          overrideAccess: true,
        })

        let userCart = userCarts.docs[0]
        if (!userCart) {
          userCart = await req.payload.create({
            collection: 'carts',
            data: { user: req.user.id },
            overrideAccess: true,
            req,
          })
        }

        const guestItems = await req.payload.find({
          collection: 'cart-items',
          where: { cart: { equals: guestCart.id } },
          pagination: false,
          depth: 1,
          overrideAccess: true,
        })

        for (const item of guestItems.docs) {
          const variant = item.variant as any
          if (!variant || typeof variant !== 'object') {
            await req.payload.delete({ collection: 'cart-items', id: item.id, overrideAccess: true })
            continue
          }

          const variantId = variant.id
          const stock = Number(variant.stock ?? Infinity)

          const existing = await req.payload.find({
            collection: 'cart-items',
            where: { and: [{ cart: { equals: userCart.id } }, { variant: { equals: variantId } }] },
            limit: 1,
            overrideAccess: true,
          })

          if (existing.docs[0]) {
            const total = Math.min(
              (existing.docs[0].quantity as number) + (item.quantity as number),
              stock,
            )
            await req.payload.update({
              collection: 'cart-items',
              id: existing.docs[0].id,
              data: { quantity: total },
              overrideAccess: true,
            })
          } else {
            await req.payload.create({
              collection: 'cart-items',
              data: {
                cart: userCart.id,
                variant: variantId,
                quantity: Math.min(item.quantity as number, stock),
              },
              overrideAccess: true,
            })
          }

          await req.payload.delete({ collection: 'cart-items', id: item.id, overrideAccess: true })
        }

        await req.payload.delete({ collection: 'carts', id: guestCart.id, overrideAccess: true })

        return Response.json({ merged: true, cartId: userCart.id })
      },
    },
    {
      path: '/summary',
      method: 'get',
      handler: async (req) => {
        const guestToken = getGuestToken(req)
        if (!req.user && !guestToken) return Response.json({ cartId: null, items: [] })

        const where: Where = req.user
          ? { user: { equals: req.user.id } }
          : { guestToken: { equals: guestToken as string } }

        const cartsRes = await req.payload.find({
          collection: 'carts',
          where,
          sort: 'createdAt',
          limit: 10,
          depth: 0,
          overrideAccess: true,
        })
        const primaryCart = cartsRes.docs[0]
        if (!primaryCart) return Response.json({ cartId: null, items: [] })

        // Aynı kullanıcıya ait olası mükerrer sepetler varsa ana sepete aktar
        if (cartsRes.docs.length > 1) {
          for (const extraCart of cartsRes.docs.slice(1)) {
            const extraItems = await req.payload.find({
              collection: 'cart-items',
              where: { cart: { equals: extraCart.id } },
              depth: 0,
              pagination: false,
              overrideAccess: true,
            })
            for (const ei of extraItems.docs) {
              await req.payload.update({
                collection: 'cart-items',
                id: ei.id,
                data: { cart: primaryCart.id },
                depth: 0,
                overrideAccess: true,
              })
            }
            await req.payload.delete({ collection: 'carts', id: extraCart.id, overrideAccess: true })
          }
        }

        const itemsRes = await req.payload.find({
          collection: 'cart-items',
          where: { cart: { equals: primaryCart.id } },
          depth: 2,
          pagination: false,
          overrideAccess: true,
        })

        const validItems: { variantId: string; quantity: number }[] = []

        for (const i of itemsRes.docs) {
          const v = i.variant as any
          const p = v && typeof v === 'object' ? v.product : null

          // Varyantı veya ürünü silinmiş hayalet satırı temizle
          if (!v || typeof v !== 'object' || !p || typeof p !== 'object' || Number(i.quantity) <= 0) {
            await req.payload
              .delete({ collection: 'cart-items', id: i.id, overrideAccess: true })
              .catch(() => null)
            continue
          }

          validItems.push({
            variantId: String(v.id),
            quantity: Number(i.quantity),
          })
        }

        return Response.json({
          cartId: primaryCart.id,
          items: validItems,
        })
      },
    },
    {
      path: '/add-item',
      method: 'post',
      handler: async (req) => {
        const body = (typeof req.json === 'function' ? await req.json() : req.data) as
          | { variantId?: string; delta?: number; selectedOptions?: Record<string, string> }
          | undefined

        const baseVariantId = body?.variantId
        const delta = Number(body?.delta ?? 1)
        const selectedOptions = body?.selectedOptions

        if (!baseVariantId || !delta) {
          return Response.json({ error: 'variantId ve delta zorunlu.' }, { status: 400 })
        }

        const guestToken = getGuestToken(req)
        if (!req.user && !guestToken) {
          return Response.json({ error: 'Kimlik yok.' }, { status: 401 })
        }

        const cartWhere: Where = req.user
          ? { user: { equals: req.user.id } }
          : { guestToken: { equals: guestToken as string } }

        const [cartsRes, baseVariant] = await Promise.all([
          req.payload.find({
            collection: 'carts',
            where: cartWhere,
            sort: 'createdAt',
            limit: 1,
            depth: 0,
            overrideAccess: true,
          }),
          req.payload.findByID({
            collection: 'product-variants',
            id: baseVariantId,
            depth: 0,
            overrideAccess: true,
          }),
        ])

        let targetVariant = baseVariant

        if (selectedOptions && Object.keys(selectedOptions).length > 0) {
          const currentOpts = (baseVariant.options as Record<string, any>) || {}
          if (!isExactMatch(currentOpts, selectedOptions)) {
            const productId = String(baseVariant.product)
            const allProductVariants = await req.payload.find({
              collection: 'product-variants',
              where: { product: { equals: productId } },
              pagination: false,
              depth: 0,
              overrideAccess: true,
            })

            const matched = allProductVariants.docs.find((v) =>
              isExactMatch(v.options as Record<string, any>, selectedOptions),
            )

            if (matched) {
              targetVariant = matched
            } else {
              const baseSku = baseVariant.sku.split('-').slice(0, 2).join('-')
              const optSuffix = Object.values(selectedOptions).map(codeSlug).join('-')
              const candidateSku = `${baseSku}-${optSuffix}`

              const skuCheck = allProductVariants.docs.some((v) => v.sku === candidateSku)
              const finalSku = skuCheck
                ? `${candidateSku}-${Date.now().toString(36).slice(-3).toUpperCase()}`
                : candidateSku

              targetVariant = await req.payload.create({
                collection: 'product-variants',
                data: {
                  product: productId,
                  sku: finalSku,
                  price: baseVariant.price,
                  stock: baseVariant.stock,
                  options: selectedOptions,
                },
                overrideAccess: true,
              })
            }
          }
        }

        const variantId = String(targetVariant.id)

        const cart =
          cartsRes.docs[0] ??
          (await req.payload.create({
            collection: 'carts',
            data: req.user ? { user: req.user.id } : { guestToken: guestToken as string },
            overrideAccess: true,
            req,
          }))

        const existingRes = await req.payload.find({
          collection: 'cart-items',
          where: { and: [{ cart: { equals: cart.id } }, { variant: { equals: variantId } }] },
          limit: 1,
          depth: 0,
          overrideAccess: true,
        })
        const existing = existingRes.docs[0]
        const newQty = (existing?.quantity ?? 0) + delta

        if (newQty > targetVariant.stock) {
          return Response.json({ error: 'Yetersiz stok.' }, { status: 409 })
        }

        if (newQty <= 0) {
          if (existing) {
            await req.payload.delete({
              collection: 'cart-items',
              id: existing.id,
              overrideAccess: true,
            })
          }
          return Response.json({ variantId, quantity: 0 })
        }

        if (existing) {
          await req.payload.update({
            collection: 'cart-items',
            id: existing.id,
            data: { quantity: newQty },
            depth: 0,
            overrideAccess: true,
          })
        } else {
          await req.payload.create({
            collection: 'cart-items',
            data: { cart: cart.id, variant: variantId, quantity: newQty },
            depth: 0,
            overrideAccess: true,
          })
        }

        return Response.json({ variantId, quantity: newQty })
      },
    },
  ],
  fields: [
    { name: 'user', type: 'relationship', relationTo: 'users', index: true },
    { name: 'guestToken', type: 'text', index: true },
  ],
}