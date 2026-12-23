'use client'

import { LogOut, UserRoundPen, ChevronDown, Headset, Moon, Sun, ArrowLeft } from 'lucide-react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useOnlineConnection } from '@/lib/production-board'
import { canAccessPage, roleLabel } from '@/lib/access-control'
import { pageBack } from '@/lib/page-back'
import { clearOrderPhotoThumbs } from '@/lib/order-photo-thumb'
import { createClient } from '@/lib/supabase/client'
import { whatsappUrl } from '@/lib/customer-service'
import { useCustomerService } from './customer-service-provider'
import NotificationBell from './notification-bell'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

const AccountEditor = dynamic(() => import('./account-editor'))

const pageTitles: Record<string, string> = {
  '/orders': 'Semua Order',
  '/orders/new': 'Tambah Order',
  '/orders/new/desain': 'Tambah Design',
  '/schedule': 'Board Produksi',
  '/schedule/desain': 'Board Desain',
  '/reports': 'Laporan Proses',
  '/archives': 'Laporan Arsip',
}

function subscribeToTheme(onChange: () => void) {
  window.addEventListener('theme-change', onChange)
  return () => window.removeEventListener('theme-change', onChange)
}

function getTheme() {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function useTheme() {
  const isDark = useSyncExternalStore(subscribeToTheme, getTheme, () => 'light') === 'dark'
  function toggleTheme() {
    const nextTheme = isDark ? 'light' : 'dark'
    document.documentElement.classList.toggle('dark', nextTheme === 'dark')
    document.documentElement.dataset.theme = nextTheme
    try { localStorage.setItem('printex-theme', nextTheme) } catch { /* Theme still works when storage is unavailable. */ }
    window.dispatchEvent(new Event('theme-change'))
  }
  return { isDark, toggleTheme }
}

// On phones the theme switch moves into the account menu to keep the header on one row.
function ThemeToggle() {
  const { isDark, toggleTheme } = useTheme()

  return (
    <button
      // Browser form extensions can inject fdprocessedid before hydration.
      suppressHydrationWarning
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
      title={isDark ? 'Mode terang' : 'Mode gelap'}
      className="hidden h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800 sm:flex"
    >
      {isDark ? <Sun className="h-[18px] w-[18px] text-amber-400" /> : <Moon className="h-[18px] w-[18px]" />}
    </button>
  )
}

/** Left of the title on every page that was opened from another page. */
function BackButton() {
  const role = useOnlineConnection().profile?.role
  const back = pageBack(usePathname(), useSearchParams().get('from'), role)
  return back && <Link href={back.href} aria-label={back.label} title={back.label} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-brand-600"><ArrowLeft aria-hidden="true" className="h-[18px] w-[18px]" /></Link>
}

// Pages without a sidebar (the dashboard) pass `leading` instead of the back button and title, and `actions` before the bell.
// `toolbar` sits between both sides on wide screens and on its own row on phones.
export default function Header({ leading, actions, toolbar }: { leading?: ReactNode; actions?: ReactNode; toolbar?: ReactNode }) {
  const {profile}=useOnlineConnection()
  const { isDark, toggleTheme } = useTheme()
  const contact = useCustomerService()
  const supportUrl = !contact.loading && !contact.error ? whatsappUrl(contact.number) : null
  const pathname = usePathname()
  const [showMenu, setShowMenu] = useState(false)
  const [editingAccount, setEditingAccount] = useState(false)
  const accountMenu = useRef<HTMLDivElement>(null)
  const accountTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!showMenu) return
    const outside = (event: PointerEvent) => {
      if (!accountMenu.current?.contains(event.target as Node)) setShowMenu(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setShowMenu(false); accountTrigger.current?.focus() }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [showMenu])

  const title = pathname.endsWith('/edit')
    ? 'Edit Order'
    : pathname.endsWith('/spk')
    ? 'Preview SPK'
    : pathname.endsWith('/terbitkan')
    ? 'Penerbitan SPK'
    : pathname.startsWith('/orders/') && !pathname.startsWith('/orders/new')
    ? 'Detail Order'
    : pathname === '/admin' || pathname.startsWith('/admin/')
    ? 'Pusat Admin'
    : pathname === '/dashboard' || pathname.startsWith('/dashboard/')
    ? 'Dashboard'
    : pageTitles[pathname] ?? 'Printex Monitoring'

  return (
    <header className={`workspace-header sticky top-0 z-20 flex min-h-16 shrink-0 w-full items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200 bg-white px-4 sm:px-6 flex-wrap py-2`}>
      <div className="order-1 flex min-w-0 items-center gap-3">
        {leading ?? <>
        <Suspense fallback={null}><BackButton /></Suspense>
        <h1 className="page-title">{title}</h1>
        </>}
      </div>

      {toolbar && <div className="order-3 flex w-full min-w-0 flex-wrap items-center gap-2 md:order-2 md:ml-auto md:w-auto md:gap-3">{toolbar}</div>}
      <div className="order-2 ml-auto flex items-center gap-2 sm:gap-3 md:order-3">
        {actions}
        <NotificationBell />
        <ThemeToggle />

        <div ref={accountMenu} className="relative">
          <button
            // Ignore extension-added attributes on this control only.
            suppressHydrationWarning
            ref={accountTrigger}
            type="button"
            aria-label="Menu akun"
            aria-expanded={showMenu}
            aria-controls="account-menu"
            onClick={() => setShowMenu(!showMenu)}
            className="flex items-center gap-2.5 rounded-xl border border-slate-200 px-1 py-1 transition-colors hover:bg-slate-50 sm:px-3 sm:py-1.5"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-slate-700 text-xs font-bold">
              {profile?.full_name.slice(0,2).toUpperCase() ?? '…'}
            </div>
            <div className="hidden sm:block text-left">
              <p className="text-xs font-semibold text-slate-900 leading-none">{profile?.full_name ?? 'Akun'}</p>
              <p className="text-xs text-slate-400 leading-none mt-0.5">{roleLabel(profile?.role)}</p>
            </div>
            <ChevronDown className="hidden h-4 w-4 text-slate-400 sm:block" />
          </button>

          {showMenu && (
            <div id="account-menu" className="absolute right-0 z-40 mt-2 w-52 rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
              <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500 sm:hidden"><span className="block font-semibold text-slate-900">{profile?.full_name ?? 'Akun'}</span>{roleLabel(profile?.role)}</p>
              <button type="button" disabled={!profile} onClick={() => { setShowMenu(false); setEditingAccount(true) }} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
                <UserRoundPen className="h-4 w-4" />
                Edit Akun
              </button>
              {canAccessPage(profile?.role, '/admin/akun') && <Link href="/admin/akun" onClick={() => setShowMenu(false)} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">Kelola Akun</Link>}
              <button type="button" onClick={toggleTheme} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 sm:hidden">
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{isDark ? 'Mode terang' : 'Mode gelap'}
              </button>
              {supportUrl && <a href={supportUrl} target="_blank" rel="noopener noreferrer" onClick={() => setShowMenu(false)} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"><Headset className="h-4 w-4" />Hubungi Kami</a>}
              {/* A full navigation clears the in-memory production store on sign-out. */}
              {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
              <button onClick={async()=>{await createClient().auth.signOut();await clearOrderPhotoThumbs();window.location.assign('/login')}} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-red-50">
                <LogOut className="h-4 w-4" />
                Keluar
              </button>
            </div>
          )}
        </div>
      </div>
      {editingAccount && profile && <AccountEditor profile={profile} onClose={() => { setEditingAccount(false); accountTrigger.current?.focus() }} />}
    </header>
  )
}
