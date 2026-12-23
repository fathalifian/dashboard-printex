import { cn } from '@/lib/utils'

interface StatusBadgeProps {
  stepName: string
  isOverdue?: boolean
  size?: 'sm' | 'md'
}

export function StatusBadge(props: StatusBadgeProps) {
  const { stepName, isOverdue, size = 'md' } = props
  if (isOverdue) {
    return (
      <span className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md border font-medium',
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs',
        'bg-red-50 text-red-700 border-red-200'
      )}>
        <span>⚠</span>
        Terlambat
      </span>
    )
  }

  return (
    <span className={cn(
      'inline-flex items-center whitespace-nowrap rounded-md border font-medium',
      size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs',
      'bg-slate-50 text-slate-700 border-slate-200'
    )}>
      {stepName}
    </span>
  )
}
