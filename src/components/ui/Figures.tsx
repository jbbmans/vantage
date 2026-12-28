import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';

export interface Figure { label: string; value: ReactNode; hint?: ReactNode; tone?: 'warn'; to?: string }

/**
 * Figures set on the page itself, a label over each, with no box of their own (ADR-0066): a page's own totals over its
 * list, or the figures inside a panel, where a card for each would be a box in a box. A figure with somewhere to go is
 * a link by its label, underlined so it reads as one.
 */
export function Figures({ items, className }: { items: Figure[]; className?: string }) {
  return (
    <dl className={cn('flex flex-wrap gap-x-10 gap-y-4', className)}>
      {items.map((f) => (
        <div key={f.label} className="stat min-w-0">
          <dt className="stat-label">
            {f.to ? <Link to={f.to} className="underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink-3">{f.label}</Link> : f.label}
          </dt>
          <dd className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className={cn('fig text-[1.625rem] font-semibold leading-none text-ink', f.tone === 'warn' && 'text-warn')}>{f.value}</span>
            {f.hint && <span className="text-sm text-ink-3">{f.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
