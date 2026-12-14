import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { Button, Field, Input, Select, Panel, Badge, RoleBadge, useRefusal } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { EdipiForm } from '@/components/EdipiOnFile';
import { keys, useIdentity, useOrg } from '@/lib/queries';
import * as api from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import type { JoinCodePeek } from '../../../shared/api/org';

/** Where Marines are stationed, so the list is short enough to scan. A zone set some other way still shows. */
const ZONES = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'Pacific/Guam',
  'Asia/Tokyo', 'Asia/Seoul', 'Australia/Darwin', 'Europe/Madrid', 'Europe/Berlin', 'Europe/London', 'Asia/Bahrain', 'Africa/Djibouti', 'UTC',
];
// "New York · EDT", not "America/New York · EDT": the city is what people recognise, and the menu fits a phone.
// Where Marines are, when the zone's own city is not it: Okinawa keeps Tokyo's time.
const ZONE_PLACES: Record<string, string> = { 'Asia/Tokyo': 'Okinawa / Tokyo', 'Pacific/Honolulu': 'Hawaii', 'UTC': 'UTC' };
const zoneLabel = (tz: string) => { const city = ZONE_PLACES[tz] ?? (tz.split('/').pop() || tz).replace(/_/g, ' '); try { const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value; return name && name !== city ? `${city} · ${name}` : city; } catch { return city; } };
// With no zone chosen, the app counts days where this device is (server/lib/zone.ts); emails keep the unit's.
const DEVICE_ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
const timeZoneOptions = (current: string) => [...new Set([...ZONES, ...(current ? [current] : [])])].map((tz) => ({ value: tz, label: zoneLabel(tz) }));

