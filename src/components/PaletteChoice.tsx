import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * One palette to choose, shown as a small page in its colours: the rail and its marker, a card on the canvas, and the
 * accent. Used where a person chooses their own palette and where a console chooses one for others (ADR-0078). While
 * `saving`, it ignores presses and keeps focus, as a Button does while `loading`.
 */
export function PaletteChoice({ accent, theme, on, label, hint, onChoose, disabled = false, saving = false }: {
  accent: string; theme: string; on: boolean; label: string; hint: string; onChoose: () => void; disabled?: boolean; saving?: boolean;
}) {
  return (
    <button type="button" aria-pressed={on} onClick={() => { if (!saving) onChoose(); }} disabled={disabled} aria-disabled={saving || undefined}
      className={cn('flex items-center gap-3 rounded-lg border p-2 pr-3 text-left transition-colors disabled:cursor-default aria-disabled:cursor-progress', on ? 'border-accent bg-accent-soft' : 'border-line enabled:hover:border-line-strong')}>
      <span data-accent={accent} data-theme={theme} className="flex h-11 w-16 shrink-0 overflow-hidden rounded-md ring-1 ring-inset ring-black/10" aria-hidden>
        <span className="relative w-4 border-r border-line bg-rail"><span className="absolute inset-x-[3px] top-3 h-1.5 rounded-full bg-marker" /></span>
        <span className="flex flex-1 items-center justify-center bg-canvas">
          <span className="flex h-6 w-8 items-center justify-center rounded bg-surface shadow-card"><span className="h-1.5 w-4 rounded-full bg-accent" /></span>
        </span>
      </span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{label}</span><span className="block text-xs text-ink-3">{hint}</span></span>
      {on && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
    </button>
  );
}
