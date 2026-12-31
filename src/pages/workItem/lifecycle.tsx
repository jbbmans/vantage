import { Link } from 'react-router-dom';
import { BookOpen, CheckCircle2, CircleDashed } from 'lucide-react';
import { Badge, Panel } from '@/components/ui/primitives';
import LifecycleBars from '@/components/fmra/LifecycleBars';
import { useModulesOff } from '@/lib/useNav';
import type { CaseEvent } from '../../../shared/procedures';
import { creditsSay, diagnose, METHODS, type MethodKey } from '../../../shared/fmra';

const LIFECYCLE_FIELDS = ['commitment_amount', 'obligation_amount', 'delivered_amount', 'paid_amount'] as const;
const LIFECYCLE_LABELS = ['Commitment', 'Obligation', 'Delivered', 'Paid'] as const;

/** What stands recorded for a field, oldest first: a value corrected since is left out, and the history keeps it. */
function standingOf(events: CaseEvent[]) {
  const superseded = new Set(events.map((e) => e.supersedes_id).filter(Boolean));
  const standing = events.filter((e) => e.kind === 'observation' && !superseded.has(e.id));
  return (field: string) => standing.filter((e) => e.body.field === field);
}

function lifecycleFigures(events: CaseEvent[]) {
  const recordedFor = standingOf(events);
  const latest = (field: string) => recordedFor(field).at(-1);
  const recorded = LIFECYCLE_FIELDS.map((f) => latest(f));
  const cents = recorded.map((e) => (e && !e.body.not_shown && Number.isSafeInteger(e.body.amount_cents) ? (e.body.amount_cents as number) : null));
  const method = (latest('purchase_method')?.body.value_text || null) as MethodKey | null;
  return { recorded, cents, method, complete: recorded.every(Boolean) };
}

export function BalanceReading({ events }: { events: CaseEvent[] }) {
  const { recorded, cents, method, complete } = lifecycleFigures(events);
  if (!recorded.some(Boolean)) return null;
  const d = diagnose({ method, commitment: cents[0], obligation: cents[1], delivered: cents[2], paid: cents[3] });
  // The reference reads no figures that hold a credit, and none where no amount is shown: the panel says which, the
  // credits in the words the diagnosis uses.
  const credits = cents.flatMap((c, i) => (c !== null && c < 0 ? [{ label: LIFECYCLE_LABELS[i], cents: c }] : []));
  const unread = d.ok ? null : credits.length ? creditsSay(credits).why : 'None of the figures recorded shows an amount, so nothing is compared.';
  return (
    <section className="card p-5" aria-label="What the figures show">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-md font-semibold text-ink"><BookOpen className="h-4 w-4 text-accent" aria-hidden />What the figures show</h2>
        <span className="flex items-center gap-1.5">
          {method && <Badge>{METHODS[method]?.short}</Badge>}
          {!complete && <Badge tone="warn">Figures incomplete</Badge>}
        </span>
      </div>
      <LifecycleBars figures={{ commitment: cents[0], obligation: cents[1], delivered: cents[2], paid: cents[3] }} travel={method === 'tdy'} />
      {unread && <p className="mt-4 text-sm leading-relaxed text-ink-2">{unread}</p>}
      {d.ok && (
        <>
          <p className="mt-4 text-sm leading-relaxed text-ink-2">{d.meaning}</p>
          <a href="#diagnosis" className="mt-3 inline-block text-xs font-medium text-accent hover:underline">The possible causes, how to tell them apart and what each would need are in the diagnosis</a>
        </>
      )}
    </section>
  );
}

export function EvidencePanel({ events }: { events: CaseEvent[] }) {
  const { method } = lifecycleFigures(events);
  const m = method ? METHODS[method] : null;
  const examined = standingOf(events);
  const referenceOn = !useModulesOff().has('reference');
  if (!m) return null;
  const groups: Array<{ key: 'request' | 'receipt' | 'payment'; label: string; field: string }> = [
    { key: 'request', label: 'Request and order', field: 'ksd_request' },
    { key: 'receipt', label: 'Receipt and acceptance', field: 'ksd_receipt' },
    { key: 'payment', label: 'Payment', field: 'ksd_payment' },
  ];
  return (
    <Panel title={`Evidence for a ${m.short} purchase`} subtitle="Key supporting documentation, by the event it proves" action={referenceOn && <Link to={`/reference?tab=methods&method=${m.key}`} className="text-xs font-medium text-accent hover:underline">Method</Link>}>
      <ul className="space-y-3.5">
        {groups.map((g) => {
          const seen = examined(g.field);
          return (
            <li key={g.key}>
              <p className="flex items-center gap-2 text-xs font-semibold text-ink-3">
                {seen.length ? <CheckCircle2 className="h-3.5 w-3.5 text-good" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5" aria-hidden />}{g.label}
              </p>
              <ul className="mt-1.5 space-y-1 pl-5">{m.ksd[g.key].map((doc) => <li key={doc} className="text-sm text-ink-2">{doc}</li>)}</ul>
              {seen.map((e) => <p key={e.id} className="mt-1 pl-5 text-xs text-good">Examined: {String(e.body.display || e.body.value_text)}</p>)}
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-2xs text-ink-3">Evidence belongs to its event: an approved request proves authorization, not delivery or payment.</p>
    </Panel>
  );
}
