// src/utils/shipmentAutoProgress.ts
import { and, eq } from '@payloadcms/db-postgres/drizzle'

export const AUTO_OUT_FOR_DELIVERY_MS = 2 * 60 * 1000 // 2 dakika

export function getShippedAtMs(sh: { trackingHistory?: any; updatedAt?: any }): number | null {
  const history = Array.isArray(sh?.trackingHistory) ? sh.trackingHistory : []
  const shipEntry = [...history]
    .reverse()
    .find((h: any) => h?.status === 'in_transit' && h?.timestamp)

  const raw = shipEntry?.timestamp || sh?.updatedAt
  if (!raw) return null

  const ms = new Date(raw).getTime()
  return Number.isNaN(ms) ? null : ms
}

export async function autoPromoteShipmentIfDue<T extends Record<string, any>>(
  db: any,
  t: any,
  sh: T,
  logger?: any,
): Promise<T> {
  if (!sh?.id || sh.status !== 'in_transit') return sh

  const shippedAtMs = getShippedAtMs(sh)
  if (!shippedAtMs) return sh

  const dueAtMs = shippedAtMs + AUTO_OUT_FOR_DELIVERY_MS
  if (Date.now() < dueAtMs) return sh

  const prevHistory = Array.isArray(sh.trackingHistory) ? sh.trackingHistory : []
  const alreadyHasOut = prevHistory.some((h: any) => h?.status === 'out_for_delivery')
  const outTimestamp = new Date(dueAtMs).toISOString()

  const nextHistory = alreadyHasOut
    ? prevHistory
    : [
        ...prevHistory,
        {
          status: 'out_for_delivery',
          label: 'Dağıtıma çıktı, kurye yolda',
          timestamp: outTimestamp,
        },
      ]

  try {
    const [updated] = await db
      .update(t.shipments)
      .set({
        status: 'out_for_delivery',
        trackingHistory: nextHistory,
        updatedAt: outTimestamp,
      })
      .where(and(eq(t.shipments.id, sh.id), eq(t.shipments.status, 'in_transit')))
      .returning({ id: t.shipments.id })

    if (updated) {
      return {
        ...sh,
        status: 'out_for_delivery',
        trackingHistory: nextHistory,
        updatedAt: outTimestamp,
      }
    }
  } catch (err) {
    logger?.error?.({ err, msg: 'Otomatik dağıtım güncellemesi başarısız' })
  }

  return sh
}