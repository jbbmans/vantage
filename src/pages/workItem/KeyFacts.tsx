import { useCallback, useState } from 'react';
import { ArrowRight, FileSpreadsheet } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { Button, Switch } from '@/components/ui/primitives';
import { personName } from '@/components/work';
import { cn } from '@/lib/utils';
import { documentNumber } from '../../../shared/documentName';
import { NO_VALUE } from '../../../shared/metrics';
import type { CaseView, WorkItemDetail } from '../../../shared/caseView';

const VIEW_KEY = 'vantage.caseView';

/**
 * The case page's view: short by default, the whole case with "Extended view". The choice is this browser's alone and
 * kept between cases; a browser that keeps nothing (private mode, say) starts short each time.
 */
export function useCaseView(): [boolean, (on: boolean) => void] {
  const [extended, setState] = useState(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'extended'; } catch { return false; }
  });
  const setExtended = useCallback((on: boolean) => {
    setState(on);
    try { if (on) localStorage.setItem(VIEW_KEY, 'extended'); else localStorage.removeItem(VIEW_KEY); } catch { /* kept for this visit only */ }
  }, []);
  return [extended, setExtended];
}

const EXTENDED_ADDS = 'Shows the history, diagnosis, discussion and everything else on this document.';

/** The switch for the whole case, small enough to sit in the case's heading, where it is always in reach and takes no room from the work. */
export function ExtendedViewSwitch({ extended, setExtended }: { extended: boolean; setExtended: (on: boolean) => void }) {
  return (
    <div title={EXTENDED_ADDS} className="-my-2 shrink-0">
      <Switch checked={extended} onChange={setExtended} label={<span className="text-sm font-normal text-ink-2">Extended view</span>} />
    </div>
  );
}

/**
 * Where the history would be on the short view: one line saying it is one click away, for whoever scrolled down looking for it.
 * With `told` the history and the discussion are on the page already, with `asked` the discussion is, so it offers only
 * what is left.
 */
export function ShortViewNote({ told, asked, setExtended }: { told: boolean; asked: boolean; setExtended: (on: boolean) => void }) {
  const left = told ? 'Show the diagnosis and everything else' : asked ? 'Show the history, diagnosis and everything else' : 'Show the history, diagnosis and discussion';
  return (
    <p className="text-sm text-ink-3">
      This is the short view. <button type="button" className="link" onClick={() => setExtended(true)}>{left}</button>
    </p>
  );
}

/** What changes who holds a case. The last of these says how its holder came to hold it. */
const HOLDER_MOVES = new Set(['claimed', 'released', 'handed_off', 'assigned', 'claim_expired']);

/** The note the case was handed to its holder with, and who wrote it: one line, for a view without the history that keeps it. */
export function HandoffNote({ c, me }: { c: CaseView; me: string | undefined }) {
  const last = c.events.filter((e) => HOLDER_MOVES.has(e.kind)).at(-1);
  const note = last?.kind === 'handed_off' && last.subject_id === me ? String(last.body.note ?? '').trim() : '';
  if (!last || !note) return null;
  return (
    <p className="mb-4 break-words text-sm text-ink-2">
      <span className="font-medium text-ink">{last.actor_id ? personName(c.people[last.actor_id]) : 'Vantage'}</span> handed this to you: “{note}”
    </p>
  );
}

/** Copies the case's document number, for pasting into the system it is looked up in. */
export function CopyReference({ reference }: { reference: string }) {
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(reference); toast.success('Document number copied.'); }
    catch { toast.error('Copy the document number by selecting it. Clipboard access is unavailable.'); }
  };
  return <Button size="xs" variant="ghost" aria-label="Copy document number" onClick={copy}>Copy</Button>;
}

