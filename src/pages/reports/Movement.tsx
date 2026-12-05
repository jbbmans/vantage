import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import type { Movement } from '../../../shared/delta';
import { cn } from '@/lib/utils';

export function MovementTile({ label, m, format }: { label: string; m: Movement; format: (n: number) => string }) {
  const Icon = m.direction === 'up' ? TrendingUp : m.direction === 'down' ? TrendingDown : Minus;
  return <div className="rounded-lg border border-line p-3"><p className="text-xs text-ink-3">{label}</p><p className="fig mt-1 text-lg font-semibold text-ink">{format(m.current)}</p><p className={cn('mt-0.5 flex items-center gap-1 text-xs', m.direction === 'up' ? 'text-good' : m.direction === 'down' ? 'text-bad' : 'text-ink-3')}><Icon className="h-3.5 w-3.5" />{m.isNew ? 'new' : m.lapsed ? 'lapsed' : m.pct == null ? 'no prior' : `${m.pct >= 0 ? '+' : ''}${Math.round(m.pct)}%`}<span className="text-ink-3"> · prior {format(m.prior)}</span></p></div>;
}
export function MovementInline({ m, format }: { m: Movement; format: (n: number) => string }) {
  return <span className={cn('fig text-xs', m.direction === 'up' ? 'text-good' : m.direction === 'down' ? 'text-bad' : 'text-ink-3')}>{format(m.prior)} → {format(m.current)}</span>;
}
