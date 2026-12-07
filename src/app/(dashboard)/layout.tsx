'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Settings } from 'lucide-react'
import { canAccessPage } from '@/lib/access-control'
import { useOnlineConnection } from '@/lib/production-board'
import Sidebar from '@/components/layout/sidebar'
import Header from '@/components/layout/header'
import OnlineStatus from '@/components/layout/online-status'
import styles from '@/components/layout/workspace.module.css'
import CustomerServiceProvider from '@/components/layout/customer-service-provider'
import RoomNavigation from '@/components/layout/room-navigation'

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const connection = useOnlineConnection()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  return (
    <><RoomNavigation /><CustomerServiceProvider key={connection.profile?.id}><div className={`${styles.shell} flex h-dvh overflow-hidden bg-[var(--background)]`}>
      <a href="#main-content" className={styles.skipLink}>Langsung ke konten</a>
      <Sidebar collapsed={sidebarCollapsed} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Header sidebarCollapsed={sidebarCollapsed} onToggleSidebar={() => setSidebarCollapsed(value => !value)} actions={canAccessPage(connection.profile?.role, '/admin') && <Link href="/admin" title="Pusat Admin" aria-label="Pusat Admin" className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white transition-colors hover:bg-brand-700"><Settings aria-hidden="true" className="h-[18px] w-[18px]" /></Link>} />
        <main id="main-content" tabIndex={-1} className={`${styles.main} flex-1 overflow-y-auto p-4 sm:p-6`}><OnlineStatus className="flex min-h-full flex-col">{children}</OnlineStatus></main>
      </div>
    </div></CustomerServiceProvider></>
  )
}
