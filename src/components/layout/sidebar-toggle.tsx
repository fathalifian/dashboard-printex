import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'

/** Sits right of the logo; below it while the sidebar is collapsed. Phones have no collapsible sidebar. */
export default function SidebarToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = collapsed ? 'Perluas sidebar' : 'Perkecil sidebar'
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose
  return <button type="button" className="workspace-sidebar-toggle" onClick={onToggle} aria-expanded={!collapsed} aria-controls="workspace-navigation" aria-label={label} title={label}><Icon size={16} aria-hidden="true" /></button>
}
