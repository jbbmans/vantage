import { useCallback, useState } from 'react';
import { ArrowRight, FileSpreadsheet } from 'lucide-react';
import { Switch } from '@/components/ui/primitives';
import { personName } from '@/components/work';
import { NO_VALUE } from '../../../shared/metrics';
import type { WorkItemDetail } from '../../../shared/caseView';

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

export function ExtendedViewSwitch({ extended, setExtended }: { extended: boolean; setExtended: (on: boolean) => void }) {
  return (
    <div className="card mb-5 px-4 py-1">
      <Switch checked={extended} onChange={setExtended} label="Extended view" description="Adds the history, diagnosis, discussion and everything else on this case." />
    </div>
  );
}

/** What to do now, in one line: the procedure's next step, or the plain next move on a case without one. */
export function doThisNext(detail: WorkItemDetail, me: string | undefined): { title: string; detail?: string } {
  const { item, case: c } = detail;
  if (c.stage === 'resolved' || c.stage === 'not_applicable') return { title: 'Done. Nothing is left to do on this.' };
  const step = c.procedure && c.progress?.next ? c.procedure.steps.find((s) => s.key === c.progress?.next) : null;
  const holding = Boolean(me && item.claimed_by === me);
  if (!item.claimed_by) return { title: 'Press Working to take it', detail: step ? `Then start with: ${step.title}.` : 'Then work it, add a note of what you did, and press Done.' };
  if (!holding) return { title: `${personName(c.people[item.claimed_by] ?? null)} is working this`, detail: 'You can read everything here.' };
  if (step) return { title: step.title, detail: [step.help.what, step.help.system && `In ${step.help.system}.`].filter(Boolean).join(' ') };
  if (c.procedure) return { title: 'Every step is recorded', detail: 'Press Done to close it.' };
  return { title: 'Work it, then press Done', detail: 'Add a note of what you found or did, so the next person knows.' };
}

/** The case at a glance: what to do next, where it came from, and the whole row of the sheet it came from. */
export function CaseKeyFacts({ detail, me }: { detail: WorkItemDetail; me: string | undefined }) {
  const { item, case: c, source } = detail;
  const next = doThisNext(detail, me);
  const row = Object.entries(item.data || {}).filter(([k]) => k.trim() !== '');
  return (
    <section className="card mb-5 overflow-hidden" aria-label="Key facts">
      <div className="flex items-start gap-3 bg-accent-soft/50 px-5 py-4">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent"><ArrowRight className="h-4 w-4" aria-hidden /></span>
        <div className="min-w-0">
          <p className="eyebrow text-accent">Do this next</p>
          <p className="mt-0.5 font-semibold text-ink">{next.title}</p>
          {next.detail && <p className="mt-0.5 text-sm text-ink-2">{next.detail}</p>}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-2 border-t border-line px-5 py-3 text-sm sm:grid-cols-3">
        <div className="min-w-0"><dt className="text-2xs text-ink-3">Document</dt><dd className="fig truncate text-ink">{item.reference || item.natural_key || NO_VALUE}</dd></div>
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
