import type { Metadata } from 'next'
import AuthCard from '../auth-card'
import NewPasswordForm from './new-password-form'

export const metadata: Metadata = { title: 'Kata sandi baru | Printex' }

export default function NewPasswordPage() {
  return <AuthCard title="Buat kata sandi baru" description="Kata sandi minimal 8 karakter. Setelah disimpan Anda langsung masuk ke dashboard.">
    <NewPasswordForm />
  </AuthCard>
}
