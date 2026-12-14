import { cn } from '@/lib/utils';
import { formatCents } from '../../../shared/money';
import { formatNumber, NO_VALUE, pluralFormatted } from '../../../shared/metrics';
import type { ErrorFigure } from '../../../shared/errorReports';

function figureText(f: ErrorFigure): string {
  if (f.value == null) return NO_VALUE;
  if (f.kind === 'money') return formatCents(f.value);
  if (f.kind === 'percent') return `${formatNumber(f.value)}%`;
  if (f.kind === 'days') return pluralFormatted(f.value, 'day');
  return formatNumber(f.value);
}

/**
 * A figure, which opens the rows behind it. A dollar figure takes the width of two on a phone, where half the screen
 * cannot hold a value of a million dollars at this size (WCAG 1.4.10); a longer one wraps rather than overflow its card.
 */
export function FigureCard({ figure: f, disabled, onOpen }: { figure: ErrorFigure; disabled: boolean; onOpen: () => void }) {
  const text = figureText(f);
  const sub = f.cents != null ? formatCents(f.cents, { signed: f.id === 'amount_changed' }) : null;
  const hint = f.hint?.replace(/[.\s]+$/, '');
  // The name holds every word the card shows, in the order shown, its hint included (WCAG 2.5.3, label in name). The
  // spaces between the parts are not drawn (the card lays them out); they keep the words apart in the card's own text.
  const name = `${f.label}: ${text}${sub ? `, ${sub}` : ''}.${hint ? ` ${hint}.` : ''}${disabled ? '' : ' Show the rows'}`;
  return (
    <button type="button" disabled={disabled} onClick={onOpen} data-tutorial="error-reports-figure" aria-label={name}
      className={cn('card flex h-full min-w-0 flex-col justify-between p-4 text-left', f.kind === 'money' && 'col-span-2 md:col-span-1', !disabled && 'card-hover', disabled && 'cursor-default')}>
      <span className="line-clamp-2 text-sm font-medium leading-snug text-ink-2">{f.label}</span>{' '}
      <span className="mt-3 flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="stat-value min-w-0 max-w-full [overflow-wrap:anywhere]">{text}</span>
        {sub ? <>{' '}<span className="fig min-w-0 max-w-full text-sm text-ink-3 [overflow-wrap:anywhere]">{sub}</span></> : null}
      </span>{' '}
      {hint ? <span className="mt-1.5 line-clamp-2 text-xs text-ink-3">{hint}</span> : null}
    </button>
  );
}
