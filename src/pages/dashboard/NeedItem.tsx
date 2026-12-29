import { Link } from 'react-router-dom';
import { Check, Circle } from 'lucide-react';
import { Badge, Button, type Tone } from '@/components/ui/primitives';
import { DueText } from '@/components/common';
import { WorkRow } from '@/components/work';
import { documentName } from '../../../shared/documentName';
import { DRAFT_KIND_LABELS } from '../../../shared/draftKinds';
import { REQUEST_KIND_LABELS } from '../../../shared/requestKinds';
import { formatNumber } from '../../../shared/metrics';
import type { Need } from '../../../shared/today';
import { cn, timeAgo } from '@/lib/utils';
import type { TodayMoves } from './useTodayMoves';

const REMINDER_BADGE: Record<string, string> = { 'goals-due': 'Goals', 'fitrep-period': 'FITREP', readiness: 'Readiness' };
const HIGH = new Set(['high', 'critical']);

/**
 * One thing that needs the person. With `moves` (the Needs you list), a row whose whole job is one click offers it in
 * place: a task is checked off, and a case that follows no procedure is marked done. Everything else opens.
 */
export function NeedItem({ need, moves }: { need: Need; moves?: TodayMoves }) {
  const overdue = need.tier === 'overdue';
  switch (need.kind) {
    case 'work': {
      const w = need.item;
      const name = documentName(w);
      return (
        <WorkRow item={w} action={moves?.canFinish(w)
          ? <Button size="sm" loading={moves.busy.has(w.id)} aria-label={`Mark ${name} done`} onClick={() => { void moves.finish(w); }}><Check className="h-3.5 w-3.5" aria-hidden />Done</Button>
          : undefined} />
      );
    }
    case 'task': {
      const t = need.task;
      // Busy, the circle keeps focus and ignores presses, as a busy Button does.
      const checking = Boolean(moves?.busy.has(`task:${t.id}`));
      return (
        <NeedRow to={`/records/tasks/${t.id}`} badge="Task" tone={HIGH.has(String(t.priority)) ? 'warn' : 'neutral'} overdue={overdue} title={t.title} detail={t.notes}
          meta={t.due_date && <span className={cn(overdue && 'text-bad')}><DueText value={t.due_date} /></span>}
          lead={moves?.canCheckOff(t) ? (
            <button type="button" aria-disabled={checking || undefined} onClick={() => { if (!checking) void moves.checkOff(t); }} title="Mark done" aria-label={`Complete task: ${t.title}`}
              className="rounded-full p-1 text-ink-3 hover:bg-good/10 hover:text-good aria-disabled:opacity-70"><Circle className="h-5 w-5" aria-hidden /></button>
          ) : undefined} />
      );
    }
    case 'step': {
      const s = need.step;
      return (
        <NeedRow to="/career" badge="Career step" overdue={overdue} title={s.title}
          meta={s.due_date && <span className={cn(overdue && 'text-bad')}><DueText value={s.due_date} prefix="By " /></span>} />
      );
    }
    case 'request': {
      const r = need.request;
      return <NeedRow to={r.url} badge={REQUEST_KIND_LABELS[r.kind]} tone={r.kind === 'review_request' ? 'info' : 'neutral'} title={r.label} detail={`Asked by ${r.author_name}`} meta={timeAgo(r.created_at)} />;
    }
    case 'withdraw': {
      const r = need.request;
      return (
        <NeedRow to={r.url} badge={REQUEST_KIND_LABELS[r.kind]} title={r.label}
          detail={`You asked ${r.addressee_name}, who can no longer answer it. You can withdraw it on the record.`} meta={timeAgo(r.created_at)} />
      );
    }
    case 'duty':
      return <NeedRow to="/record/duty?status=returned" badge="Duty" tone="warn" title={`${formatNumber(need.count)} returned to you to correct`} detail="A reviewer sent it back. Correct it and it goes for review again." />;
    case 'draft': {
      const d = need.draft;
      return (
        <NeedRow to={d.source === 'form' && !d.can_submit ? `/record/drafts?read=${encodeURIComponent(d.id)}` : d.href} badge="Draft" title={d.title}
          detail={`${DRAFT_KIND_LABELS[d.kind].one}${d.about ? ` · for ${d.about}` : ''}`} meta={`saved ${timeAgo(d.updated_at)}`} />
      );
    }
    case 'reminder': {
      const a = need.action;
      return <NeedRow to={a.to} badge={REMINDER_BADGE[a.key] ?? 'Reminder'} title={`${a.count === null ? '' : `${formatNumber(a.count)} `}${a.label}`} detail={a.detail} />;
    }
  }
}

function NeedRow({ to, badge, tone = 'neutral', overdue = false, title, detail, meta, lead }: {
  to: string; badge: string; tone?: Tone; overdue?: boolean; title: string; detail?: string | null; meta?: React.ReactNode;
  /** A control before the row's link, such as a task's check-off. It is beside the link, never inside it. */
  lead?: React.ReactNode;
}) {
  return (
    <li className={lead ? 'flex items-start' : undefined}>
      {lead && <span className="shrink-0 pl-3 pt-2">{lead}</span>}
      <Link to={to} className={cn('flex flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-surface-2 sm:flex-row sm:items-start sm:gap-3', Boolean(lead) && 'min-w-0 flex-1 pl-2')}>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <Badge tone={tone} className="shrink-0">{badge}</Badge>
            {overdue && <Badge tone="bad" className="shrink-0">Overdue</Badge>}
            <span className="line-clamp-2 min-w-0 text-sm font-medium text-ink sm:line-clamp-1" title={title}>{title}</span>
          </span>
          {detail && <span className="mt-0.5 line-clamp-2 break-words text-xs text-ink-3">{detail}</span>}
        </span>
        {meta && <span className="shrink-0 text-xs text-ink-3">{meta}</span>}
      </Link>
    </li>
  );
}
