import { redirect } from 'next/navigation'

// Pusat Admin has no overview page: open the first menu, which every admin role can see.
export default function AdminIndexPage() {
  redirect('/admin/mesin')
}
