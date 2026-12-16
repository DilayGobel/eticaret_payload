'use client'

const GUEST_KEY = 'guestToken'

export function getGuestToken(): string {
  let t = localStorage.getItem(GUEST_KEY)
  if (!t) {
    t = crypto.randomUUID()
    localStorage.setItem(GUEST_KEY, t)
  }
  return t
}
export const hasGuestToken = () => Boolean(localStorage.getItem(GUEST_KEY))
export const clearGuestToken = () => localStorage.removeItem(GUEST_KEY)

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)

  try {
    const res = await fetch('/api' + path, {
      cache: 'no-store',
      credentials: 'include',
      signal: init.signal ?? controller.signal,
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'x-guest-token': getGuestToken(),
        ...(init.headers || {}),
      },
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      throw new Error(data?.error || data?.errors?.[0]?.message || 'İstek başarısız oldu.')
    }
    return data as T
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Sunucu yanıt vermedi (zaman aşımı). Lütfen tekrar deneyin.')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export const notifyCartChanged = () => window.dispatchEvent(new Event('cart-changed'))

export async function getCart() {
  const res = await api('/carts?limit=1&depth=0')
  return res.docs[0] ?? null
}

export async function addToCart(variantId: string, delta: number, selectedOptions?: Record<string, string>) {
  return api('/carts/add-item', {
    method: 'POST',
    body: JSON.stringify({ variantId, delta, selectedOptions }),
  })
}

export async function updateCartItem(id: string, quantity: number) {
  await api(`/cart-items/${id}`, { method: 'PATCH', body: JSON.stringify({ quantity }) })
  notifyCartChanged()
}

export async function removeCartItem(id: string) {
  await api(`/cart-items/${id}`, { method: 'DELETE' })
  notifyCartChanged()
}

export async function uploadMedia(file: File, alt?: string) {
  const formData = new FormData()
  formData.append('file', file)
  if (alt) {
    formData.append('alt', alt)
  }

  const res = await fetch('/api/media', {
    method: 'POST',
    credentials: 'include',
    body: formData,
  })

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(errorData.errors?.[0]?.message || errorData.error || 'Görsel yüklenemedi.')
  }

  const data = await res.json()
  return data.doc || data
}

export async function mergeGuestCart() {
  if (!hasGuestToken()) return
  try {
    await api('/carts/merge-guest', {
      method: 'POST',
      body: JSON.stringify({ guestToken: getGuestToken() }),
    })
    clearGuestToken()
  } catch (err) {
    console.error('Sepet birleştirilemedi:', err)
  }
  notifyCartChanged()
}

export async function getCartItems() {
  const data = await api('/cart-items?depth=2&limit=100')
  return data.docs as any[]
}