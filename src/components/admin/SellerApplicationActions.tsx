'use client'

import React, { useEffect, useState } from 'react'
import { useDocumentInfo } from '@payloadcms/ui'

export const SellerApplicationActions: React.FC = () => {
  const { id } = useDocumentInfo()
  const [status, setStatus] = useState<string | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!id) {
      setLoading(false)
      return
    }
    fetch(`/api/seller-applications/${id}?depth=0`, {
      credentials: 'include',
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((doc) => {
        if (doc?.status) setStatus(doc.status)
        if (doc?.rejectionReason) setRejectionReason(doc.rejectionReason)
      })
      .finally(() => setLoading(false))
  }, [id])

  if (!id || loading) return null

  const handleApprove = async () => {
    if (!window.confirm('Bu satıcı başvurusu onaylansın ve kullanıcıya satıcı yetkisi verilsin mi?')) {
      return
    }
    setFeedback(null)
    setBusy('approve')
    try {
      const res = await fetch(`/api/seller-applications/${id}/approve`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Başvuru onaylanamadı.')
      setStatus('approved')
      setFeedback({ ok: true, text: 'Başvuru onaylandı ve mağaza oluşturuldu.' })
      setTimeout(() => window.location.reload(), 600)
    } catch (err: any) {
      setFeedback({ ok: false, text: err.message || 'Bir hata oluştu.' })
    } finally {
      setBusy(null)
    }
  }

  const handleReject = async () => {
    if (rejectionReason.trim().length < 5) {
      setFeedback({ ok: false, text: 'En az 5 karakterlik bir ret gerekçesi girin.' })
      return
    }
    setFeedback(null)
    setBusy('reject')
    try {
      const res = await fetch(`/api/seller-applications/${id}/reject`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rejectionReason: rejectionReason.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Başvuru reddedilemedi.')
      setStatus('rejected')
      setFeedback({ ok: true, text: 'Başvuru reddedildi.' })
      setTimeout(() => window.location.reload(), 600)
    } catch (err: any) {
      setFeedback({ ok: false, text: err.message || 'Bir hata oluştu.' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      style={{
        padding: 14,
        borderRadius: 8,
        border: '1px solid #d1d5db',
        background: '#f9fafb',
        color: '#111827',
        display: 'grid',
        gap: 10,
        marginBottom: 16,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 14 }}>Başvuru Değerlendirme</div>

      {feedback && (
        <div
          style={{
            fontSize: 13,
            padding: '8px 10px',
            borderRadius: 6,
            background: feedback.ok ? '#ecfdf5' : '#fef2f2',
            color: feedback.ok ? '#065f46' : '#991b1b',
            border: `1px solid ${feedback.ok ? '#a7f3d0' : '#fecaca'}`,
          }}
        >
          {feedback.text}
        </div>
      )}

      {status === 'approved' && (
        <div style={{ fontSize: 13, color: '#065f46', fontWeight: 600 }}>
          Onaylandı — Satıcı mağazası oluşturuldu.
        </div>
      )}

      {status === 'rejected' && (
        <div style={{ fontSize: 13, color: '#991b1b', fontWeight: 600 }}>
          Reddedildi
          {rejectionReason && (
            <div style={{ fontWeight: 400, marginTop: 4 }}>Gerekçe: {rejectionReason}</div>
          )}
        </div>
      )}

      {status === 'pending' && (
        <>
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleApprove}
            style={{
              padding: '9px 12px',
              borderRadius: 6,
              border: 'none',
              background: '#16a34a',
              color: '#ffffff',
              fontWeight: 600,
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            {busy === 'approve' ? 'Onaylanıyor…' : 'Başvuruyu Onayla'}
          </button>

          <label style={{ fontSize: 12, fontWeight: 600 }}>Ret Gerekçesi</label>
          <textarea
            rows={3}
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder="Reddedilecekse müşteriye gösterilecek gerekçeyi yazın..."
            style={{
              width: '100%',
              padding: 8,
              borderRadius: 6,
              border: '1px solid #d1d5db',
              fontSize: 13,
            }}
          />

          <button
            type="button"
            disabled={busy !== null}
            onClick={handleReject}
            style={{
              padding: '9px 12px',
              borderRadius: 6,
              border: 'none',
              background: '#dc2626',
              color: '#ffffff',
              fontWeight: 600,
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            {busy === 'reject' ? 'Reddediliyor…' : 'Başvuruyu Reddet'}
          </button>
        </>
      )}
    </div>
  )
}