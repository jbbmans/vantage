import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Panel } from '@/components/ui/primitives';
import type { Fact } from '../../../shared/writer/facts';
import type { Ledger, LedgerLine } from '../../../shared/writer/ledger';

const short = (text: string, max = 64) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Where a figure comes from, in words: the entry, the entries added up, or the case histories. */
function from(line: LedgerLine, entry: (id: string) => string | null): string {
  if (line.how === 'casework') return 'From the document histories you worked.';
  const named = line.sources.map(entry).filter((t): t is string => Boolean(t));
  // A total of entries left out says so, in the words the list of sources gives them.
  if (line.how === 'total') return `Adds up ${line.of ?? `${line.sources.length} entries`}${line.apart === 'excluded' ? ' left out by you' : ''}${named.length ? `: ${named.slice(0, 2).map((t) => short(t, 40)).join('; ')}${named.length > 2 ? `; and ${named.length - 2} more` : ''}` : ''}.`;
  // In the record, though not in the text: the words the list of sources gives such an entry.
  if (line.apart) return `From an entry ${line.apart === 'excluded' ? 'left out by you' : 'held by a rule'}${named.length ? `: ${short(named[0])}` : ''}.`;
  return named.length ? `From: ${short(named[0])}${named.length > 1 ? `, and ${named.length - 1} more that ${named.length === 2 ? 'gives' : 'give'} the same figure` : ''}.` : 'From your record.';
}

/**
 * The ledger of figures (docs/product/REDESIGN_PLAN.md, part 3): each figure the text states, in the order it states
 * them, with the entries it comes from. A figure nothing in the record gives is said first, with what happens to it.
 */
export function FiguresPanel({ ledger, facts, setAside, edited }: { ledger: Ledger; facts: readonly Fact[]; setAside: ReadonlyArray<{ fact: Fact }>; edited: boolean }) {
  if (!ledger.lines.length) return null;
  const labels = new Map<string, string>();
  for (const f of [...facts, ...setAside.map((x) => x.fact)]) for (const id of f.sources) if (!labels.has(id)) labels.set(id, `${f.opener} ${f.rest}`.trim());
  const entry = (id: string) => labels.get(id) ?? null;
  const missing = ledger.unsupported;
  return (
    <Panel title="Figures" subtitle={missing.length ? undefined : `${edited ? 'Every figure in your text is' : 'Every figure is'} in your record.`}>
      {missing.length > 0 && (
        <p role="status" className="mb-3 flex items-start gap-2 rounded-md bg-warn/10 px-3 py-2 text-sm text-ink">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
          <span>{missing.length === 1 ? 'One figure is' : `${missing.length} figures are`} not in your record: {missing.map((l) => l.text).join(', ')}. Correct {missing.length === 1 ? 'it' : 'them'}, or the PDF will ask whether {missing.length === 1 ? 'it is' : 'they are'} yours before it prints.</span>
        </p>
      )}
      <ul aria-label="Figures in the text" className="divide-y divide-line">
        {ledger.lines.map((l) => (
          <li key={`${l.at}:${l.text}`} className="flex items-start gap-3 py-2 text-sm">
            {l.how === 'none'
              ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
              : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" aria-hidden />}
            <span className="fig w-24 shrink-0 font-medium text-ink">{l.text}</span>
            <span className="min-w-0 flex-1 text-ink-2">{l.how === 'none' ? 'No entry gives this figure.' : from(l, entry)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
