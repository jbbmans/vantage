import { useQuery } from '@tanstack/react-query';
import { Ban, CalendarClock, UserCheck } from 'lucide-react';
import { Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatDate } from '../../../shared/metrics';
import type { Maradmin, MaradminDetail } from '../../../shared/api/misc';
import type { MaradminDateKind } from '../../../shared/maradminText';

const DATE_KIND: Record<MaradminDateKind, string> = { deadline: 'Deadline', effective: 'Effective', ends: 'Ends' };
/** A pay grade as it is written: E-4, not the E4 the reading keeps. */
export const gradeText = (g: string) => `${g[0]}-${g.slice(1)}`;

/** Why a message is marked for the reader, in a sentence. */
export function forYouText(m: Pick<Maradmin, 'for_you'>, reader: { grade: string | null; mos: string | null }): string {
  const parts = [m.for_you.includes('grade') && reader.grade ? `your pay grade (${reader.grade})` : '', m.for_you.includes('mos') && reader.mos ? `your MOS (${reader.mos})` : ''].filter(Boolean);
  return `Names ${parts.join(' and ')}.`;
}

function Others({ label, numbers, onOpen, known }: { label: string; numbers: string[]; onOpen: (number: string) => void; known: Set<string> }) {
  if (!numbers.length) return null;
  return (
    <p className="text-sm text-ink-2">
      {label}{' '}
      {numbers.map((n, i) => (
        <span key={n}>{i > 0 && ', '}{known.has(n) ? <button type="button" className="link" onClick={() => onOpen(n)}>MARADMIN {n}</button> : `MARADMIN ${n}`}</span>
      ))}.
    </p>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section><h3 className="mb-1.5 text-xs font-semibold text-ink-3">{title}</h3>{children}</section>;
}

function Read({ detail, reader, known, onOpen }: { detail: MaradminDetail; reader: { grade: string | null; mos: string | null }; known: Set<string>; onOpen: (number: string) => void }) {
  const { reading } = detail;
  const names = [reading.allMarines ? 'All Marines' : '', ...reading.grades.map(gradeText), ...reading.mos.map((m) => `MOS ${m}`), ...reading.components].filter(Boolean);
  return (
    <div className="space-y-4">
      {detail.cancelled_by && (
        <p role="status" className="flex items-start gap-2 rounded-md border border-bad/30 bg-bad/5 px-3 py-2 text-sm text-ink">
          <Ban className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-hidden />
          <span>Cancelled by {detail.cancelled_by}{detail.cancelled_at ? `, ${formatDate(detail.cancelled_at.slice(0, 10))}` : ''}. It is kept here for reference.</span>
        </p>
      )}
      {detail.for_you.length > 0 && (
        <p className="flex items-start gap-2 rounded-md bg-accent-soft px-3 py-2 text-sm text-ink"><UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />{forYouText(detail, reader)}</p>
      )}
      <p className="text-md leading-relaxed text-ink">{reading.purpose || detail.summary}</p>
      <Others label="Cancels" numbers={reading.cancels} known={known} onOpen={onOpen} />
      <Others label="Changes" numbers={reading.changes} known={known} onOpen={onOpen} />

      {reading.dates.length > 0 && (
        <Section title="Dates it sets">
          <ul className="space-y-2">
            {reading.dates.map((d) => (
              <li key={`${d.kind}:${d.date}`} className="flex items-start gap-2 text-sm">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                <span><span className="font-medium text-ink">{DATE_KIND[d.kind]}, {formatDate(d.date, 'd MMM yyyy')}.</span> <span className="text-ink-2">{d.text}</span></span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {names.length > 0 && <Section title="Whom it names"><p className="text-sm text-ink-2">{names.join(' · ')}</p></Section>}
      {reading.refs.length > 0 && (
        <Section title="References">
          <ul className="space-y-1 text-sm text-ink-2">
            {reading.refs.map((r) => {
              const cached = r.maradmins.find((n) => known.has(n));
              return <li key={r.id}><span className="font-medium text-ink">{r.id}.</span> {cached ? <button type="button" className="link text-left" onClick={() => onOpen(cached)}>{r.text}</button> : r.text}</li>;
            })}
          </ul>
        </Section>
      )}
      {reading.poc.length > 0 && <Section title="Point of contact"><ul className="space-y-0.5 text-sm text-ink-2">{reading.poc.map((p) => <li key={p} className="break-words">{p}</li>)}</ul></Section>}

      {reading.paragraphs.length > 0 ? (
        <Section title="The message">
          <ol className="space-y-2.5 rounded-md border border-line bg-surface-2 px-3 py-3 text-sm leading-relaxed text-ink">
            {reading.paragraphs.map((p) => <li key={p.n} className="flex gap-2"><span className="fig shrink-0 text-ink-3">{p.n}.</span><span className="min-w-0 break-words">{p.text}</span></li>)}
          </ol>
          {detail.text_cut && <p role="note" className="mt-2 text-sm text-ink">This message is longer than Vantage keeps. The text above stops before its end, and nothing after that point was read: a name or a date further on is not shown here. Read the whole message on marines.mil.</p>}
          <p className="mt-2 text-xs text-ink-3">Read from {detail.body_source === 'page' ? 'the message’s page' : 'the feed'} on marines.mil, {formatDate(detail.fetched_at)}. The message on marines.mil is the one that counts.</p>
        </Section>
      ) : (
        <p className="text-xs text-ink-3">Vantage holds this message’s title, not its text. Read it on marines.mil.</p>
      )}
    </div>
  );
}

/** One message as Vantage read it: what it is for, the days it sets, whom it names, its references and its text (ADR-0068). */
export default function MessageView({ message, reader, known, onOpen }: { message: Maradmin; reader: { grade: string | null; mos: string | null }; known: Set<string>; onOpen: (number: string) => void }) {
  const detail = useQuery({ queryKey: ['maradmin', message.id], queryFn: () => api.maradmin(message.id), staleTime: 10 * 60_000 });
  if (readFailed(detail)) return <QueryFailure className="" error={detail.error} what="This message" onRetry={() => detail.refetch()} />;
  if (!detail.data) return <div className="space-y-2" aria-hidden><Skeleton className="h-6" /><Skeleton className="h-24" /></div>;
  return <Read detail={detail.data} reader={reader} known={known} onOpen={onOpen} />;
}
