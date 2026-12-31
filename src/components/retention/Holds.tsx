import { useMemo, useState } from 'react';
import { Button, Field, Panel, Select, Textarea } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { PersonPicker, type PersonSearch } from '@/components/PersonPicker';
import { usePending } from '@/lib/useAct';
import * as api from '@/lib/api';
import { humanize, timeAgo } from '@/lib/utils';
import type { LegalHold, OrgHold, OrgRetention } from '../../../shared/api/orgs';

/** A hold as it is placed: no person, or an empty record type, is none. */
type HoldDraft = Pick<LegalHold, 'scope' | 'reason'> & { who: { id: string; name: string } | null; record_type: string };

const EVERYTHING = 'Everything the Unit Instance holds';
/** What an open hold covers. A platform-wide hold over somebody who is not a member here comes without a name. */
const covered = (h: OrgHold) => (h.scope === 'instance' ? EVERYTHING : h.scope === 'user' ? `One person${h.subject_name ? `: ${h.subject_name}` : ''}` : `${humanize(h.scope)}${h.record_type ? `: ${humanize(h.record_type)}` : ''}`);

/** The Unit Instance's open legal holds, placing one and releasing one. */
export function LegalHolds({ orgId, holds, holdableTypes, refresh }: { orgId: string; holds: OrgHold[]; holdableTypes: OrgRetention['holdableTypes']; refresh: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<HoldDraft | null>(null);
  const [releasing, setReleasing] = useState<OrgHold | null>(null);
  const [during, saving] = usePending(Boolean(draft));
  const [refused, setRefused] = useState('');
  // Whom a hold may name. Its own search: whoever places holds need not hold the member list.
  const search = useMemo<PersonSearch>(() => ({
    key: ['org', orgId, 'hold-people'],
    load: async (q) => {
      const found = await withSudo(() => api.orgHoldPeople(orgId, q));
      return { people: found.people.map((p) => ({ id: p.id, username: '', name: `${p.rank ? `${p.rank} ` : ''}${p.name}${p.unit ? `, ${p.unit}` : ''}${p.left ? ' (has left)' : ''}`, rank: p.rank })), more: found.more };
    },
    none: 'Nobody by that name has served in this Unit Instance.',
  }), [orgId]);
  const release = async () => {
    if (!releasing) return;
    try { await withSudo(() => api.orgReleaseHold(orgId, releasing.id)); toast.success('Hold released.'); refresh(); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const complete = Boolean(draft?.reason.trim()) && (draft?.scope !== 'user' || Boolean(draft.who)) && (draft?.scope !== 'record_type' || Boolean(draft.record_type));
  const close = () => { setDraft(null); setRefused(''); };
  // The form closes once the hold is placed. Refused, it stays with what was typed and says why.
  const place = () => during(async (here) => {
    if (!draft) return;
    setRefused('');
    try {
      await withSudo(() => api.orgPlaceHold(orgId, { scope: draft.scope, subject_id: draft.who?.id ?? null, record_type: draft.record_type || null, reason: draft.reason }));
      toast.success('Hold placed.'); refresh(); if (here()) close();
    } catch (e) { if (here()) setRefused(api.errorText(e)); else toast.error(api.errorText(e)); }
  });

  return (
    <Panel title="Legal holds" subtitle="A hold suspends disposition for what it covers and always wins over a schedule." action={<Button size="sm" onClick={() => setDraft({ scope: 'instance', who: null, record_type: '', reason: '' })}>Place a hold</Button>}>
      {holds.length === 0 ? <p className="text-sm text-ink-3">No holds are open.</p> : (
        <ul className="divide-y divide-line">
          {holds.map((h) => (
            <li key={h.id} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-base font-medium text-ink">{covered(h)}</span>
                <span className="block text-xs text-ink-2">{h.reason}</span>
                <span className="block text-2xs text-ink-3">placed {timeAgo(h.placed_at)}{h.org_id ? '' : ' by Vantage staff. Only they can release it.'}</span>
              </span>
              {/* A platform-wide hold binds this Unit Instance and is not its to release: the server refuses it here. */}
              {h.org_id && <Button size="xs" variant="ghost" onClick={() => setReleasing(h)}>Release</Button>}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={Boolean(draft)} onOpenChange={(o) => { if (!o) close(); }} title="Place a legal hold" size="sm"
        footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="primary" loading={saving} disabled={!complete} onClick={place}>Place the hold</Button></>}>
        {draft && (
          <div className="space-y-3">
            <Field label="Covers">
              <Select value={draft.scope} onValueChange={(v) => setDraft({ ...draft, scope: v as LegalHold['scope'], who: null, record_type: '' })}
                options={[{ value: 'instance', label: EVERYTHING }, { value: 'record_type', label: 'One kind of record' }, { value: 'user', label: 'One person' }]} />
            </Field>
            {draft.scope === 'record_type' && (
              <Field label="Record type"><Select value={draft.record_type} onValueChange={(v) => setDraft({ ...draft, record_type: v })} options={holdableTypes.map((t) => ({ value: t, label: humanize(t) }))} /></Field>
            )}
            {draft.scope === 'user' && (draft.who ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
                <span className="font-medium text-ink">{draft.who.name}</span>
                <Button size="xs" variant="ghost" aria-label={`Change from ${draft.who.name} to someone else`} onClick={() => setDraft({ ...draft, who: null })}>Change</Button>
              </div>
            ) : <PersonPicker search={search} label="Person" hint="A member of the Unit Instance, or somebody who has left it" onChoose={(p) => setDraft({ ...draft, who: { id: p.id, name: p.name } })} />)}
            <Field label="Reason" required><Textarea rows={2} maxLength={1000} value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} placeholder="IG inquiry 2026-14" /></Field>
            {refused && <p role="alert" className="text-sm text-bad">{refused}</p>}
          </div>
        )}
      </Dialog>
      <ConfirmDialog open={Boolean(releasing)} onOpenChange={(o) => { if (!o) setReleasing(null); }} title="Release this hold?" confirmLabel="Release" onConfirm={release}
        body={releasing && <><p className="font-medium text-ink">{covered(releasing)}</p><p>{releasing.reason}</p><p className="mt-2">The records it kept can be disposed of again, unless another hold covers them.</p></>} />
    </Panel>
  );
}
