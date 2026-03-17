import { WsStatus } from '../lib/types'

interface ConnectionBadgeProps {
  status: WsStatus
}

const STATUS_CONFIG: Record<WsStatus, { label: string; dot: string; badge: string }> = {
  open: {
    label: 'Conectado',
    dot: 'bg-emerald-400',
    badge: 'text-slate-600',
  },
  connecting: {
    label: 'Conectando…',
    dot: 'bg-amber-400 animate-pulse',
    badge: 'text-slate-500',
  },
  closed: {
    label: 'Desconectado',
    dot: 'bg-rose-400',
    badge: 'text-slate-500',
  },
}

export function ConnectionBadge({ status }: ConnectionBadgeProps) {
  const cfg = STATUS_CONFIG[status]

  return (
    <div
      className={`
        inline-flex items-center gap-1.5 px-3 py-1.5
        rounded-full bg-white/90 backdrop-blur-sm
        border border-slate-200/80 shadow-sm
        text-[11px] font-medium tracking-wide
        pointer-events-none select-none
        ${cfg.badge}
      `}
    >
      <span className={`w-[7px] h-[7px] rounded-full flex-shrink-0 ${cfg.dot}`} />
      {cfg.label}
    </div>
  )
}
