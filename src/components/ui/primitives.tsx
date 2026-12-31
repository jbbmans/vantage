import React, { forwardRef, useContext, useId } from 'react';
import { Slot } from '@radix-ui/react-slot';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { notHeld } from '@/lib/keyboard';
import { cn } from '@/lib/utils';
import TutorialPrompt from '@/components/TutorialPrompt';
import { TopBarGroup } from '@/components/shell/topBarGroup';

// Square-cut and flat, like a well-made form: a solid fill or a hairline edge, a darker underside for weight, no glow.
const VARIANTS = {
  primary: 'bg-accent text-accent-ink border-transparent shadow-[inset_0_-1px_0_rgb(0_0_0/.22),0_1px_1px_rgb(var(--shadow-rgb)/.12)] hover:brightness-[1.1]',
  // The one global action (Log activity): the palette's signal colour, its accent unless the palette sets one of its own.
  signal: 'bg-signal text-signal-ink border-transparent shadow-[inset_0_-1px_0_rgb(0_0_0/.22),0_1px_1px_rgb(var(--shadow-rgb)/.12)] hover:brightness-[1.1]',
  default: 'bg-surface text-ink border-line-strong shadow-[0_1px_0_rgb(var(--shadow-rgb)/.04)] hover:border-ink-3/60 hover:bg-surface-2',
  soft: 'bg-surface-2 text-ink-2 border-transparent hover:bg-surface-3 hover:text-ink',
  ghost: 'bg-transparent border-transparent text-ink-2 hover:text-ink hover:bg-surface-2',
  danger: 'bg-surface border-line-strong text-bad hover:border-bad/50 hover:bg-bad/[.06]',
  outline: 'bg-transparent border-ink-3/40 text-ink hover:bg-surface-2',
} as const;
const SIZES = { xs: 'h-6 px-2 text-xs gap-1 rounded-sm', sm: 'h-7 px-2.5 text-xs gap-1.5 rounded-sm', md: 'h-9 px-3.5 text-base gap-2 rounded-md', lg: 'h-11 px-5 text-md gap-2 rounded-lg', icon: 'h-9 w-9 justify-center rounded-md', 'icon-sm': 'h-7 w-7 justify-center rounded-sm', 'icon-xs': 'h-6 w-6 justify-center rounded-sm' } as const;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES; asChild?: boolean; loading?: boolean }
/**
 * A button. While `loading`, it keeps focus and ignores presses (aria-disabled, not the native disabled): a focused button
 * that became disabled would drop focus to the page while its request ran (WCAG 2.4.3). Native `disabled` is for `disabled`,
 * and waits while the button works: many a caller's own `disabled` is true for as long as its request runs.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ className, variant = 'default', size = 'md', asChild = false, loading: busy = false, children, disabled, onClick, ...props }, ref) {
  const Comp: any = asChild ? Slot : 'button';
  return (
    <Comp ref={ref} type={asChild ? undefined : (props.type || 'button')} disabled={disabled && !busy}
      className={cn('tap inline-flex shrink-0 items-center justify-center border font-medium leading-none tracking-[0] transition-[background-color,border-color,box-shadow,filter,transform] duration-150 disabled:pointer-events-none disabled:opacity-45', busy && 'cursor-progress opacity-70', VARIANTS[variant], SIZES[size], className)} {...props}
      aria-disabled={busy || props['aria-disabled'] || undefined} aria-busy={busy || undefined} data-loading={busy || undefined}
      // A press while busy does nothing, not even submit its form (an Enter in a field presses the form's submit button).
      onClick={busy ? (e: React.MouseEvent<HTMLButtonElement>) => { e.preventDefault(); e.stopPropagation(); } : onClick}>
      {asChild ? children : <>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}{children}</>}
    </Comp>
  );
});

const finePointer = () => typeof window === 'undefined' || !window.matchMedia?.('(pointer: coarse)').matches;
export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, autoFocus, ...props }, ref) {
  return <input ref={ref} autoFocus={autoFocus && finePointer()} className={cn('field h-9 py-0', className)} {...props} />;
});
export const NumberInput = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function NumberInput({ className, ...props }, ref) {
  return <input ref={ref} type="text" inputMode="decimal" className={cn('field fig h-9 py-0', className)} {...props} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, rows = 3, autoFocus, ...props }, ref) {
  return <textarea ref={ref} rows={rows} autoFocus={autoFocus && finePointer()} className={cn('field resize-y leading-relaxed', className)} {...props} />;
});

const CONTROL_TYPES = new Set(['input', 'select', 'textarea']);
/** An icon beside the control, hidden from assistive technology, is not the control. */
const isDecoration = (el: React.ReactElement) => Boolean((el.props as { 'aria-hidden'?: boolean })['aria-hidden']);

