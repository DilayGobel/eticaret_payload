import { SupportGate } from '@/components/SupportGate'

export default function SupportLayout({ children }: { children: React.ReactNode }) {
  return <SupportGate>{children}</SupportGate>
}