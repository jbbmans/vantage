import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FilePenLine } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { describeValue, useHistoryRefresh } from '@/components/SettingHistory';
import * as api from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { useDrafts, useDraftsRefresh, type DraftSource } from './SettingDraftBanner';
import type { SettingDraft } from '../../shared/settings';

/**
 * The changes a console holds unpublished (ADR-0075): a bar under the header that says how many, a preview of each beside
 * what its setting holds now, and Publish and Discard. Publishing puts every draft in force at once; a draft its setting
 * moved past since it was made is shown as such, and publishing waits until it is drafted again or discarded. What is
 * published or discarded is what was on screen when it was asked for: if someone drafted, changed or discarded one since,
 * the server refuses and the drafts are shown again as they are.
 */

const changes = (n: number) => (n === 1 ? 'one change' : `${n} changes`);

export function DraftBar({ source, drafts, seen }: { source: DraftSource; drafts: SettingDraft[]; seen: string }) {
  const [previewing, setPreviewing] = useState(false);
  // What is asked, with the mark of the list as it was read then: the list can be read again while the question stands.
  const [asking, setAsking] = useState<{ what: 'publish' | 'discard'; seen: string } | null>(null);
  const ask = (what: 'publish' | 'discard') => setAsking({ what, seen });
  const toast = useToast();
  const qc = useQueryClient();
  const refreshDrafts = useDraftsRefresh();
  const refreshHistory = useHistoryRefresh();
  const mine = drafts.filter((d) => d.mayChange);
  const stale = drafts.filter((d) => d.stale);
  // Publishing takes every draft: someone whose role covers them all, and none stale.
  const mayPublish = mine.length === drafts.length && !stale.length;
  const count = changes(drafts.length);
  const done = () => { refreshDrafts(); refreshHistory(); };
  const publish = async () => {
    try {
      const { published } = await withSudo(() => source.publish(asking?.seen ?? seen));
      toast.success(`Published ${changes(published.length)}.`);
      setPreviewing(false);
      // Each published setting shows its new value wherever it is read: the pages, the header, the side bar.
      void qc.invalidateQueries();
    } catch (e) { toast.error(api.errorText(e)); done(); }
  };
  const discard = async (draft?: SettingDraft) => {
    try {
      const { discarded } = await withSudo(() => source.discard(draft ? draft.version : asking?.seen ?? seen, draft?.setting));
      toast.success(draft ? `The draft of ${draft.label.toLowerCase()} is discarded.` : `${discarded === 1 ? 'One draft' : `${discarded} drafts`} discarded.`);
      done();
    } catch (e) { toast.error(api.errorText(e)); done(); }
  };
  const said = stale.length
    ? `${stale.length === 1 ? `${stale[0].label} changed` : `${stale.length} settings changed`} since drafted: draft again or discard before publishing.`
    : mine.length < drafts.length ? 'Some are for a role you do not hold.' : 'Nothing changes until they are published.';
  return (
    <section aria-label="Unpublished changes" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-accent/30 bg-accent/10 px-4 py-2 lg:px-8">
      <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-ink">
        <FilePenLine className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
        <span><strong className="font-semibold">{count.charAt(0).toUpperCase() + count.slice(1)} not yet published.</strong> {said}</span>
      </p>
      <span className="flex shrink-0 gap-2">
        <Button size="sm" variant="ghost" onClick={() => setPreviewing(true)}>Preview</Button>
        {mine.length > 0 && <Button size="sm" variant="ghost" onClick={() => ask('discard')}>Discard</Button>}
        {mayPublish && <Button size="sm" variant="primary" onClick={() => ask('publish')}>Publish</Button>}
      </span>
      <Dialog open={previewing} onOpenChange={setPreviewing} title="Unpublished changes" description="What each setting holds now, and what it will hold once the drafts are published."
        footer={<><Button variant="ghost" onClick={() => setPreviewing(false)}>Close</Button>{mayPublish && <Button variant="primary" onClick={() => ask('publish')}>Publish {count}</Button>}</>}>
        <ul className="divide-y divide-line" aria-label="Drafts">
          {drafts.map((d) => (
            <li key={d.setting} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-sm font-medium text-ink">{d.label}</p>
                {d.mayChange && <Button size="xs" variant="ghost" onClick={() => void discard(d)} aria-label={`Discard the draft of ${d.label.toLowerCase()}`}>Discard</Button>}
              </div>
              <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
                <dt className="text-ink-3">Now</dt><dd className="break-words text-ink-2">{describeValue(d.setting, d.current)}</dd>
                <dt className="text-ink-3">Drafted</dt><dd className="break-words font-medium text-ink">{describeValue(d.setting, d.value)}</dd>
              </dl>
              <p className="mt-1 text-xs text-ink-3">{d.draftedBy ?? 'Someone'} drafted it {timeAgo(d.draftedAt)}.{d.mayChange ? '' : ' Your role does not cover changing it.'}</p>
              {d.stale && <p className="mt-1 text-xs text-warn">It changed since it was drafted, from {describeValue(d.setting, d.base)}. Draft it again or discard it, then publish.</p>}
            </li>
          ))}
        </ul>
      </Dialog>
      <ConfirmDialog open={asking?.what === 'publish'} onOpenChange={(o) => { if (!o) setAsking(null); }} title={`Publish ${count}?`} confirmLabel="Publish" danger={false}
        body="Each takes effect at once, as if typed now: checked again, kept in its setting’s history and in the audit trail." onConfirm={publish} />
      <ConfirmDialog open={asking?.what === 'discard'} onOpenChange={(o) => { if (!o) setAsking(null); }} title={mine.length === drafts.length ? `Discard ${count}?` : 'Discard the drafts your role covers?'} confirmLabel="Discard"
        body="Nothing changes, and the drafts are gone." onConfirm={() => discard()} />
    </section>
  );
}

/** Under a setting on its page: the value drafted for it, not yet in force. */
export function DraftNote({ source, setting, className = 'mt-2 text-xs text-ink-2' }: { source: DraftSource; setting: string; className?: string }) {
  const draft = useDrafts(source).data?.drafts.find((d) => d.setting === setting);
  if (!draft) return null;
  return (
    <p className={className}>
      <FilePenLine className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-accent" aria-hidden />
      Drafted: <span className="font-medium text-ink">{describeValue(setting, draft.value)}</span>, not yet published{draft.stale ? '; the setting changed since' : ''}.
    </p>
  );
}

/** Drafts a value for a setting and says where it waits. Throws a refusal, so a field can keep it beside itself. */
export function useDraftSetting(source: DraftSource) {
  const toast = useToast();
  const refresh = useDraftsRefresh();
  return async (setting: string, value: unknown, label: string) => {
    await withSudo(() => source.put(setting, value));
    refresh();
    toast.success(`${label}: drafted. Publish it from the bar at the top.`);
  };
}
