'use client'

import AdminPage from '@/components/admin/admin-page'
import ProductSettings from '@/components/settings/product-settings'

export default function ProductSettingsPage() {
  return <AdminPage section="pengaturan-produk" framed={false}><ProductSettings /></AdminPage>
}