function applyToControl(node: React.ReactElement<any>, extra: Record<string, unknown>): React.ReactNode {
  if (typeof node.type === 'string' && !CONTROL_TYPES.has(node.type)) {
    const kids = React.Children.toArray(node.props.children);
    let done = false;
    const next = kids.map((child) => {
      if (done || !React.isValidElement(child) || isDecoration(child)) return child;
      const applied = applyToControl(child as React.ReactElement<any>, extra);
      if (applied !== child) done = true;
      return applied;
    });
    return done ? React.cloneElement(node, {}, ...next) : node;
  }
  if (node.type === React.Fragment) {
    const kids = React.Children.toArray(node.props.children);
    let done = false;
    const next = kids.map((child) => {
      if (done || !React.isValidElement(child) || isDecoration(child)) return child;
      const applied = applyToControl(child as React.ReactElement<any>, extra);
      if (applied !== child) done = true;
      return applied;
    });
    return React.cloneElement(node, {}, ...next);
  }
  // A control, or a component we trust to forward these through to one.
  return React.cloneElement(node, extra);
}

export function Field({ label, hint, error, children, className, required }: { label: React.ReactNode; hint?: React.ReactNode; error?: string | null; children: React.ReactElement<any>; className?: string; required?: boolean }) {
  const uid = useId();
  const labelId = `${uid}-label`; const errorId = `${uid}-error`; const hintId = `${uid}-hint`;
  const extra: Record<string, unknown> = {};
  if (!children.props['aria-label'] && !children.props['aria-labelledby']) extra['aria-labelledby'] = labelId;
  const described = [children.props['aria-describedby'], hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  if (described) extra['aria-describedby'] = described;
  if (error) extra['aria-invalid'] = true;
  // The asterisk is only drawn, so the control says it too. Not the native attribute: the form checks its own fields.
  if (required) extra['aria-required'] = true;
  return (
    <div className={cn('min-w-0', className)}>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-base font-medium text-ink"><span id={labelId}>{label}</span>{required && <span className="ml-1 text-bad" aria-hidden>*</span>}</span>
        {hint && <span id={hintId} className="min-w-0 break-words text-xs leading-snug text-ink-3">{hint}</span>}
      </div>
      {applyToControl(children, extra)}
      {error && <p id={errorId} className="mt-1 text-xs leading-snug text-bad" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Says why a save was refused where the person is working. Call the function it returns once the form's field errors are
 * set: when they have rendered, focus moves to the first field marked invalid inside `form`, whose own message (a Field's
 * alert) is then the one announcement (WCAG 3.3.1, 2.4.3). When no field there is marked, `elsewhere` says it instead,
 * such as a toast or the form's own message, so a refusal is never silent and never said twice.
 */
export function useRefusal(form: React.RefObject<HTMLElement | null>, elsewhere: (message: string) => void) {
  const [refused, setRefused] = React.useState<{ message: string } | null>(null);
  const say = React.useRef(elsewhere);
  React.useLayoutEffect(() => { say.current = elsewhere; });
  React.useEffect(() => {
    if (!refused) return;
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field) field.focus();
    else say.current(refused.message);
  }, [refused, form]);
  // A new object each time, so the same refusal twice moves focus twice.
  return React.useCallback((message: string) => setRefused({ message }), []);
}

export interface SelectOption { value: string; label: string; disabled?: boolean }
export function Select({ value, onValueChange, options, placeholder = 'Select…', className, disabled, ...rest }: { value?: string | null; onValueChange: (v: string) => void; options: Array<SelectOption | string>; placeholder?: string; className?: string; disabled?: boolean; 'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string; id?: string }) {
  // Radix renders an empty value as the placeholder, so an explicit "any" option ('' value) supplies that text.
  const empty = options.find((o) => typeof o !== 'string' && o.value === '') as SelectOption | undefined;
  const shown = empty?.label ?? placeholder;
  return (
    // Keyed on the option count: Radix shows nothing for a value whose option arrives after it, as ranks do.
    // Always controlled: passing undefined for '' would hand Radix its own state and leave a stale choice showing after a reset.
    <SelectPrimitive.Root key={options.length} value={value ?? ''} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger {...rest} onKeyDown={notHeld} aria-label={rest['aria-label'] ?? (rest['aria-labelledby'] ? undefined : shown)} className={cn('field flex h-9 items-center justify-between gap-2 py-0 text-left', !empty && 'data-[placeholder]:text-ink-3', className)}>
        <span className="truncate"><SelectPrimitive.Value placeholder={shown} /></span>
        <SelectPrimitive.Icon><ChevronDown className="h-4 w-4 shrink-0 text-ink-3" /></SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={6} className="z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl bg-surface shadow-pop animate-scale-in">
          <SelectPrimitive.Viewport className="p-1.5">
            {options.map((opt) => {
              const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
              return (
                <SelectPrimitive.Item key={o.value} value={o.value} disabled={o.disabled} onKeyDown={notHeld} className="relative flex cursor-pointer select-none items-center rounded-sm px-2.5 py-[7px] pr-8 text-base text-ink-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink data-[state=checked]:text-ink data-[disabled]:opacity-40">
                  <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="absolute right-2"><Check className="h-3.5 w-3.5 text-accent" /></SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              );
            })}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

// Flat tags, as on the public page: a soft fill in the tone, no outline.
const TONES = { neutral: 'bg-surface-3 text-ink-2', accent: 'bg-accent-soft text-accent', good: 'bg-good/10 text-good', warn: 'bg-warn/10 text-warn', bad: 'bg-bad/10 text-bad', info: 'bg-info/10 text-info' } as const;
export type Tone = keyof typeof TONES;
export function Badge({ tone = 'neutral', className, children, ...props }: { tone?: Tone; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn('chip', TONES[tone], className)} {...props}>{children}</span>;
}
export const RoleBadge = ({ color, children, className }: { color?: string | null; children: React.ReactNode; className?: string }) => (
  <Badge className={cn('gap-1.5 pl-1.5', className)}><Dot color={color || '#6b7a8f'} />{children}</Badge>
);
export const Dot = ({ color, className }: { color?: string; className?: string }) => <span className={cn('badge-dot', className)} style={{ backgroundColor: color }} aria-hidden />;

export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return <TooltipPrimitive.Provider delayDuration={250} skipDelayDuration={300}>{children}</TooltipPrimitive.Provider>;
}
export function Tooltip({ content, children, side = 'top' }: { content: React.ReactNode; children: React.ReactElement; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  if (!content) return children;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={7} className="z-50 max-w-xs rounded-md bg-deep px-2.5 py-1.5 text-xs leading-snug text-white shadow-pop ring-1 ring-white/10 animate-scale-in">{content}</TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function Panel({ title, subtitle, action, children, className, bodyClassName, id, padded = true, 'data-tutorial': tutorial }: { title?: React.ReactNode; subtitle?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string; bodyClassName?: string; id?: string; padded?: boolean; /** The name a tutorial step shows this panel by (ADR-0034). */ 'data-tutorial'?: string }) {
  return (
    <section id={id} data-tutorial={tutorial} className={cn('card min-w-0 scroll-mt-24', className)}>
      {(title || action) && (
        // The actions go under the title when the two do not fit side by side, and wrap among themselves, so a panel never
        // pushes the page wider than a phone (WCAG 1.4.10). The title keeps at least 8rem beside them before that happens.
        <header className="panel-head flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-3.5">
          <div className="min-w-0 flex-1 basis-32">
            {title && <h2 className="truncate text-[1rem] font-semibold leading-snug tracking-[-0.01em] text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{subtitle}</p>}
          </div>
          {action && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{action}</div>}
        </header>
      )}
      <div className={cn('card-body', padded && 'p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

export function EmptyState({ icon: Icon, title, description, action, className, page = false }: {
  icon?: React.ComponentType<{ className?: string }>; title: string; description?: React.ReactNode; action?: React.ReactNode; className?: string;
  /** All that the page holds, so its title is the page's heading. */
  page?: boolean;
}) {
  const Title = page ? 'h1' : 'p';
  return (
    <div className={cn('flex flex-col items-center justify-center px-4 py-12 text-center', className)}>
      {Icon && <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-surface-2 text-ink-3 shadow-[inset_0_0_0_1px_rgb(var(--line))]"><Icon className="h-[18px] w-[18px]" /></div>}
      <Title className="text-lg font-semibold tracking-[-0.015em] text-ink">{title}</Title>
      {description && <p className="mt-1.5 max-w-sm text-base leading-relaxed text-ink-3">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone, to, icon: Icon }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'accent' | 'good' | 'warn' | 'bad'; to?: string; icon?: React.ComponentType<{ className?: string }> }) {
  // The figure sits a set distance under its label, never pushed to the foot of a card stretched by a neighbour's hint, so
  // the figures in a row line up.
  const body = (
    <div className="card card-hover stat flex h-full min-w-0 flex-col p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        {/* Two lines before an ellipsis: three cards across a phone leave a label about ten characters. */}
        <p className="stat-label line-clamp-2">{label}</p>
        {Icon && <span className="flex h-7 w-7 items-center justify-center rounded-sm bg-surface-2 text-ink-3"><Icon className="h-3.5 w-3.5 shrink-0" /></span>}
      </div>
      <p className={cn('stat-value mt-4', tone === 'accent' && 'text-accent', tone === 'good' && 'text-good', tone === 'warn' && 'text-warn', tone === 'bad' && 'text-bad')}>{value}</p>
      {hint && <p className="mt-1.5 line-clamp-2 text-xs text-ink-3">{hint}</p>}
    </div>
  );
  return to ? <a href={to} onClick={(e) => { e.preventDefault(); window.dispatchEvent(new CustomEvent('vantage:navigate', { detail: to })); }} className="block h-full">{body}</a> : body;
}

/**
 * A strip of choices. The arrow keys choose as they move, which suits a view. Where a choice is saved the moment it is
 * made, pass `immediate`: the arrow keys only move focus, and Enter, Space or a press chooses, so nothing passed on the
 * way is saved. While `saving`, the strip ignores presses and keeps focus, as a Button does while `loading`.
 */
export function Segmented<T extends string>({ value, onChange, options, className, label, size = 'md', disabled = false, immediate = false, saving = false }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: React.ReactNode; ariaLabel?: string; id?: string; controls?: string; /** The name a tutorial step shows this tab by (ADR-0034). */ 'data-tutorial'?: string }>; className?: string; label?: string; size?: 'sm' | 'md'; disabled?: boolean; immediate?: boolean; saving?: boolean }) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const move = (from: number, key: string) => {
    if (disabled || saving) return false;
    let next: number | null = null;
    if (key === 'ArrowRight' || key === 'ArrowDown') next = (from + 1) % options.length;
    else if (key === 'ArrowLeft' || key === 'ArrowUp') next = (from - 1 + options.length) % options.length;
    else if (key === 'Home') next = 0; else if (key === 'End') next = options.length - 1;
    if (next == null) return false;
    if (!immediate) onChange(options[next].value);
    refs.current[next]?.focus();
    return true;
  };
  const off = disabled || saving;
  // One tab is always the way in, even when the value matches none of them.
  const entry = options.some((o) => o.value === value) ? value : options[0]?.value;
  return (
    <div role="tablist" aria-label={label} className={cn('inline-flex max-w-full shrink-0 rounded-lg bg-surface-2 p-[3px] shadow-[inset_0_0_0_1px_rgb(var(--line))] scroll-x scroll-x-quiet', off && 'opacity-60', className)}>
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button key={o.value} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={o.id} data-tutorial={o['data-tutorial']} aria-controls={o.controls} aria-selected={active} aria-label={o.ariaLabel} tabIndex={o.value === entry ? 0 : -1} disabled={disabled} aria-disabled={saving || undefined}
            onClick={() => { if (!saving) onChange(o.value); }} onKeyDown={(e) => { if (move(i, e.key)) e.preventDefault(); }}
            className={cn('shrink-0 whitespace-nowrap rounded-md font-medium transition-[color,background-color,box-shadow] duration-200 focus-visible:-outline-offset-2', size === 'sm' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-base', active ? 'bg-surface text-ink shadow-[0_0_0_1px_rgb(var(--line-strong)),0_1px_1px_rgb(var(--shadow-rgb)/.06)]' : 'text-ink-3 hover:text-ink', off && 'cursor-not-allowed hover:text-ink-3')}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** The id of the tab in a strip whose panel is `panel`, for the panel's aria-labelledby. */
export const tabId = (panel: string, value: string) => `${panel}-tab-${value.replace(/[^\w-]/g, '_')}`;

/**
 * A strip of tabs, as the ARIA tabs pattern has them: one Tab stop (the chosen tab), the arrow keys, Home and End to
 * move along it, and a name for the strip. Pass `panel`, the id of the TabPanel showing the chosen tab, and each tab
 * says it controls that panel and the panel is named by the chosen tab.
 */
export function Tabs<T extends string>({ value, onChange, tabs, className, label, panel }: { value: T; onChange: (v: T) => void; tabs: Array<{ value: T; label: React.ReactNode; count?: number }>; className?: string; label?: string; panel?: string }) {
  const strip = React.useRef<HTMLDivElement | null>(null);
  const ink = React.useRef<HTMLSpanElement | null>(null);
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const entry = tabs.some((t) => t.value === value) ? value : tabs[0]?.value;
  const move = (from: number, key: string) => {
    const last = tabs.length - 1;
    const next = key === 'ArrowRight' ? (from === last ? 0 : from + 1) : key === 'ArrowLeft' ? (from === 0 ? last : from - 1) : key === 'Home' ? 0 : key === 'End' ? last : null;
    if (next == null) return false;
    onChange(tabs[next].value); refs.current[next]?.focus();
    return true;
  };
  const [measured, setMeasured] = React.useState(false);
  // On a narrow screen the strip scrolls. A fade on the side with more tabs says so; a hard edge looked like the end.
  const [more, setMore] = React.useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const edges = React.useCallback(() => {
    const bar = strip.current;
    if (!bar) return;
    const left = bar.scrollLeft > 2;
    const right = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 2;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  }, []);
  React.useEffect(() => {
    // The strip's own scroll, not scrollIntoView: in Chromium that also moves where the next Tab starts, and the first Tab
    // on the page then skipped the skip link and everything before the chosen tab.
    const bar = strip.current;
    const el = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (bar && el && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = el.offsetLeft - (bar.clientWidth - el.offsetWidth) / 2;
  }, [value]);
  React.useLayoutEffect(() => {
    const bar = strip.current;
    if (!bar) return;
    const place = () => {
      const el = bar.querySelector<HTMLElement>('[aria-selected="true"]');
      const line = ink.current;
      if (!el || !line) { setMeasured(false); return; }
      const first = !line.dataset.placed;
      if (first) line.style.transition = 'none';
      line.style.transform = `translateX(${el.offsetLeft}px) scaleX(${el.offsetWidth / 100})`;
      if (first) { void line.offsetWidth; line.style.transition = ''; line.dataset.placed = '1'; }
      setMeasured(true);
    };
    place();
    edges();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { place(); edges(); });
    watch?.observe(bar);
    bar.querySelectorAll('[role="tab"]').forEach((t) => watch?.observe(t));
    return () => watch?.disconnect();
  }, [value, tabs.length, edges]);
  return (
    <div ref={strip} role="tablist" aria-label={label} data-ink={measured || undefined} data-more-left={more.left || undefined} data-more-right={more.right || undefined} onScroll={edges}
      className={cn('tab-bar relative scroll-x scroll-x-canvas scroll-x-quiet', className)}>
      <span ref={ink} className="tab-ink" style={{ opacity: measured ? 1 : 0 }} aria-hidden />
      {tabs.map((t, i) => {
        const active = t.value === value;
        return (
          <button key={t.value} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" aria-selected={active}
            id={panel ? tabId(panel, t.value) : undefined} aria-controls={panel} tabIndex={t.value === entry ? 0 : -1}
            onClick={() => onChange(t.value)} onKeyDown={(e) => { if (move(i, e.key)) e.preventDefault(); }}
            className={cn('tab flex shrink-0 items-center gap-1.5 whitespace-nowrap', active && 'border-accent text-ink')}>
            {t.label}{t.count != null && <span className={cn('fig rounded-sm px-1.5 py-0.5 text-2xs', active ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-ink-3')}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** What a Tabs strip shows for its chosen tab. `id` is the one the strip was given as `panel`; `value` is the chosen tab. */
export function TabPanel({ id, value, className, children }: { id: string; value: string; className?: string; children: React.ReactNode }) {
  return <div role="tabpanel" id={id} aria-labelledby={tabId(id, value)} className={className}>{children}</div>;
}

export function Progress({ value, max = 100, tone = 'accent', className, label = 'Progress' }: { value: number; max?: number; tone?: 'accent' | 'good' | 'warn' | 'bad'; className?: string; label?: string }) {
  const pct = max ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-3', className)} role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full transition-[width] duration-700 [transition-timing-function:var(--ease-spring)]', tone === 'accent' && 'bg-accent', tone === 'good' && 'bg-good', tone === 'warn' && 'bg-warn', tone === 'bad' && 'bg-bad')} style={{ width: `${pct}%` }} />
    </div>
  );
}

export const Skeleton = ({ className }: { className?: string }) => <div className={cn('skeleton', className)} aria-hidden />;
export const Kbd = ({ children }: { children: React.ReactNode }) => <kbd className="kbd">{children}</kbd>;

export function PageHeader({ eyebrow, title, lede, children }: { eyebrow?: string; title: React.ReactNode; lede?: React.ReactNode; children?: React.ReactNode }) {
  // An eyebrow that only repeats the title ("WORK" over "Work") is a line spent saying nothing; the breadcrumb already names the page.
  const same = (a?: string, b?: React.ReactNode) => typeof b === 'string' && Boolean(a) && a!.trim().toLowerCase() === b.trim().toLowerCase();
  const showEyebrow = Boolean(eyebrow) && !same(eyebrow, title);
  // Nor one the top bar already says beside the title ("Records / Duty"): there it is for phones, whose bar shows the title alone.
  const phoneOnly = same(eyebrow, useContext(TopBarGroup));
  // The page's header stands on the page itself (index.css): a quiet eyebrow, the title, a line of context, the page's actions.
  return (
    <div className="masthead">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1 basis-[22rem]">
          {showEyebrow && <p className={cn('eyebrow mb-1.5', phoneOnly && 'sm:hidden')}>{eyebrow}</p>}
          <h1 className="page-title">{title}</h1>
          {lede && <p className="page-lede">{lede}</p>}
          <TutorialPrompt />
        </div>
        {/* No wider than the page, so what it holds wraps or truncates on a phone instead of widening it. */}
        {children && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{children}</div>}
      </div>
    </div>
  );
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: React.ReactNode; description?: React.ReactNode; disabled?: boolean }) {
  return (
    // Off-limits, only the toggle dims: its words stay readable, since they say why it cannot be changed.
    <label className={cn('flex cursor-pointer items-start justify-between gap-4 rounded-md px-1 py-2', disabled && 'cursor-not-allowed')}>
      <span className="min-w-0">
        <span className={cn('block text-base font-medium', disabled ? 'text-ink-2' : 'text-ink')}>{label}</span>
        {description && <span className="mt-0.5 block text-xs leading-relaxed text-ink-3">{description}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={cn('relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors', checked ? 'border-accent bg-accent' : 'border-control bg-surface', disabled && 'opacity-50')}>
        <span className={cn('absolute top-[2px] h-[14px] w-[14px] rounded-full shadow-card transition-[left] duration-150', checked ? 'left-[18px] bg-accent-ink' : 'left-[2px] bg-control')} />
      </button>
    </label>
  );
}
