import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { track } from '@/lib/telemetry';
import { Building2, Check, ChevronsUpDown, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { shortcutsOn } from '@/lib/keyboard';
import * as Popover from '@radix-ui/react-popover';
import { useIdentity } from '@/lib/queries';
import { useView, viewLabel } from '@/lib/view';

export function ViewSwitcher({ mobile }: { mobile: boolean }) {
  const { data: identity } = useIdentity();
  const { view, views, setView } = useView(identity);
  const [open, setOpen] = useState(false);
  const keysOn = shortcutsOn(identity?.prefs);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const list = React.useRef<HTMLUListElement>(null);
  const step = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const navigate = useNavigate();
  useEffect(() => {
    const show = () => { if (trigger.current?.offsetParent) setOpen(true); };
    window.addEventListener('vantage:open-views', show);
    return () => window.removeEventListener('vantage:open-views', show);
  }, []);
  const childCount = (id: string) => views.find((v) => v.id === id)?.teams || 0;
  const parent = view?.parent_id ? views.find((v) => v.id === view.parent_id) : null;
  const caption = !view ? identity?.instance.organizationName || 'Workspace' : childCount(view.id) ? `Command · ${childCount(view.id)} ${childCount(view.id) === 1 ? 'team' : 'teams'}` : parent ? viewLabel(parent) : identity?.instance.organizationName || 'Workspace';
  const badge = (viewLabel(view) || identity?.instance.organizationName || 'V').replace(/^the\s+/i, '').slice(0, 3).toUpperCase();
  if (!views.length) {
    return (
      <div className="mx-3 mb-3 mt-1 rounded-[5px] bg-white/[.03] p-1 ring-1 ring-white/[.08]">
        <button type="button" onClick={() => navigate('/settings')} className="flex w-full items-center gap-2.5 rounded-[4px] bg-white/[.04] px-2.5 py-2 text-left hover:bg-white/[.08]">
          <span className="min-w-0 flex-1"><span className="block truncate text-[11px] leading-tight text-white/55">{identity?.instance.organizationName || 'Workspace'}</span><span className="block truncate text-sm font-medium leading-tight text-white">No unit yet</span></span>
        </button>
      </div>
    );
  }
  return (
    <div className="mx-3 mb-3 mt-1 rounded-[5px] bg-white/[.03] p-1 ring-1 ring-white/[.08]">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button ref={trigger} type="button" aria-label={`Viewing ${viewLabel(view)}. Switch view`} aria-keyshortcuts={keysOn ? 'v' : undefined} data-testid="view-switcher"
            className="group flex w-full items-center gap-2.5 rounded-[4px] bg-white/[.04] px-2.5 py-2 text-left transition-colors hover:bg-white/[.08]">
            <span key={view?.id} className="view-badge flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] bg-rail-active text-2xs font-semibold tracking-[0.06em] text-white ring-1 ring-inset ring-marker/45">{badge}</span>
            <span key={`${view?.id}-label`} className="view-label min-w-0 flex-1">
              <span className="block truncate text-[11px] leading-tight text-white/55">{caption}</span>
              <span className="block truncate text-sm font-medium leading-tight text-white">{viewLabel(view)}</span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-white/40 transition-transform duration-300 group-hover:scale-110" aria-hidden />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side={mobile ? 'bottom' : 'right'} align="start" sideOffset={mobile ? 6 : 14} collisionPadding={12} onOpenAutoFocus={(e) => { e.preventDefault(); list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus(); }}
            className="z-50 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-1.5 shadow-pop animate-scale-in focus:outline-none">
            <p className="px-2.5 pb-1.5 pt-1 text-2xs font-semibold uppercase tracking-[0.14em] text-ink-3">Views</p>
            <ul ref={list} onKeyDown={step} className="stagger max-h-[60vh] space-y-0.5 overflow-y-auto p-0.5" role="listbox" aria-label="Views">
              {views.map((v, i) => {
                const kids = childCount(v.id);
                const selected = v.id === view?.id;
                return (
                  <li key={v.id} style={{ '--i': i } as React.CSSProperties}>
                    <button type="button" role="option" aria-selected={selected} onClick={() => { setView(v.id); setOpen(false); track('view.switched', { depth: Math.min(v.depth, 3), whole: kids > 0 }); }}
                      className={cn('flex w-full items-center gap-2.5 rounded-sm py-2 pr-2.5 text-left text-sm transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40', selected && 'bg-accent-soft')}
                      style={{ paddingLeft: `${10 + v.depth * 18}px` }}>
                      <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-sm', kids ? 'bg-deep text-white' : 'bg-surface-3 text-ink-2')}>
                        {kids ? <Building2 className="h-3.5 w-3.5" aria-hidden /> : <Users className="h-3.5 w-3.5" aria-hidden />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-ink">{v.short_name || v.name}</span>
                        <span className="block truncate text-2xs text-ink-3">{kids ? `Whole command · ${kids} ${kids === 1 ? 'team' : 'teams'}` : v.member ? 'Your team' : 'Team'}{v.level === 'full' ? ' · leading' : ''}</span>
                      </span>
                      {selected && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
