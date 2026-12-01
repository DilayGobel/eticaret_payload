'use client'

import Link from 'next/link'
import { createContext, useContext } from 'react'
import { useAuth } from './Providers'

const SupportCtx = createContext<any>(null)
export const useSupport = () => useContext(SupportCtx) as any

export function SupportGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()

  if (loading) return <p className="muted">Yükleniyor…</p>

  if (!user) {
    return (
      <div className="panel stack">
        <p>Müşteri hizmetleri paneli için giriş yapmalısın.</p>
        <Link className="btn" href="/login">Giriş Yap</Link>
      </div>
    )
  }

  if (user.role !== 'support' && user.role !== 'admin') {
    return (
      <div className="panel stack">
        <p>Bu alana yalnızca müşteri hizmetleri ekibi erişebilir.</p>
        <Link className="btn" href="/">Anasayfaya Dön</Link>
      </div>
    )
  }

  return (
    <SupportCtx.Provider value={user}>
      <div className="chips">
        <Link className="chip" href="/support-panel">Panel</Link>
        <Link className="chip" href="/support-panel/tickets">Destek Talepleri</Link>
        <Link className="chip" href="/support-panel/refunds">İade Talepleri</Link>
      </div>
      {children}
    </SupportCtx.Provider>
  )
}