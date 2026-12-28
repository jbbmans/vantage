import { AlertTriangle, ArrowLeft, Check, Download, History, ShieldCheck } from 'lucide-react';
import { PageHeader, Button, Skeleton } from '@/components/ui/primitives';
import { PageFailure } from '@/components/QueryFailure';
import { useParam } from '@/components/common';
import { formatRange } from '@/lib/utils';
import { REPORT_LIMITS } from '../../shared/api/misc';
import { DraftList } from './reportStudio/DraftList';
import { CitedEntry } from './reportStudio/CitedEntry';
import { useEditor } from './reportStudio/useEditor';
import { SectionList } from './reportStudio/SectionList';
import { CitedRecords } from './reportStudio/CitedRecords';
import { SourcePicker } from './reportStudio/SourcePicker';
import { RevisionHistory } from './reportStudio/RevisionHistory';

export default function ReportStudio({ embedded }: { embedded?: boolean } = {}) {
  // The open report is in the address (?open=), so Drafts, a reload or a shared link reaches it (ADR-0030).
  const [openId, setOpenId] = useParam('open');
  return openId ? <Editor key={openId} id={openId} onBack={() => setOpenId('')} /> : <DraftList embedded={embedded} onOpen={setOpenId} />;
}

function Editor({ id, onBack }: { id: string; onBack: () => void }) {
  const {
    identity, clock, query, sections, setSections, selected, title, setTitle, note, setNote, picker, setPicker, history, setHistory, stale, peek, setPeek, busy,
    draft, sources, drift, revisions, versions, chosen, sectionAi, setSectionAi, citedFacts, toggle, acceptNewFacts, save, exportRevision,
  } = useEditor(id);

  if (query.isPending) return <div className="page space-y-3"><Skeleton className="h-10 w-64" /><Skeleton className="h-64" /></div>;
  if (!draft) return <PageFailure error={query.error} onRetry={() => query.refetch()} what="This report" missing="Cannot open this report" back={<Button onClick={onBack}>Back</Button>} />;

  const mine = draft.user_id === identity?.user.id;

  return (
    <div className="page">
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />All reports</button>
      <PageHeader
        eyebrow={formatRange(draft.period_start, draft.period_end)}
        title={<input aria-label="Report title" value={title} maxLength={REPORT_LIMITS.title} onChange={(e) => setTitle(e.target.value)} className="doc-title w-full bg-transparent" />}
        lede={draft.latest_revision ? `Saved through revision ${draft.latest_revision}.` : 'Not saved yet. Pick the records this report is built from, then save a revision.'}
      >
        <Button onClick={() => setHistory(true)}><History className="h-4 w-4" />History</Button>
        {draft.latest_revision > 0 && <Button onClick={() => exportRevision(draft.latest_revision)}><Download className="h-4 w-4" />Export revision {draft.latest_revision}</Button>}
        <Button variant="primary" loading={busy} disabled={!mine || selected.size === 0} onClick={save} data-tutorial="package-save"><Check className="h-4 w-4" />Save revision</Button>
      </PageHeader>

      {stale && stale.length > 0 && (
        <div className="card mb-4 border-warn/50 bg-warn/5 p-4" role="alert">
          <h2 className="flex items-center gap-2 text-md font-semibold text-ink"><AlertTriangle className="h-4 w-4 text-warn" />This was not saved</h2>
          <p className="mt-1 text-sm text-ink-2">The wording was written against facts that have since changed. Read the new facts, then save again.</p>
          <ul className="mt-2 space-y-1 text-xs">
            {stale.map((s) => (
              <li key={`${s.table}-${s.id}`} className="text-ink-2">
                <span className="font-medium text-ink">{s.title || s.id}</span>: {s.reason}
              </li>
            ))}
          </ul>
          <Button className="mt-3" onClick={acceptNewFacts}>I have read the updated facts</Button>
        </div>
      )}

      {drift.length > 0 && !stale && (
        <p className="mb-4 flex items-start gap-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
          {drift.length} {drift.length === 1 ? 'record has' : 'records have'} changed since revision {draft.latest_revision} was saved. That revision still reads as it did; a new one would pick up the new facts.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionList identity={identity} clock={clock} sections={sections} setSections={setSections} chosen={chosen} citedFacts={citedFacts} sectionAi={sectionAi} setSectionAi={setSectionAi} />

        <CitedRecords chosen={chosen} versions={versions} setPeek={setPeek} toggle={toggle} setPicker={setPicker} note={note} setNote={setNote} />
      </div>

      <SourcePicker picker={picker} setPicker={setPicker} selected={selected} sources={sources} toggle={toggle} />

      <CitedEntry source={peek} citedVersion={peek ? versions[peek.id] : undefined} onClose={() => setPeek(null)} />

      <RevisionHistory history={history} setHistory={setHistory} revisions={revisions} exportRevision={exportRevision} />
    </div>
  );
}
