import { Clock3, MessageCircle, Package, Printer, Sheet, UserRound, Users, type LucideIcon } from 'lucide-react'
import { normalizeRole } from '@/lib/access-control'

export type AdminSectionId = 'akun' | 'mesin' | 'waktu-kerja' | 'pengaturan-produk' | 'link-stok' | 'customer-service' | 'profil'
export type AdminSection = {
  id: AdminSectionId
  href: string
  label: string
  description: string
  icon: LucideIcon
  group: 'Operasional' | 'Sistem'
  /** Roles that may open the section; omitted means every admin role. */
  roles?: readonly ('owner' | 'admin')[]
}

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { id: 'mesin', href: '/admin/mesin', label: 'Mesin produksi', icon: Printer, group: 'Operasional', description: 'Mesin Fedar, DTF, dan Press. Dipilih saat order masuk Proses Sublim dan dipakai untuk kapasitas.' },
  { id: 'waktu-kerja', href: '/admin/waktu-kerja', label: 'Waktu kerja', icon: Clock3, group: 'Operasional', description: 'Shift, istirahat & setup, operator standar, dan kecepatan desain.' },
  { id: 'pengaturan-produk', href: '/admin/pengaturan-produk', label: 'Pengaturan produk', icon: Package, group: 'Operasional', roles: ['owner', 'admin'], description: 'Jenis pesanan (Sublim, DTF, dan lainnya) serta lebar kertas yang dipilih saat membuat order.' },
  { id: 'link-stok', href: '/admin/link-stok', label: 'Link spreadsheet stok', icon: Sheet, group: 'Operasional', description: 'Dua tombol spreadsheet stok yang tampil di Board Produksi.' },
  { id: 'akun', href: '/admin/akun', label: 'Akun pengguna', icon: Users, group: 'Sistem', roles: ['owner'], description: 'Tambah akun, atur role, nonaktifkan, atau hapus akun.' },
  { id: 'customer-service', href: '/admin/customer-service', label: 'WhatsApp CS', icon: MessageCircle, group: 'Sistem', description: 'Nomor WhatsApp untuk tombol Hubungi Kami dan untuk pelanggan di halaman Lacak.' },
  { id: 'profil', href: '/admin/profil', label: 'Akun saya', icon: UserRound, group: 'Sistem', description: 'Ubah nama dan password akun yang sedang login.' },
]

export function canOpenSection(section: AdminSection, role: unknown) {
  const normalized = normalizeRole(role)
  if (!normalized || normalized === 'operator') return false
  return !section.roles || section.roles.includes(normalized)
}
