'use client'

import Link from 'next/link'
import Image from 'next/image'
import { LayoutDashboard, Columns3, ChartNoAxesCombined, Archive, ClipboardList, Palette } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useOnlineConnection } from '@/lib/production-board'
import { canAccessPage, homePath, usesDesignBoard } from '@/lib/access-control'
import CustomerServiceLink from './customer-service-link'
import SidebarToggle from './sidebar-toggle'

const DESIGN_BOARD = '/schedule/desain'
const navigation = [
  { name: 'Dashboard', short: 'Beranda', href: '/dashboard', icon: LayoutDashboard },
  { name: 'Board Produksi', short: 'Board', href: '/schedule', icon: Columns3 },
  { name: 'Board Desain', short: 'Desain', href: DESIGN_BOARD, icon: Palette },
  { name: 'Laporan Proses', short: 'Laporan', href: '/reports', icon: ChartNoAxesCombined },
  { name: 'Semua Order', short: 'Order', href: '/orders', icon: ClipboardList },
  { name: 'Laporan Arsip', short: 'Arsip', href: '/archives', icon: Archive },
]

export default function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { profile } = useOnlineConnection()
  const pathname = usePathname()
  const items = navigation.filter(item => canAccessPage(profile?.role, item.href) && (item.href !== DESIGN_BOARD || usesDesignBoard(profile?.role)))
  // The most specific page wins: the design board lives below /schedule.
  const current = items.map(item => item.href).filter(href => pathname === href || pathname.startsWith(href + '/')).sort((a, b) => b.length - a.length)[0]
  return (
    <aside className="workspace-sidebar" data-collapsed={collapsed}>
      <div className="workspace-brand-row">
      <Link href={homePath(profile?.role)} className="workspace-brand" aria-label="Printex - beranda">
        <Image src="/printex-brand.jpeg" alt="Logo Printex" width={44} height={44} sizes="44px" loading="eager" className="workspace-brand-logo" />
        <span className="workspace-brand-copy">
          <span className="workspace-brand-name">PRINTEX</span>
          <span className="workspace-brand-subtitle">MONITORING SYSTEM</span>
        </span>
      </Link>
      <SidebarToggle collapsed={collapsed} onToggle={onToggle} />
      </div>
      <nav id="workspace-navigation" aria-label="Navigasi utama">
        {items.map(item => {
          const active = item.href === current
          const Icon = item.icon
          return <Link key={item.href} href={item.href} title={item.name} aria-label={item.name} aria-current={active ? 'page' : undefined} className="workspace-nav-link"><Icon className="workspace-nav-icon" size={20} aria-hidden="true" /><span className="workspace-nav-label"><span className="md:hidden">{item.short}</span><span className="hidden md:inline">{item.name}</span></span></Link>
        })}
      </nav>
      <CustomerServiceLink />
    </aside>
  )
}
