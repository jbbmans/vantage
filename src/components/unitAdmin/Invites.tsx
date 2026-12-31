import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link2, Mail, Copy } from 'lucide-react';
import { Button, Field, Input, Select, EmptyState, Badge, Panel, Skeleton } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import { DateText, Table } from '@/components/common';
import { useIdentity, useOrg, useRoles } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { emptied } from '@/lib/useAct';
import { copyToClipboard } from '@/lib/utils';
import type { InviteCreated } from '../../../shared/api/org';

export function Invites({ unitId, unitLabel }: { unitId: string; unitLabel: (id: string) => string }) {
  const toast = useToast(); const { data: identity } = useIdentity(); const { data: org } = useOrg(); const { data: rolesData } = useRoles();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['invites', unitId], queryFn: () => api.listInvites(unitId), enabled: Boolean(unitId) });
  const [form, setForm] = useState({ email: '', first_name: '', last_name: '', rank_id: '', billet: '', role_id: '' });
  const [busy, setBusy] = useState(false); const [created, setCreated] = useState<InviteCreated | null>(null);
  const roles = (rolesData?.roles || []).filter((r) => r.unit_id === unitId && r.key !== 'unit-leader' && !r.is_default);
  const create = async () => { setBusy(true); try { const r = await api.createInvite(unitId, { email: form.email || undefined, first_name: form.first_name || undefined, last_name: form.last_name || undefined, rank_id: form.rank_id || null, billet: form.billet || null, role_id: form.role_id || null }); setCreated(r); refetch(); if (r.emailed) toast.success(`Invitation emailed to ${form.email}.`); else if (r.emailError) toast.error(r.emailError); else toast.success('Invitation link created. Copy it and send it yourself.'); setForm((now) => ({ email: emptied(form.email)(now.email), first_name: emptied(form.first_name)(now.first_name), last_name: emptied(form.last_name)(now.last_name), rank_id: emptied(form.rank_id)(now.rank_id), billet: emptied(form.billet)(now.billet), role_id: emptied(form.role_id)(now.role_id) })); } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); } };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Panel title={`Invite to ${unitLabel(unitId)}`} subtitle="A link that works for seven days" className="lg:col-span-1">
        <div className="space-y-3">
          <Field label="Email" hint={identity?.instance.emailEnabled ? 'emailed automatically' : 'optional; email is not configured, so you send the link'}><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="First name"><Input maxLength={80} value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} /></Field><Field label="Last name"><Input maxLength={80} value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} /></Field>
            <Field label="Rank"><Select value={form.rank_id || '__none'} onValueChange={(v) => setForm({ ...form, rank_id: v === '__none' ? '' : v })} options={[{ value: '__none', label: 'Not set' }, ...(org?.ranks || []).map((r) => ({ value: r.id, label: r.abbr }))]} /></Field><Field label="Billet"><Input maxLength={80} value={form.billet} onChange={(e) => setForm({ ...form, billet: e.target.value })} /></Field></div>
          <Field label="Role on arrival"><Select value={form.role_id || '__none'} onValueChange={(v) => setForm({ ...form, role_id: v === '__none' ? '' : v })} options={[{ value: '__none', label: 'Marine (default)' }, ...roles.map((r) => ({ value: r.id, label: r.name }))]} /></Field>
          <Button variant="primary" className="w-full" onClick={create} loading={busy}>{form.email && identity?.instance.emailEnabled ? <><Mail className="h-4 w-4" />Send invitation</> : <><Link2 className="h-4 w-4" />Create link</>}</Button>
          {created && <div className="border-l-2 border-l-good border-y border-r border-line p-3 text-xs"><p className="font-medium text-ink">Invitation ready{created.emailed ? ' and emailed' : ''}.</p><p data-invite-url className="mt-1 break-all font-mono text-ink-2">{created.url}</p><Button size="xs" className="mt-2" onClick={async () => { if (await copyToClipboard(created.url)) toast.success('Link copied.'); else toast.error('Could not copy.'); }}><Copy className="h-3 w-3" />Copy link</Button></div>}
        </div>
      </Panel>
      <Panel title="Open invitations" className="lg:col-span-2" padded={false}>
        {isPending ? <Skeleton className="m-4 h-24" /> : readFailed({ data, error }) ? <QueryFailure error={error} onRetry={() => refetch()} what="Open invitations" className="py-2" /> : !data?.invites?.length ? <EmptyState title="No open invitations" /> : (
          <Table label="Open invitations" head={<><th scope="col">Invitee</th><th scope="col">Role · billet</th><th scope="col" className="w-28">Expires</th><th scope="col" className="w-28">By</th><th scope="col" className="relative w-20"><span className="sr-only">Actions</span></th></>}>
            {data.invites.map((i) => <tr key={i.id}><td><span className="block text-ink">{i.email || i.payload.username || 'Link invitation'}</span><span className="block text-xs text-ink-3">{[i.payload.first_name, i.payload.last_name].filter(Boolean).join(' ')}</span></td><td className="text-xs text-ink-2">{roles.find((r) => r.id === i.payload.role_id)?.name || 'Marine'}{i.payload.billet ? ` · ${i.payload.billet}` : ''}</td><td className="text-xs"><DateText value={i.expires_at} /></td><td className="text-xs text-ink-3">{i.by_last || ''}</td><td className="text-right">{i.payload.revoked ? <Badge tone="neutral">Revoked</Badge> : i.used_at ? <Badge tone="good">Used</Badge> : <Button size="xs" variant="ghost" onClick={async () => { try { await api.revokeInvite(i.id); refetch(); } catch (e) { toast.error(api.errorText(e)); } }}>Revoke</Button>}</td></tr>)}
          </Table>
        )}
      </Panel>
    </div>
  );
}
