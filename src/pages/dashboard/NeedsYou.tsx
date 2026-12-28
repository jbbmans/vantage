import { useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { Skeleton } from '@/components/ui/primitives';
import { useFocusHandoff } from '@/lib/focusHandoff';
import { RECORD_COUNTED, RECORD_PAGE_MAX } from '../../../shared/recordLists';
import { formatNumber } from '../../../shared/metrics';
import type { Need, NeedTier, TodayList } from '../../../shared/today';
import { NeedItem } from './NeedItem';
import { SubHead } from './RequestGroup';
import { useTodayMoves } from './useTodayMoves';

/** How many of the list Today shows before Show all. */
const NEEDS_SHOWN = 8;
const TIER_HEADING: Record<NeedTier, string> = {
  overdue: 'Overdue',
  asked: 'Questions and reviews',
  soon: 'Due soon',
  holding: 'In your hands',
  upkeep: 'Started, not finished',
};

/** Own open tasks or goals past the page Today reads: how many there are, counted up to RECORD_COUNTED. */
export interface Cut { tasks: { total: number; more: boolean } | null; goals: { total: number; more: boolean } | null }
const howManyHeld = (c: { total: number; more: boolean }) => (c.more ? `more than ${formatNumber(RECORD_COUNTED)}` : formatNumber(c.total));

function CutNote({ cut }: { cut: Cut }) {
  if (!cut.tasks && !cut.goals) return null;
  return (
    <div className="space-y-1 border-t border-line px-4 py-2 text-xs text-ink-3">
      {cut.tasks && <p>You hold {howManyHeld(cut.tasks)} open tasks. Today reads the {formatNumber(RECORD_PAGE_MAX)} due soonest. <Link to="/work/tasks" className="link">See them all on Tasks</Link></p>}
      {cut.goals && <p>You have {howManyHeld(cut.goals)} active goals. Today reads the {formatNumber(RECORD_PAGE_MAX)} ending soonest. <Link to="/goals" className="link">See them all on Goals</Link></p>}
    </div>
  );
}

/** Everything that needs the person, in one order (shared/today.ts), under a heading for each stretch of it. */
export function NeedsYou({ list, loading, failed, capped, cut, onRetry }: { list: TodayList; loading: boolean; failed: boolean; capped: boolean; cut: Cut; onRetry: () => void }) {
  // Kept for this place in the history, as the queue's is, so the browser's Back finds the list as it was left; a new visit
  // to Today starts short.
  const qc = useQueryClient();
  const key = ['today-return', useLocation().key];
  const [all, setAll] = useState(() => qc.getQueryData<boolean>(key) ?? false);
  const toggle = () => { qc.setQueryData<boolean>(key, !all); setAll(!all); };
  const listId = useId();
  const moves = useTodayMoves();
  const listed = useRef<HTMLDivElement>(null);
  useFocusHandoff(listed);
  const shown = all ? list.needs : list.needs.slice(0, NEEDS_SHOWN);
  const groups: Array<{ tier: NeedTier; needs: Need[] }> = [];
  for (const need of shown) {
    const last = groups[groups.length - 1];
    if (last && last.tier === need.tier) last.needs.push(need);
    else groups.push({ tier: need.tier, needs: [need] });
  }
  const more = list.needs.length - NEEDS_SHOWN;
  return (
    <section aria-labelledby="needs-you" data-tutorial="today-needs-you" className="card min-w-0 scroll-mt-24">
      <header className="panel-head flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-3.5">
        <div className="min-w-0 flex-1 basis-32">
          <div className="flex items-baseline gap-2">
            <h2 id="needs-you" className="text-[0.9375rem] font-semibold leading-snug tracking-[-0.01em] text-ink">Needs you</h2>
            {!loading && list.needs.length > 0 && <span className="fig text-xs text-ink-3">{formatNumber(list.needs.length)}{capped ? ' or more' : ''}</span>}
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-3">In the order to take it: what is overdue, what you are asked, what is due soon, what you hold, then what you started. Check a task off with its circle, or open a row to work it.</p>
        </div>
      </header>
      <div ref={listed} className="card-body" id={listId}>
        {failed && <NeedsFailed onRetry={onRetry} />}
        {loading ? <Skeleton className="m-4 h-24" /> : list.needs.length === 0 ? failed ? null : (
          <p className="px-4 py-3 text-sm text-ink-2">Nothing needs you right now. When work comes to you, someone asks you something, or something you hold falls due, it is listed here first.</p>
        ) : groups.map((g, i) => (
          <div key={`${g.tier}-${i}`} className="border-line [&:not(:last-child)]:border-b">
            <SubHead>{TIER_HEADING[g.tier]}</SubHead>
            <ol className="divide-y divide-line">{g.needs.map((n) => <NeedItem key={n.key} need={n} moves={moves} />)}</ol>
          </div>
        ))}
        {!loading && more > 0 && (
          <div className="border-t border-line px-4 py-2">
            <button type="button" onClick={toggle} aria-expanded={all} aria-controls={listId} className="tap inline-flex items-center text-xs font-medium text-accent hover:underline">
              {all ? 'Show fewer' : `Show all ${formatNumber(list.needs.length)}`}
            </button>
          </div>
        )}
        {!loading && <CutNote cut={cut} />}
      </div>
    </section>
  );
}

function NeedsFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 border-b border-line px-4 py-3 text-sm text-ink-2 [&:last-child]:border-b-0">
      Part of what needs you could not load, so this list may be missing something.
      <button type="button" onClick={onRetry} className="tap inline-flex items-center text-sm font-medium text-accent hover:underline">Try again</button>
    </p>
  );
}
