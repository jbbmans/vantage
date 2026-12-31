import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BookOpenCheck, CheckCircle2, Trash2 } from 'lucide-react';
import { Badge, Button, Field, Input, Textarea, useRefusal } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { DateText } from '@/components/common';
import { LeaveDialog } from '@/components/FormDrafts';
import { invalidateDomains } from '@/lib/queries';
import { useKept } from '@/lib/useKept';
import * as api from '@/lib/api';
import type { RecordDraft } from '../../../shared/api/record';

/** What is worded here. The draft it started from is kept with the words, so both are compared when it is opened again. */
interface Held { title: string; wording: string; from: RecordDraft; unanswered: Array<Pick<RecordDraft, 'title' | 'wording'>> }
const held = (from: RecordDraft): Held => ({ title: from.title, wording: from.wording, from, unanswered: [] });
const worded = ({ title, wording, from }: Held) => !from.activity_id && (title.trim() !== from.title.trim() || wording !== from.wording);

/** An entry drawn from work, worded beside the list of drafts (ADR-0030): saved as a draft, or kept in the record. */
export function DraftEditor({ draft, onUnsaved, leaving, onStay, onLeave, onAway, onChanged, onDelete }: {
  draft: RecordDraft;
  /** Told whether what is typed here is saved, as that changes and when this closes. */
  onUnsaved: (unsaved: boolean) => void;
  /** Another draft was asked for while words here are not saved: this asks what becomes of them. */
  leaving: boolean; onStay: () => void; onLeave: () => void;
  /** A link here to another page was pressed: it is held back while words here are not saved. */
  onAway: (e: React.MouseEvent, href: string) => void;
  onChanged: () => void; onDelete: () => void;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLElement>(null);
  const refuse = useRefusal(form, toast.error);
  // The draft these words started from. It can change while it is open: more is recorded on the document, or it is worded in
  // another window. What changed replaces what it came after, never words being typed. Where another window worded by hand
  // what is being typed here, the start stays, so sending this is refused instead of taking those words' place. Right after
  // a save the list still holds the draft from before it, which is no start to go back to. A save can work and its answer
  // never arrive, so words sent without one are this window's own when they come back in the list. The server keeps a title
  // without the spaces at its ends, so those are never a difference, on either side. All of it is still here when the page is
  // left and come back to, as if this had stayed open.
  const [{ title, wording, from, unanswered }, set] = useKept('record-draft', draft.id, () => held(draft), worded);
  useEffect(() => {
    const was = from;
    if (draft === was || draft.version < was.version) return;
    const own = (field: 'title' | 'wording') => unanswered.some((words) => words[field] === draft[field]);
    const [titled, wasTitled, nowTitled] = [title, was.title, draft.title].map((t) => t.trim());
    const typedOver = (titled !== wasTitled && titled !== nowTitled && nowTitled !== wasTitled && !own('title'))
      || (wording !== was.wording && wording !== draft.wording && draft.wording !== was.wording && draft.wording_source === 'person' && !own('wording'));
    if (typedOver) return;
    // Where the title is as it was, a space being typed at its end stays.
    set({ from: draft, ...(titled === wasTitled && nowTitled !== wasTitled ? { title: draft.title } : {}), ...(wording === was.wording ? { wording: draft.wording } : {}) });
  }, [draft, title, wording, from, unanswered, set]);
  // Kept, it is an entry in the record and is changed there (ADR-0030): this is what was kept, to read,
  // and not words typed here that were never saved.
  const kept = Boolean(draft.activity_id);
  const stored = from.version > draft.version ? from : draft;
  const dirty = !kept && (title.trim() !== stored.title.trim() || wording !== stored.wording);
  useEffect(() => { onUnsaved(dirty); return () => onUnsaved(false); }, [dirty, onUnsaved]);

  // Refused because the draft changed, or not answered at all, the page reads what it is now, so the next press can go
  // through without a reload.
  const noAnswer = (e: unknown) => !(e instanceof api.ApiError) || e.status === 0 || e.status >= 500;
  const refused = (e: unknown) => {
    setErrors((e instanceof api.ApiError && e.fieldErrors) || {});
    refuse(api.errorText(e));
    if (noAnswer(e) || (e as api.ApiError).status === 409) onChanged();
  };
  // Wording nobody typed over is not sent: the server holds it, and a suggestion that went on following the document
  // since this page read it would otherwise come back as the person's own.
  const send = async () => {
    const was = from;
    const reworded = wording !== was.wording;
    try {
      const saved = await api.updateDraft(draft.id, { title, ...(reworded ? { wording } : {}), version: was.version });
      set((now) => ({ from: saved, unanswered: [], wording: !reworded && now.wording === was.wording ? saved.wording : now.wording }));
    } catch (e) {
      if (noAnswer(e)) set((now) => ({ unanswered: [...now.unanswered, { title: title.trim(), wording }] }));
      throw e;
    }
  };
  const save = async () => {
    setBusy(true); setErrors({});
    try { await send(); toast.success('Saved.'); onChanged(); return true; }
    catch (e) { refused(e); return false; }
    finally { setBusy(false); }
  };
  const keep = async () => {
    setBusy(true); setErrors({});
    try {
      // Saved before it is kept, so the list has these words even where keeping them is then refused.
      if (dirty) { await send(); onChanged(); }
      const kept = await api.saveDraftToRecord(draft.id);
      toast.success('Kept in your record as a private entry.', kept?.activity_id ? { label: 'Open it', onClick: () => navigate(`/records/${kept.activity_id}`) } : undefined);
      invalidateDomains(qc, 'draft', 'activity');
    } catch (e) { refused(e); }
    finally { setBusy(false); }
  };

  return (
    <section ref={form} className="card p-4 sm:p-5" aria-labelledby="entry-draft-heading">
      <h2 id="entry-draft-heading" data-editor-heading tabIndex={-1} className="mb-3 text-base font-semibold text-ink focus:outline-none">Entry from your work</h2>
      {kept && <p role="note" className="mb-3 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">This is in your record now. Change the entry there; this draft is what was kept.</p>}
      <Field label="Title" error={errors.title}><Input value={kept ? draft.title : title} readOnly={kept} onChange={(e) => set({ title: e.target.value })} /></Field>
      <div className="mt-4">
        <h3 className="text-sm font-semibold text-ink">Facts from your recorded work</h3>
        <p className="text-xs text-ink-3">Taken from your own entries. These are not edited here; each points to the entry it came from.</p>
        <ul className="mt-2 space-y-1.5">
          {draft.facts.map((f) => (
            <li key={f.source.event_id} className="flex items-start gap-2 text-sm text-ink-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden /><span><span className="mr-2 text-xs text-ink-3"><DateText value={f.date} /></span>{f.text}</span></li>
          ))}
        </ul>
        {draft.work_item_id && <Link to={`/work/items/${draft.work_item_id}`} onClick={(e) => onAway(e, `/work/items/${draft.work_item_id}`)} className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline">Open the work <ArrowRight className="h-3 w-3" /></Link>}
      </div>
      <div className="mt-4">
        <Field label="Wording" error={errors.wording} hint={stored.wording_source === 'template' && !dirty ? 'Suggested wording assembled from the facts above. Edit it before you use it.' : stored.wording_source === 'ai' ? 'An AI draft. Check every word against the facts.' : 'Your wording.'}>
          <Textarea rows={5} value={kept ? draft.wording : wording} readOnly={kept} onChange={(e) => set({ wording: e.target.value })} />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={onDelete}><Trash2 className="h-4 w-4" />Delete</Button>
        <span className="flex flex-wrap gap-2">
          {kept
            ? <><Badge tone="good">In your record</Badge><Button asChild><Link to={`/records/${draft.activity_id}`}>Open the entry<ArrowRight className="h-4 w-4" aria-hidden /></Link></Button></>
            : <><Button loading={busy} disabled={!dirty} onClick={save}>Save draft</Button><Button variant="primary" loading={busy} onClick={keep}><BookOpenCheck className="h-4 w-4" />Keep in my record</Button></>}
        </span>
      </div>
      {/* Refused, the words stay here with the reason, and nothing else opens. */}
      <LeaveDialog open={leaving} resumed noun="draft" saving={busy} onStay={onStay} onSave={async () => { if (await save()) onLeave(); else onStay(); }} onLeave={() => { set(held(stored)); onLeave(); }} />
      <p className="mt-3 text-xs text-ink-3">Nothing is sent to JEPES, a FITREP system or a supervisor. Keeping it adds a private entry to your own record.</p>
    </section>
  );
}
