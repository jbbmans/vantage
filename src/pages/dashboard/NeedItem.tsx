import { Link } from 'react-router-dom';
import { Badge, type Tone } from '@/components/ui/primitives';
import { DueText } from '@/components/common';
import { WorkRow } from '@/components/work';
import { DRAFT_KIND_LABELS } from '../../../shared/draftKinds';
import { REQUEST_KIND_LABELS } from '../../../shared/requestKinds';
import { formatNumber } from '../../../shared/metrics';
import type { Need } from '../../../shared/today';
import { cn, timeAgo } from '@/lib/utils';

const REMINDER_BADGE: Record<string, string> = { 'goals-due': 'Goals', 'fitrep-period': 'FITREP', readiness: 'Readiness' };
const HIGH = new Set(['high', 'critical']);

export function NeedItem({ need }: { need: Need }) {
  const overdue = need.tier === 'overdue';
  switch (need.kind) {
    case 'work':
      return <WorkRow item={need.item} />;
    case 'task': {
      const t = need.task;
      return (
        <NeedRow to={`/records/tasks/${t.id}`} badge="Task" tone={HIGH.has(String(t.priority)) ? 'warn' : 'neutral'} overdue={overdue} title={t.title} detail={t.notes}
          meta={t.due_date && <span className={cn(overdue && 'text-bad')}><DueText value={t.due_date} /></span>} />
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

function NeedRow({ to, badge, tone = 'neutral', overdue = false, title, detail, meta }: {
  to: string; badge: string; tone?: Tone; overdue?: boolean; title: string; detail?: string | null; meta?: React.ReactNode;
}) {
  return (
    <li>
      <Link to={to} className="flex flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-surface-2 sm:flex-row sm:items-start sm:gap-3">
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
