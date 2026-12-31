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
    return n ? <span className="ml-auto text-xs font-medium tabular-nums text-ink-2">{n}</span> : null;
  };
  const hint = (page: NavPage | NavGroup, wide: boolean, mobile: boolean) => (wide && !mobile && keysOn && page.key
    ? <span className="ml-auto hidden font-mono text-[0.625rem] text-ink-3 group-hover:inline" aria-hidden>G {page.key.toUpperCase()}</span> : null);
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
        <div className={cn('nav-item group pr-1', here && 'text-ink')}>
          <g.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />
          <Link to={g.pages[0].to} onClick={() => setGroupOpen(g.id, true)} className="min-w-0 flex-1 leading-snug after:absolute after:inset-0 after:content-['']" aria-current={single && isCurrent(g.pages[0]) ? 'page' : undefined}>{g.label}</Link>
          {single && g.pages[0].away && <ArrowUpRight className="h-3 w-3 shrink-0 text-ink-3" aria-hidden />}
          {hint(g, wide, mobile)}
          {!single && (
            <button type="button" onClick={() => setGroupOpen(g.id, !open)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the ${g.label} pages`}
              className="relative z-10 ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-ink-3 hover:bg-line-strong/60 hover:text-ink">
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', !open && '-rotate-90')} />
            </button>
          )}
        </div>
        {!single && open && (
          <ul className="relative mb-1 mt-0.5 space-y-px before:absolute before:bottom-1.5 before:left-[19px] before:top-1.5 before:w-px before:bg-line-strong" aria-label={`${g.label} pages`}>
            {g.pages.map((p) => (
              <li key={p.to}>
                {/* A console is an application of its own; the arrow says the link leaves this one. A long label wraps rather than being cut short. */}
                <Link to={p.to} className="nav-item nav-sub group" aria-current={isCurrent(p) ? 'page' : undefined}>
                  <span className="min-w-0 leading-snug">{p.label}</span>
                  {p.away && <ArrowUpRight className="h-3 w-3 shrink-0 text-ink-3" aria-hidden />}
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

export function SectionStrip({ activeGroup, groups, collapsed, counts, isCurrent }: NavProps) {
  // The pages of the group you are in, along the top of the page, where the sidebar does not list them.
  const strip = activeGroup ? groups.find((g) => g.id === activeGroup.id)?.pages ?? [] : [];
  return strip.length > 1 ? (
    // Tabs along a hairline, above the page's title: the page you are on is underlined in the ink.
    <nav data-strip aria-label={`${activeGroup!.label} pages`} className={cn('no-print page -mt-2 mb-6 border-b border-line', !collapsed && 'lg:hidden')}>
      <div className="tab-strip">
        {strip.map((p) => (
          <Link key={p.to} to={p.to} aria-current={isCurrent(p) ? 'page' : undefined}
            className={cn('relative flex shrink-0 items-center gap-1.5 whitespace-nowrap pb-2.5 pt-1 text-sm font-medium transition-colors', isCurrent(p) ? 'text-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ink' : 'text-ink-3 hover:text-ink')}>
            {p.label}
            {p.away && <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden />}
            {p.count && counts[p.count] ? <span className="rounded-sm bg-surface-2 px-1.5 text-xs tabular-nums text-ink-2">{counts[p.count]}</span> : null}
          </Link>
        ))}
      </div>
    </nav>
  ) : null;
}