export function Profile() {
  const { data: identity } = useIdentity(); const { data: org } = useOrg(); const toast = useToast(); const qc = useQueryClient();
  const u = identity!.user;
  const [form, setForm] = useState({ first_name: u.first_name, last_name: u.last_name, middle_initial: u.middle_initial || '', rank_id: u.rank_id || '', mos: u.mos || '', eas: u.eas || '', email: u.email || '', timezone: (u as { timezone?: string | null }).timezone || '' });
  const [errors, setErrors] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  // A refused save marks its fields and focus goes to the first; a refusal no field shows is a toast.
  const fields = useRef<HTMLDivElement | null>(null);
  const refuse = useRefusal(fields, toast.error);
  const save = async () => {
    setBusy(true); setErrors({});
    try {
      const emailChanged = form.email !== (u.email || '');
      const body: Record<string, unknown> = { first_name: form.first_name, last_name: form.last_name, middle_initial: form.middle_initial || null, rank_id: form.rank_id || null, mos: form.mos || null, eas: form.eas || null, timezone: form.timezone || null };
      if (emailChanged && form.email && identity!.instance.emailEnabled) { await withSudo(() => api.emailVerify(form.email)); toast.info(`Confirmation sent to ${form.email}. The address changes once you click the link.`); }
      else if (emailChanged) body.email = form.email || null;
      await withSudo(() => api.updateProfile(body));
      qc.invalidateQueries({ queryKey: keys.me }); toast.success('Profile saved.');
    } catch (e: any) { setErrors(e?.fieldErrors || {}); refuse(api.errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Panel title="Identity" className="lg:col-span-2" action={<Button variant="primary" size="sm" onClick={save} loading={busy}><Save className="h-4 w-4" />Save</Button>}>
        <div ref={fields} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="First name" error={errors.first_name}><Input value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} /></Field>
          <Field label="Last name" error={errors.last_name}><Input value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} /></Field>
          <Field label="MI"><Input value={form.middle_initial} maxLength={4} onChange={(e) => setForm({ ...form, middle_initial: e.target.value })} /></Field>
          <Field label="Rank" hint="sets JEPES or FITREP" error={errors.rank_id}><Select value={form.rank_id || '__none'} onValueChange={(v) => setForm({ ...form, rank_id: v === '__none' ? '' : v })} options={[{ value: '__none', label: 'Not set' }, ...(org?.ranks || []).map((r) => ({ value: r.id, label: `${r.abbr} · ${r.name}` }))]} /></Field>
          <Field label="MOS"><Input value={form.mos} onChange={(e) => setForm({ ...form, mos: e.target.value })} /></Field>
          <Field label="EAS"><Input type="date" value={form.eas} onChange={(e) => setForm({ ...form, eas: e.target.value })} /></Field>
          <Field label="Time zone" className="col-span-2" hint={form.timezone ? 'decides your today and what is overdue' : `decides your today and what is overdue; emails use the unit’s (${zoneLabel(identity!.instance.timezone || '')})`} error={errors.timezone}>
            <Select value={form.timezone || '__instance'} onValueChange={(v) => setForm({ ...form, timezone: v === '__instance' ? '' : v })}
              options={[{ value: '__instance', label: DEVICE_ZONE ? `Automatic: ${zoneLabel(DEVICE_ZONE)} on this device` : `Unit default (${zoneLabel(identity!.instance.timezone || '')})` }, ...timeZoneOptions(form.timezone)]} />
          </Field>
          <Field label="Email" className="col-span-2 sm:col-span-3" hint={identity!.instance.emailEnabled ? 'changes are confirmed by a link' : 'reset links and digests need email configured on the server'} error={errors.email}><Input type="email" spellCheck={false} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        </div>
      </Panel>
      <Panel title="Units" action={<Button size="xs" variant="ghost" asChild><Link to={`/team/${identity!.user.id}`}>Your personnel record</Link></Button>}><ul className="space-y-2">{identity!.memberships.map((m) => <li key={m.unit_id} className="rounded-md border border-line px-3 py-2 text-sm"><span className="flex items-center justify-between"><span className="font-medium text-ink">{m.unit_short || m.unit_name}</span>{m.is_primary ? <Badge tone="accent">Primary</Badge> : null}</span><span className="block text-xs text-ink-3">{m.billet || 'No billet'} · joined {timeAgo(m.joined_at)}</span><span className="mt-1 flex flex-wrap gap-1">{identity!.roles.filter((r) => r.unit_id === m.unit_id).map((r) => <RoleBadge key={r.id} color={r.color}>{r.name}</RoleBadge>)}</span></li>)}{!identity!.memberships.length && <li className="text-sm text-ink-3">Not in a unit yet. Ask a leader for an invitation or a join code.</li>}</ul>{!identity!.demo && <JoinUnit />}</Panel>
      <Panel title="EDIPI for your forms" data-tutorial="edipi-for-forms" subtitle="Printed in your EDIPI box on counseling worksheets"><EdipiForm /></Panel>
    </div>
  );
}

function JoinUnit() {
  const toast = useToast(); const qc = useQueryClient();
  const [code, setCode] = useState(''); const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<JoinCodePeek | null>(null);
  const look = async () => { setBusy(true); try { setFound(await api.peekJoinCode(code.trim())); } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); } };
  const join = async () => {
    try { const r = await api.joinWithCode(code.trim()); setCode(''); qc.invalidateQueries(); toast.success(`You joined ${r.unit_name}.`); } catch (e) { toast.error(api.errorText(e)); }
  };
  return (
    <form className="mt-3 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); look(); }}>
      <p className="mb-1.5 text-sm font-medium text-ink">Join with a code</p>
      <div className="flex gap-2"><Input aria-label="Join code" className="font-mono uppercase" autoComplete="off" spellCheck={false} maxLength={20} placeholder="ABCDE-FGHJK" value={code} onChange={(e) => setCode(e.target.value)} /><Button type="submit" loading={busy} disabled={code.trim().length < 10}>Continue</Button></div>
      <p className="mt-1 text-xs text-ink-3">Your leader gives it out at formation or in the section chat.</p>
      <ConfirmDialog open={Boolean(found)} onOpenChange={(o) => { if (!o) setFound(null); }} title={`Join ${found?.unit_name}?`} body={<>{found?.note && <span className="mb-2 block text-ink">“{found.note}”</span>}Its leaders will see what you share with the unit. Private entries stay private.</>} confirmLabel="Join" danger={false} onConfirm={join} />
    </form>
  );
}
