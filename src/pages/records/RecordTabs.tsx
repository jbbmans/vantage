import { Link, useLocation } from 'react-router-dom';
import { GROUPS } from '@/config/nav';
import { useDrafts } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * Your record's own pages, as tabs under its title (ADR-0067): the overview, then the tabs the menu leaves out, which it
 * stands for. Each keeps its address. A tab may carry a query (the reporting window, ADR-0039) to the page it opens.
 */
export default function RecordTabs({ query = {} }: { query?: Partial<Record<string, string>> }) {
  const { pathname } = useLocation();
  const here = pathname.replace(/\/+$/, '') || '/';
  const tabs = GROUPS.find((g) => g.id === 'records')?.pages.filter((p) => p.to === '/record' || p.tab === '/record') ?? [];
  const drafts = useDrafts().data?.waiting ?? 0;
  return (
    <nav aria-label="Your record" className="no-print -mt-2 mb-6 border-b border-line">
      <div className="tab-strip">
        {tabs.map((p) => {
          const current = here === p.to;
          return (
            <Link key={p.to} to={`${p.to}${query[p.to] ?? ''}`} aria-current={current ? 'page' : undefined}
              className={cn('relative flex shrink-0 items-center gap-1.5 whitespace-nowrap pb-2.5 pt-1 text-sm font-medium transition-colors', current ? 'text-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ink' : 'text-ink-3 hover:text-ink')}>
              {p.label}
              {p.tab && p.count === 'drafts' && drafts ? <span className="rounded-sm bg-surface-2 px-1.5 text-xs tabular-nums text-ink-2">{drafts}</span> : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
