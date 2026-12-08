import type { ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'

/** Small centred card for the password pages, in the login page's colours. */
export default function AuthCard({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <main className="flex min-h-dvh items-center justify-center bg-[var(--background)] p-4">
    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <Link href="/login" className="mb-6 flex items-center gap-3" aria-label="Kembali ke halaman masuk">
        <Image src="/printex-brand.jpeg" alt="Logo Printex" width={40} height={40} sizes="40px" className="rounded-[10px]" />
        <span className="text-base font-bold tracking-[0.13em] text-[var(--accent)]">PRINTEX</span>
      </Link>
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
      <p className="mb-6 mt-1 text-sm text-slate-500">{description}</p>
      {children}
      <p className="mt-6 text-center text-sm"><Link href="/login" className="font-medium text-brand-600 hover:underline">Kembali ke halaman masuk</Link></p>
    </div>
  </main>
}
