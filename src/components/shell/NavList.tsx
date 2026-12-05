import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { HOME, type Count, type NavGroup, type NavPage } from '@/config/nav';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/primitives';

export interface NavProps {
  collapsed: boolean; groups: NavGroup[]; footer: NavPage[]; keysOn: boolean; counts: Record<Count, number | string>; activeGroup: NavGroup | undefined;
  isCurrent: (page: NavPage) => boolean; isOpen: (g: NavGroup) => boolean; setGroupOpen: (id: string, open: boolean) => void;
}

export function NavList({ mobile, collapsed, groups, footer, keysOn, counts, activeGroup, isCurrent, isOpen, setGroupOpen }: NavProps & { mobile: boolean }) {
  const badge = (count?: Count) => {
    const n = count ? counts[count] : 0;
    return n ? <span className="ml-auto rounded-[3px] bg-white/10 px-1.5 py-px font-mono text-[10px] text-white/80">{n}</span> : null;
  };
  const hint = (page: NavPage | NavGroup, wide: boolean, mobile: boolean) => (wide && !mobile && keysOn && page.key
    ? <span className="ml-auto hidden font-mono text-[10px] text-white/35 group-hover:inline" aria-hidden>G {page.key.toUpperCase()}</span> : null);
  const topItem = (page: NavPage, wide: boolean, mobile: boolean) => (
    <Tooltip key={page.to} content={!wide ? page.label : null} side="right">
      <Link to={page.to} className={cn('nav-item group', !wide && 'justify-center px-0')} aria-current={isCurrent(page) ? 'page' : undefined}>
        <page.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />
        {wide && <span className="truncate">{page.label}</span>}
        {hint(page, wide, mobile)}
      </Link>
    </Tooltip>
  );

  const groupItem = (g: NavGroup, wide: boolean, mobile: boolean) => {
    const here = g.id === activeGroup?.id;
    // A narrow rail has room for the group alone; its pages are the strip at the top of the page. The icon is the page
    // you are on only when it opens that page; otherwise it is the group you are in, and the strip names the page.
    if (!wide) {
      return (
        <Tooltip key={g.id} content={g.label} side="right">
          <Link to={g.pages[0].to} className="nav-item justify-center px-0" aria-current={here ? (isCurrent(g.pages[0]) ? 'page' : 'true') : undefined} aria-label={g.label}>
            <g.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />
          </Link>
        </Tooltip>
      );
    }
    const open = isOpen(g);
    const single = g.pages.length === 1;
    return (
      <div key={g.id} className="pt-0.5">
        <div className={cn('nav-item group pr-1', here && 'text-white')}>
          <g.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />
          <Link to={g.pages[0].to} onClick={() => setGroupOpen(g.id, true)} className="min-w-0 flex-1 leading-snug after:absolute after:inset-0 after:content-['']" aria-current={single && isCurrent(g.pages[0]) ? 'page' : undefined}>{g.label}</Link>
          {single && g.pages[0].away && <ArrowUpRight className="h-3 w-3 shrink-0 text-white/40" aria-hidden />}
          {hint(g, wide, mobile)}
          {!single && (
            <button type="button" onClick={() => setGroupOpen(g.id, !open)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the ${g.label} pages`}
              className="relative z-10 ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-white/45 hover:bg-white/10 hover:text-white">
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', !open && '-rotate-90')} />
            </button>
          )}
        </div>
        {!single && open && (
          <ul className="relative mb-1 mt-0.5 space-y-px before:absolute before:bottom-1.5 before:left-[20px] before:top-1.5 before:w-px before:bg-white/10" aria-label={`${g.label} pages`}>
            {g.pages.map((p) => (
              <li key={p.to}>
                {/* A console is an application of its own; the arrow says the link leaves this one. A long label wraps rather than being cut short. */}
                <Link to={p.to} className="nav-item nav-sub group" aria-current={isCurrent(p) ? 'page' : undefined}>
                  <span className="min-w-0 leading-snug">{p.label}</span>
                  {p.away && <ArrowUpRight className="h-3 w-3 shrink-0 text-white/40" aria-hidden />}
                  {badge(p.count) || hint(p, wide, mobile)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  const wide = !collapsed || mobile;
  return (
    <nav className="flex flex-1 flex-col overflow-y-auto px-3 py-2" aria-label="Primary">
      <div className="space-y-0.5">
        {topItem(HOME, wide, mobile)}
        {groups.filter((g) => !g.foot).map((g) => groupItem(g, wide, mobile))}
      </div>
      <div className="mt-auto space-y-0.5 pt-5">
        {groups.filter((g) => g.foot).map((g) => groupItem(g, wide, mobile))}
        {footer.map((p) => topItem(p, wide, mobile))}
      </div>
    </nav>
  );
}

export function SectionStrip({ activeGroup, groups, collapsed, counts, isCurrent }: Pick<NavProps, 'activeGroup' | 'groups' | 'collapsed' | 'counts' | 'isCurrent'>) {
  // The pages of the group you are in, along the top of the page, where the sidebar does not list them.
  const strip = activeGroup ? groups.find((g) => g.id === activeGroup.id)?.pages ?? [] : [];
  return strip.length > 1 ? (
    // On the navy ground, above the masthead (index.css): the page you are on is the white tab.
    <nav data-strip aria-label={`${activeGroup!.label} pages`} className={cn('on-navy no-print page -mt-3 mb-6 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]', !collapsed && 'lg:hidden')}>
      {strip.map((p) => (
        <Link key={p.to} to={p.to} aria-current={isCurrent(p) ? 'page' : undefined}
          className={cn('flex shrink-0 items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-sm font-medium ring-1 ring-inset transition-colors', isCurrent(p) ? 'bg-ink text-rail ring-ink' : 'bg-white/[.04] text-ink-2 ring-white/10 hover:text-ink hover:ring-white/25')}>
          {p.label}
          {p.away && <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden />}
          {p.count && counts[p.count] ? <span className={cn('rounded-[3px] px-1.5 font-mono text-[10px]', isCurrent(p) ? 'bg-rail/10' : 'bg-white/10 text-ink-2')}>{counts[p.count]}</span> : null}
        </Link>
      ))}
    </nav>
  ) : null;
}
