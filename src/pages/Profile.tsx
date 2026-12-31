import { Link } from 'react-router-dom';
import { ArrowRight, Pencil } from 'lucide-react';
import { PageHeader, Button, Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { useCareer, useIdentity, useRecordTimeline, useTrack } from '@/lib/queries';
import { useModulesOff } from '@/lib/useNav';
import { fullName, humanize } from '@/lib/utils';
import { readFailed } from '@/lib/loadState';
import { describeTimelineItem } from '@/lib/timelineText';
import { formatDate, formatNumber } from '../../shared/metrics';
import { RECORD_KINDS } from '../../shared/recordKindTable';
import type { CareerOverview } from '../../shared/api/record';

const PME: Record<string, string> = { none: 'Not complete', distance: 'Complete, by distance', resident: 'Complete, resident' };

/** Whole months from today to a day, and whether it is past. */
function monthsTo(iso: string): { months: number; past: boolean } {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const now = new Date();
  let months = (y - now.getFullYear()) * 12 + (m - 1 - now.getMonth());
  if (d < now.getDate()) months -= 1;
  return { months: Math.abs(months), past: months < 0 };
}

function Fact({ label, value, to }: { label: string; value: React.ReactNode; to?: string }) {
  const empty = value === null || value === undefined || value === '';
  return (
    <div className="min-w-0 px-4 py-3">
      <dt className="text-xs text-ink-3">{label}</dt>
      {/* Kept to one line, it cuts off what is drawn outside it: the room around it is for the link's ring. */}
      <dd className="-mx-1 -mb-1 -mt-0.5 truncate p-1 text-base font-medium text-ink">
        {empty ? (to ? <Link to={to} className="link text-sm font-normal">Add it</Link> : <span className="text-sm font-normal text-ink-3">Not recorded</span>) : value}
      </dd>
    </div>
  );
}

function Readiness({ career }: { career: CareerOverview }) {
  const r = career.readiness;
  const off = useModulesOff();
  // These are entered in Readiness. Where the Unit Instance does not offer it (ADR-0079), there is nowhere to add one.
  const entered = off.has('readiness') ? undefined : '/career/readiness';
  // Readiness takes a degree and credits among the JEPES figures alone.
  const education = useTrack() === 'fitrep' ? undefined : entered;
  return (
    <section aria-labelledby="profile-readiness" className="mb-8">
      <h2 id="profile-readiness" className="mb-2 px-1 text-md font-semibold text-ink">Readiness</h2>
      <dl className="card grid grid-cols-2 sm:grid-cols-4 [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-line sm:[&>*:nth-child(n+3)]:border-t-0 sm:[&>*:nth-child(n+5)]:border-t">
        <Fact label="PME for your rank" value={r?.pme_complete ? PME[r.pme_complete] ?? r.pme_complete : null} to={entered} />
        <Fact label="Rifle" value={r?.rifle_qual} to={entered} />
        <Fact label="MCMAP" value={r?.mcmap_belt} to={entered} />
        <Fact label="Education" value={r?.degree ? r.degree.charAt(0).toUpperCase() + r.degree.slice(1) : r?.college_credits ? `${formatNumber(r.college_credits)} credits` : null} to={education} />
        <Fact label="PFT" value={r?.pft_score ?? null} to={entered} />
        <Fact label="CFT" value={r?.cft_score ?? null} to={entered} />
        <Fact label="Training" value={career.training.n ? `${formatNumber(career.training.n)} · ${formatNumber(career.training.hours)} h` : null} to={off.has('training') ? undefined : '/career/training'} />
        <Fact label="CEUs" value={r?.ceus ?? null} />
      </dl>
    </section>
  );
}

function NextSteps({ career }: { career: CareerOverview }) {
  const planOn = !useModulesOff().has('careerPlan');
  const open = career.steps.filter((s) => !s.deleted_at && (s.status === 'planned' || s.status === 'in_progress'))
    .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999')).slice(0, 4);
  if (!open.length) return null;
  return (
    <section aria-labelledby="profile-steps" className="mb-8">
      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
        <h2 id="profile-steps" className="text-md font-semibold text-ink">Next steps</h2>
        {planOn && <Link to="/career" className="link text-sm">Career plan</Link>}
      </div>
      <ul className="card divide-y divide-line">
        {open.map((s) => (
          <li key={s.id} className="flex items-baseline justify-between gap-3 px-4 py-3">
            <span className="min-w-0 truncate text-sm text-ink">{s.title}</span>
            <span className="shrink-0 text-xs text-ink-3">{s.status === 'in_progress' ? 'Under way' : 'Planned'}{s.due_date ? ` · by ${formatDate(s.due_date)}` : ''}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Recent() {
  const timeline = useRecordTimeline({});
  const items = timeline.data?.items.slice(0, 6) ?? [];
  return (
    <section aria-labelledby="profile-recent" className="mb-8">
      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
        <h2 id="profile-recent" className="text-md font-semibold text-ink">Recent record</h2>
        <Link to="/record/timeline" className="link inline-flex items-center gap-1 text-sm">Timeline<ArrowRight className="h-3.5 w-3.5" aria-hidden /></Link>
      </div>
      {readFailed(timeline) ? <QueryFailure className="card" error={timeline.error} what="Your recent record" onRetry={() => timeline.refetch()} />
        : timeline.isPending ? <Skeleton className="h-40" />
        : !items.length ? <p className="card px-4 py-3 text-sm text-ink-3">Nothing recorded yet. Press N anywhere to log your first entry.</p>
        : (
          <ul className="card divide-y divide-line">
            {items.map((i) => {
              // Worded as the Timeline words it: a counseling by its kind, an award's type in words, never a stored code.
              const { title, detail } = describeTimelineItem(i);
              return (
                <li key={`${i.table}:${i.id}`}>
                  <Link to={i.href} className="flex items-baseline justify-between gap-3 px-4 py-3 hover:bg-surface-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-ink">{title}</span>
                      <span className="block text-xs text-ink-3">{RECORD_KINDS.find((k) => k.key === i.kind)?.label ?? humanize(i.kind)}{detail ? ` · ${detail}` : ''}</span>
                    </span>
                    <span className="shrink-0 text-xs text-ink-3">{formatDate(i.date)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
    </section>
  );
}

/**
 * Your profile (ADR-0067): who you are on your record, at a glance. Rank, billet and unit, your EAS, what your readiness
 * stands on and what you recorded last, each a step from the page that keeps it. A leader's view of a Marine is that
 * Marine's page under Personnel.
 */
export default function Profile() {
  const { data: identity } = useIdentity();
  const career = useCareer();
  const user = identity?.user;
  if (!identity || !user) return <div className="page"><Skeleton className="h-40" /></div>;
  const units = identity.memberships.slice().sort((a, b) => b.is_primary - a.is_primary);
  const primary = units[0];
  const eas = user.eas ? monthsTo(user.eas) : null;
  const facts = [
    user.rank?.name, primary ? `${primary.billet ? `${primary.billet}, ` : ''}${primary.unit_short || primary.unit_name}` : 'No unit yet', user.mos ? `MOS ${user.mos}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="page page-narrow">
      <PageHeader title={fullName(user)} lede={facts}>
        <Button asChild><Link to="/settings?tab=profile"><Pencil className="h-4 w-4" aria-hidden />Edit profile</Link></Button>
      </PageHeader>

      <dl className="card mb-8 grid grid-cols-1 divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Fact label="EAS" value={user.eas && eas ? <>{formatDate(user.eas, 'd MMM yyyy')} <span className="text-sm font-normal text-ink-3">{eas.past ? 'passed' : eas.months === 0 ? 'this month' : `in ${eas.months} ${eas.months === 1 ? 'month' : 'months'}`}</span></> : null} to="/settings?tab=profile" />
        <Fact label={units.length > 1 ? 'Units' : 'Unit'} value={units.length ? units.map((u) => u.unit_short || u.unit_name).join(', ') : null} />
        <Fact label="Billet" value={primary?.billet} />
      </dl>

      {readFailed(career) ? <QueryFailure className="card mb-8" error={career.error} what="Your readiness" onRetry={() => career.refetch()} />
        : career.isPending || !career.data ? <Skeleton className="mb-8 h-32" />
        : <><Readiness career={career.data} /><NextSteps career={career.data} /></>}
      <Recent />
    </div>
  );
}