/** What to do now, in one line: the procedure's next step, or the plain next move on a case without one. */
export function doThisNext(detail: WorkItemDetail, me: string | undefined): { title: string; detail?: string } {
  const { item, case: c } = detail;
  if (c.stage === 'resolved' || c.stage === 'not_applicable') return { title: 'Done. Nothing is left to do on this.' };
  const step = c.procedure && c.progress?.next ? c.procedure.steps.find((s) => s.key === c.progress?.next) : null;
  const holding = Boolean(me && item.claimed_by === me);
  if (!item.claimed_by && !c.permissions.claim) return { title: 'Unassigned', detail: 'Someone with claim access can pick up this document.' };
  if (!item.claimed_by) return { title: 'Press Working to take it', detail: step ? `Then start with: ${step.title}.` : c.permissions.resolve ? 'Then work it, add a note of what you did, and press Done.' : 'Record what you did, then ask someone with close access to mark it Done.' };
  if (!holding) return { title: `${personName(c.people[item.claimed_by] ?? null)} is working this`, detail: 'You can read everything here.' };
  if (step) return { title: step.title, detail: [step.help.what, step.help.system && `In ${step.help.system}.`].filter(Boolean).join(' ') };
  if (c.resolution?.proof_required && !c.resolution.met.ok) {
    return { title: 'Verify the outcome before closing', detail: c.resolution.met.missing.map((m) => m.label).join(', ') || 'Check the required evidence on this document.' };
  }
  if (c.resolution?.second_person.required && c.resolution.second_person.you_verified) {
    return { title: 'Ask a second person to close this document', detail: 'You verified the outcome.' };
  }
  if (!c.permissions.resolve) return { title: 'Record your work', detail: 'Someone with close access can mark it Done.' };
  if (c.procedure) return { title: 'Every step is recorded', detail: 'Press Done to close it.' };
  return { title: 'Work it, then press Done', detail: 'Add a note of what you found or did, so the next person knows.' };
}

/**
 * The case at a glance: what to do next, where it came from, and the whole row of the sheet it came from. The case page
 * leaves out `next` while a step's own form is on screen saying the same, and `copy` because its heading has the button.
 */
export function CaseKeyFacts({ detail, me, next: showNext = true, copy = true, className = 'mb-5' }: { detail: WorkItemDetail; me: string | undefined; next?: boolean; copy?: boolean; className?: string }) {
  const { item, case: c, source } = detail;
  const next = doThisNext(detail, me);
  const reference = documentNumber(item);
  const row = Object.entries(item.data || {}).filter(([k]) => k.trim() !== '');
  return (
    <section className={cn('card overflow-hidden', className)} aria-label="Key facts">
      {showNext && (
        <div className="flex items-start gap-3 border-b border-line bg-accent-soft/50 px-5 py-4">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent"><ArrowRight className="h-4 w-4" aria-hidden /></span>
          <div className="min-w-0">
            <p className="eyebrow text-accent">Do this next</p>
            <p className="mt-0.5 font-semibold text-ink">{next.title}</p>
            {next.detail && <p className="mt-0.5 text-sm text-ink-2">{next.detail}</p>}
          </div>
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-5 gap-y-2 px-5 py-3 text-sm sm:grid-cols-3">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <dt className="text-2xs text-ink-3">Document</dt>
          <dd className="fig flex flex-wrap items-center gap-1 text-ink">
            <span className="break-all">{reference || NO_VALUE}</span>
            {reference && copy && <CopyReference reference={reference} />}
          </dd>
        </div>
        <div className="min-w-0"><dt className="text-2xs text-ink-3">Procedure</dt><dd className="truncate text-ink">{c.procedure ? c.procedure.short : 'None'}</dd></div>
        <div className="min-w-0"><dt className="text-2xs text-ink-3">From</dt><dd className="truncate text-ink">{source ? `${source.filename}, row ${item.source_row ?? NO_VALUE}` : 'Entered by hand'}</dd></div>
      </dl>
      {row.length > 0 && (
        <div className="border-t border-line px-5 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><FileSpreadsheet className="h-4 w-4 text-ink-3" aria-hidden />The sheet row</h2>
          <dl className="mt-1.5 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
            {row.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-line py-1.5 text-xs last:border-0">
                <dt className="text-ink-3">{k}</dt><dd className="min-w-0 break-words text-right text-ink">{v || NO_VALUE}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
