import { postgresAdapter } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres/drizzle'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

import { Users } from './collections/Users'
import { Media } from './collections/Media'

import { Categories } from './collections/Categories'
import { Sellers } from './collections/Sellers'
import { Products } from './collections/Products'
import { ProductVariants } from './collections/ProductVariants'

import { Carts } from './collections/Carts'
import { CartItems } from './collections/CartItems'
import { Coupons } from './collections/Coupons'

import { Addresses } from './collections/Addresses'
import { Orders } from './collections/Orders'
import { OrderItems } from './collections/OrderItems'
import { Payments } from './collections/Payments'

import { Shipments } from './collections/Shipments'
import { RefundRequests } from './collections/RefundRequests'

import { Tickets } from './collections/Tickets'
import { TicketMessages } from './collections/TicketMessages'
import { InventoryLogs } from './collections/InventoryLogs'

import { SellerApplications } from './collections/SellerApplications'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: { baseDir: path.resolve(dirname) },
  },
  collections: [
    Users,
    Media,
    Categories,
    Sellers,
    Products,
    ProductVariants,
    Carts,
    CartItems,
    Coupons,
    Addresses,
    Orders,
    OrderItems,
    Payments,
    Shipments,
    RefundRequests,
    Tickets,
    TicketMessages,
    InventoryLogs,
    SellerApplications,
  ],
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    idType: 'uuid',
    pool: {
      connectionString: process.env.DATABASE_URL || '',
      max: 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
    },
  }),
  onInit: async (payload) => {
    try {
      const db = (payload.db as any).drizzle
      if (db) {
        const check = await db.execute(sql`
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'shipments' AND column_name = 'delivery_code'
          LIMIT 1;
        `)
        if (!check?.rows?.length) {
          await db.execute(sql`
            ALTER TABLE "shipments"
              ADD COLUMN IF NOT EXISTS "delivery_code" varchar,
              ADD COLUMN IF NOT EXISTS "tracking_history" jsonb,
              ADD COLUMN IF NOT EXISTS "delivered_at" timestamp(3) with time zone;
          `)
        }
      }
    } catch (err) {
      payload.logger.error({ err, msg: 'Shipments kolon kontrolü hatası' })
    }
  },
  sharp,
  plugins: [],
})