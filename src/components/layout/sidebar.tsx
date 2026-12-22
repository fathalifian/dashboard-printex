'use client'

import Link from 'next/link'
import Image from 'next/image'
import { LayoutDashboard, Columns3, ChartNoAxesCombined, Archive, Lock } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useOnlineConnection } from '@/lib/production-board'
import { canAccessPage, homePath, showsLocks } from '@/lib/access-control'
import CustomerServiceLink from './customer-service-link'

const navigation = [
  { name: 'Dashboard', short: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { name: 'Board Produksi', short: 'Board', href: '/schedule', icon: Columns3 },
  { name: 'Laporan Proses', short: 'Laporan', href: '/reports', icon: ChartNoAxesCombined },
  { name: 'Laporan Arsip', short: 'Arsip', href: '/archives', icon: Archive },
]

export default function Sidebar({ collapsed }: { collapsed: boolean }) {
  const { profile } = useOnlineConnection()
  const pathname = usePathname()
  return (
    <aside className="workspace-sidebar" data-collapsed={collapsed}>
      <Link href={homePath(profile?.role)} className="workspace-brand" aria-label="Printex - beranda">
        <Image src="/printex-brand.jpeg" alt="Logo Printex" width={44} height={44} sizes="44px" loading="eager" className="workspace-brand-logo" />
        <span className="workspace-brand-copy">
          <span className="workspace-brand-name">PRINTEX</span>
          <span className="workspace-brand-subtitle">MONITORING SYSTEM</span>
        </span>
      </Link>
      <nav id="workspace-navigation" aria-label="Navigasi utama">
        {navigation.filter(item => canAccessPage(profile?.role, item.href) || showsLocks(profile?.role)).map(item => {
          const active = pathname === item.href || pathname.startsWith(item.href + '/')
          const Icon = item.icon
          if (!canAccessPage(profile?.role, item.href)) return <span key={item.href} role="link" aria-disabled="true" title={`${item.name} terkunci untuk role Anda`} aria-label={`${item.name}, terkunci`} className="workspace-nav-link workspace-nav-locked"><Icon className="workspace-nav-icon" size={20} aria-hidden="true" /><span className="workspace-nav-label"><span className="md:hidden">{item.short}</span><span className="hidden md:inline">{item.name}</span></span><Lock className="workspace-nav-lock" aria-hidden="true" /></span>
          return <Link key={item.href} href={item.href} title={item.name} aria-label={item.name} aria-current={active ? 'page' : undefined} className="workspace-nav-link"><Icon className="workspace-nav-icon" size={20} aria-hidden="true" /><span className="workspace-nav-label"><span className="md:hidden">{item.short}</span><span className="hidden md:inline">{item.name}</span></span></Link>
        })}
      </nav>
      <CustomerServiceLink />
    </aside>
  )
}
