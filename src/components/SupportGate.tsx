'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { createContext, useContext } from 'react'
import { useAuth } from './Providers'

const SupportCtx = createContext<any>(null)
export const useSupport = () => useContext(SupportCtx) as any

export function SupportGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const pathname = usePathname()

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

  const tabs = [
    { href: '/support', label: 'Panel', active: pathname === '/support' },
    { href: '/support/tickets', label: 'Destek Talepleri', active: pathname?.startsWith('/support/tickets') },
    { href: '/support/refunds', label: 'İade Talepleri', active: pathname?.startsWith('/support/refunds') },
  ]

  return (
    <SupportCtx.Provider value={user}>
      <div className="chips">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            className="chip"
            href={tab.href}
            style={tab.active ? { fontWeight: 700, borderColor: '#ea580c' } : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </div>
      {children}
    </SupportCtx.Provider>
  )
}