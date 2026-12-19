import { Link } from 'react-router-dom';
import { Hand, ListChecks, PenLine, UserRoundPlus, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const TILE = 'flex min-w-0 items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-left transition-colors hover:border-line-strong hover:bg-surface-2';

function Words({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint: string }) {
  return (
    <>
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"><Icon className="h-4 w-4" aria-hidden /></span>
      <span className="min-w-0">
        <span className="block text-md font-semibold text-ink">{title}</span>
        <span className="block text-sm text-ink-3">{hint}</span>
      </span>
    </>
  );
}

/**
 * Where to start, said on the page everyone lands on: the things Vantage is for day to day, each one click away with
 * one line on what it does. Somebody who has never seen the menu can do their work from here; a leader has a fourth,
 * for handing work out. It names nothing the menu does not have, so it needs no upkeep of its own.
 */
export function StartHere({ leader }: { leader: boolean }) {
  const log = () => window.dispatchEvent(new CustomEvent('vantage:open-quick-log', { detail: '' }));
  return (
    <nav aria-label="Start here" className={cn('mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2', leader ? 'xl:grid-cols-4' : 'lg:grid-cols-3')}>
      <button type="button" onClick={log} className={TILE}>
        <Words icon={PenLine} title="Log what you did" hint="Type one sentence. Vantage fills in the date, the numbers and the area." />
      </button>
      <Link to="/work/tasks" className={TILE}>
        <Words icon={ListChecks} title="Add a task" hint={leader ? 'A to-do for yourself, or for someone on your team.' : 'A to-do for yourself, with a due date if it has one.'} />
      </Link>
      <Link to="/work/queue?claimed=nobody" className={TILE}>
        <Words icon={Hand} title="Pick up work" hint="Documents in the queue that nobody holds yet." />
      </Link>
      {leader && (
        <Link to="/work/queue" className={TILE}>
          <Words icon={UserRoundPlus} title="Hand out work" hint="Open the queue and choose a name on any document." />
        </Link>
      )}
    </nav>
  );
}
