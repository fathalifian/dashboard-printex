import type { Metadata } from 'next'
import AuthCard from '../auth-card'
import ResetRequestForm from './reset-request-form'

export const metadata: Metadata = { title: 'Lupa kata sandi | Printex' }

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  return <AuthCard title="Lupa kata sandi" description="Masukkan email akun Anda. Kami kirim link untuk membuat kata sandi baru.">
    {error === 'link' && <p role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">Link sudah kedaluwarsa atau pernah dipakai. Buka link dari perangkat dan browser yang sama saat meminta, atau minta link baru di bawah.</p>}
    <ResetRequestForm />
  </AuthCard>
}
