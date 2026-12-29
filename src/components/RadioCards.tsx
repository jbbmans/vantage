import { useRef } from 'react';
import { Check, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface RadioCard<T extends string> { value: T; label: string; icon: LucideIcon; hint?: string; disabled?: boolean }

/**
 * A few choices shown as cards, one of them chosen and marked with a check. It moves as a radio group does: one Tab stop,
 * the arrow keys choose the next card that can be chosen, and Space chooses the one with focus. Only for a choice that
 * waits for its form to be saved, since an arrow key makes it.
 */
export function RadioCards<T extends string>({ value, options, onChoose, label, labelledBy, className }: {
  value: T; options: Array<RadioCard<T>>; onChoose: (value: T) => void; label?: string; labelledBy?: string; className?: string;
}) {
  const refs = useRef(new Map<T, HTMLButtonElement | null>());
  const open = options.filter((o) => !o.disabled);
  // The chosen card is the way in; when it cannot be chosen now, the first that can be.
  const entry = open.some((o) => o.value === value) ? value : open[0]?.value;
  const move = (from: T, key: string) => {
    const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
    if (!step) return false;
    const next = open[(open.findIndex((o) => o.value === from) + step + open.length) % open.length].value;
    if (next !== from) { onChoose(next); refs.current.get(next)?.focus(); }
    return true;
  };
  return (
    <div role="radiogroup" aria-label={label} aria-labelledby={labelledBy} className={cn('grid gap-2', className)}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button key={o.value} ref={(el) => { refs.current.set(o.value, el); }} type="button" role="radio" aria-checked={on} disabled={o.disabled} tabIndex={o.value === entry ? 0 : -1}
            onClick={() => onChoose(o.value)} onKeyDown={(e) => { if (move(o.value, e.key)) e.preventDefault(); }}
            className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-left transition-colors disabled:opacity-40', on ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong')}>
            <o.icon className={cn('mt-0.5 h-4 w-4 shrink-0', on ? 'text-accent' : 'text-ink-3')} aria-hidden />
            <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{o.label}</span>{o.hint && <span className="block text-xs leading-snug text-ink-3">{o.hint}</span>}</span>
            {on && <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
