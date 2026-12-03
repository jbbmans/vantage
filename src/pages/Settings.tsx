import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { startRegistration } from '@simplewebauthn/browser';
import { Save, KeyRound, Fingerprint, ShieldCheck, Smartphone, LogOut, Mail, Download, Upload, Sun, Moon, Monitor, Check, Copy, Printer, History } from 'lucide-react';
import { PageHeader, Button, Field, Input, Select, Tabs, TabPanel, Panel, Badge, RoleBadge, Switch, Segmented, Skeleton, EmptyState, useRefusal } from '@/components/ui/primitives';
import { Dialog, ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { EdipiForm } from '@/components/EdipiOnFile';
import CsvImportDialog from '@/components/CsvImportDialog';
import RecordImportDialog from '@/components/RecordImportDialog';
import { Table, useParam } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { keys, invalidateImported, useIdentity, useOrg, usePrefs, useSavePrefs, signOutEverywhere } from '@/lib/queries';
import * as api from '@/lib/api';
import { ACCENTS, DEFAULT_ACCENT, VISIBILITIES } from '../../shared/constants';
import { passwordProblem, passwordStrength } from '../../shared/password';
import { copyToClipboard, downloadText, formatStamp, timeAgo, humanize, cn } from '@/lib/utils';
import { resolveTheme, type ThemeMode } from '@/lib/theme';
import { shortcutsOn, useFocusWhenShown } from '@/lib/keyboard';
import { DEFAULT_PERIOD, PERIOD_OPTIONS } from '../../shared/metrics';
import { TRANSFER_CATEGORIES, categoryOf, type ImportSummary } from '../../shared/recordTransfer';
import { GROUP_HINTS, GROUP_LABELS, NOTICE_GROUPS, isMutableGroup, type MutableGroup } from '../../shared/notifications';
import { AUDIT_CATALOG_GROUPS, AUDIT_CATEGORIES, AUDIT_CATEGORY_LABELS, isAuditCategory } from '../../shared/auditCatalog';
import { rangeProblems, type RangeProblem } from '../../shared/dateRange';
import type { TotpSetup } from '../../shared/api/me';
import type { JoinCodePeek } from '../../shared/api/org';

const SECTIONS = [{ value: 'profile', label: 'Profile' }, { value: 'security', label: 'Security' }, { value: 'activity', label: 'Your activity' }, { value: 'appearance', label: 'Appearance' }, { value: 'notifications', label: 'Notifications' }, { value: 'data', label: 'Your data' }];

export default function Settings() {
  const { data: identity } = useIdentity();
  const panel = useId();
  const [tab, setTab] = useParam('tab', 'profile');
  const [verify] = useParam('verify');
  const toast = useToast(); const qc = useQueryClient();
  useEffect(() => { if (verify) api.emailConfirm(verify).then((r) => { toast.success(`Email confirmed: ${r.email}`); qc.invalidateQueries({ queryKey: keys.me }); window.history.replaceState(null, '', '/settings?tab=profile'); }).catch((e) => toast.error(api.errorText(e))); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verify]);
  // The weekly digest was a tab of its own, and is now part of Notifications: an old link to it lands there.
  useEffect(() => { if (tab === 'digest') setTab('notifications'); }, [tab, setTab]);
  // An address naming no section opens Profile, rather than an empty page under no tab.
  const asked = tab === 'digest' ? 'notifications' : tab;
  const shown = SECTIONS.some((t) => t.value === asked) ? asked : 'profile';
  if (!identity) return <Skeleton className="h-64" />;
  return (
    <div className="page page-narrow">
      {/* The page is Settings, as the menu and the tab name it; whose settings they are is the line beneath. */}
      <PageHeader eyebrow="Settings" title="Settings" lede={`${identity.user.first_name} ${identity.user.last_name} · @${identity.user.username}${identity.user.rank ? ` · ${identity.user.rank.name}` : ''}`} />
      {identity.user.must_change_password ? <div className="mb-4 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink">You signed in with a temporary password. Set a new one under Security before doing anything else.</div> : null}
      <Tabs value={shown} onChange={setTab} className="mb-4" label="Settings sections" panel={panel} tabs={SECTIONS} />
      <TabPanel id={panel} value={shown}>
        {shown === 'profile' && <Profile />}
        {shown === 'security' && <Security />}
        {shown === 'activity' && <ActivityTab />}
        {shown === 'appearance' && <Appearance />}
        {shown === 'notifications' && <NotificationsTab />}
        {shown === 'data' && <DataTab />}
      </TabPanel>
    </div>
  );
}

/** Where Marines are stationed, so the list is short enough to scan. A zone set some other way still shows. */
const ZONES = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'Pacific/Guam',
  'Asia/Tokyo', 'Asia/Seoul', 'Australia/Darwin', 'Europe/Madrid', 'Europe/Berlin', 'Europe/London', 'Asia/Bahrain', 'Africa/Djibouti', 'UTC',
];
// "New York · EDT", not "America/New York · EDT": the city is what people recognise, and the menu fits a phone.
// Where Marines are, when the zone's own city is not it: Okinawa keeps Tokyo's time.
const ZONE_PLACES: Record<string, string> = { 'Asia/Tokyo': 'Okinawa / Tokyo', 'Pacific/Honolulu': 'Hawaii', 'UTC': 'UTC' };
const zoneLabel = (tz: string) => { const city = ZONE_PLACES[tz] ?? (tz.split('/').pop() || tz).replace(/_/g, ' '); try { const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value; return name && name !== city ? `${city} · ${name}` : city; } catch { return city; } };
const timeZoneOptions = (current: string) => [...new Set([...ZONES, ...(current ? [current] : [])])].map((tz) => ({ value: tz, label: zoneLabel(tz) }));

function Profile() {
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
          <Field label="Time zone" className="col-span-2" hint="decides your today and what is overdue" error={errors.timezone}>
            <Select value={form.timezone || '__instance'} onValueChange={(v) => setForm({ ...form, timezone: v === '__instance' ? '' : v })}
              options={[{ value: '__instance', label: `Unit default (${zoneLabel(identity!.instance.timezone || '')})` }, ...timeZoneOptions(form.timezone)]} />
          </Field>
          <Field label="Email" className="col-span-2 sm:col-span-3" hint={identity!.instance.emailEnabled ? 'changes are confirmed by a link' : 'reset links and digests need email configured on the server'} error={errors.email}><Input type="email" spellCheck={false} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        </div>
      </Panel>
      <Panel title="Units" action={<Button size="xs" variant="ghost" asChild><Link to={`/team/${identity!.user.id}`}>Your personnel record</Link></Button>}><ul className="space-y-2">{identity!.memberships.map((m) => <li key={m.unit_id} className="rounded-md border border-line px-3 py-2 text-sm"><span className="flex items-center justify-between"><span className="font-medium text-ink">{m.unit_short || m.unit_name}</span>{m.is_primary ? <Badge tone="accent">Primary</Badge> : null}</span><span className="block text-xs text-ink-3">{m.billet || 'No billet'} · joined {timeAgo(m.joined_at)}</span><span className="mt-1 flex flex-wrap gap-1">{identity!.roles.filter((r) => r.unit_id === m.unit_id).map((r) => <RoleBadge key={r.id} color={r.color}>{r.name}</RoleBadge>)}</span></li>)}{!identity!.memberships.length && <li className="text-sm text-ink-3">Not in a unit yet. Ask a leader for an invitation or a join code.</li>}</ul>{!identity!.demo && <JoinUnit />}</Panel>
      <Panel title="EDIPI for your forms" data-tutorial="edipi-for-forms" subtitle="Printed in your EDIPI box on counseling worksheets"><EdipiForm /></Panel>
    </div>
  );
}

/** Enter the join code a leader read out or posted, see which unit it is for, then join. */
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

function Security() {
  const { data: identity } = useIdentity(); const toast = useToast(); const qc = useQueryClient();
  const [pw, setPw] = useState({ current: '', next: '' }); const [busy, setBusy] = useState(false);
  const { data: sessions, refetch: refetchSessions } = useQuery({ queryKey: ['sessions'], queryFn: api.mySessions });
  // The synthetic demo has no sign-in, so its password, authenticator and passkey routes are closed.
  const demo = Boolean(identity?.demo);
  const { data: pk, refetch: refetchPk } = useQuery({ queryKey: ['passkeys'], queryFn: api.passkeys, enabled: !demo });
  const [totp, setTotp] = useState<TotpSetup | null>(null); const [code, setCode] = useState(''); const [codes, setCodes] = useState<string[] | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false); const [pkName, setPkName] = useState('');
  const changePassword = async () => { setBusy(true); try { const r = await api.changePassword(pw.current, pw.next); toast.success(`Password changed. ${r.otherSessionsRevoked} other session${r.otherSessionsRevoked === 1 ? '' : 's'} signed out.`); setPw({ current: '', next: '' }); qc.invalidateQueries({ queryKey: keys.me }); refetchSessions(); } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); } };
  const startTotp = async () => { try { setTotp(await withSudo(() => api.totpStart())); setCode(''); } catch (e) { toast.error(api.errorText(e)); } };
  const confirmTotp = async () => { try { const r = await withSudo(() => api.totpConfirm(code)); setCodes(r.recoveryCodes); setTotp(null); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Authenticator enabled.'); } catch (e) { toast.error(api.errorText(e)); } };
  const disableTotp = async () => { try { await withSudo(() => api.totpDisable()); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Authenticator disabled.'); } catch (e) { toast.error(api.errorText(e)); } };
  const regen = async () => { try { const r = await withSudo(() => api.regenerateRecovery()); setCodes(r.recoveryCodes); } catch (e) { toast.error(api.errorText(e)); } };
  const addPasskey = async () => {
    try {
      const options = await withSudo(() => api.passkeyRegisterOptions());
      let response; try { response = await startRegistration({ optionsJSON: options }); } catch (e) { throw new Error((e as Error).name === 'NotAllowedError' ? 'Passkey prompt was cancelled.' : (e as Error).message); }
      await withSudo(() => api.passkeyRegister(response, pkName || defaultPasskeyName()));
      setPkName(''); refetchPk(); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Passkey added. Next time, sign in without a password.');
    } catch (e) { toast.error(api.errorText(e)); }
  };
  const removePasskey = async (id: string) => { try { await withSudo(() => api.passkeyDelete(id)); refetchPk(); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Passkey removed.'); } catch (e) { toast.error(api.errorText(e)); } };
  const u = identity!.user;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {demo ? (
        <Panel title="Sign-in security" subtitle="Password, authenticator app and passkeys">
          <p className="text-sm text-ink-2">The synthetic demo has no sign-in, so there is nothing here to set. On a real deployment this is where a Marine changes their password, turns on an authenticator app and registers passkeys.</p>
        </Panel>
      ) : <>
      <Panel title="Password" subtitle="Fifteen characters or more; changing it signs out other devices">
        <div className="space-y-3">
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password" hint={pw.next ? passwordStrength(pw.next).label : undefined}><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          {pw.next && passwordProblem(pw.next) && <p className="text-xs text-warn">{passwordProblem(pw.next)}</p>}
          <Button variant="primary" onClick={changePassword} loading={busy} disabled={!pw.current || Boolean(passwordProblem(pw.next))}><KeyRound className="h-4 w-4" />Change password</Button>
        </div>
      </Panel>
      <Panel title="Passkeys" subtitle="Face ID, Windows Hello, or a security key. Phishing-resistant." action={<Badge tone={pk?.passkeys?.length ? 'good' : 'neutral'}>{pk?.passkeys?.length || 0} registered</Badge>}>
        <ul className="mb-3 space-y-1.5">{(pk?.passkeys || []).map((p) => <li key={p.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm"><span className="flex items-center gap-2"><Fingerprint className="h-4 w-4 text-ink-3" /><span><span className="block text-ink">{p.name}</span><span className="block text-2xs text-ink-3">added {timeAgo(p.created_at)}{p.last_used_at ? ` · used ${timeAgo(p.last_used_at)}` : ''}{p.backed_up ? ' · synced' : ''}</span></span></span><Button size="xs" variant="ghost" onClick={() => removePasskey(p.id)}>Remove</Button></li>)}</ul>
        <div className="flex gap-2"><Input aria-label="Passkey name" placeholder="This phone" value={pkName} onChange={(e) => setPkName(e.target.value)} /><Button variant="primary" onClick={addPasskey} data-tutorial="add-passkey"><Fingerprint className="h-4 w-4" />Add passkey</Button></div>
        <p className="mt-2 text-2xs text-ink-3">Registered for {pk?.rpId || window.location.hostname}. Add one per device you sign in from.</p>
      </Panel>
      <Panel title="Authenticator app" subtitle="A six-digit code as a second step" action={<Badge tone={u.totp_enabled ? 'good' : 'neutral'}>{u.totp_enabled ? 'On' : 'Off'}</Badge>}>
        {u.totp_enabled ? <div className="flex flex-wrap gap-2"><Button onClick={regen}>New recovery codes</Button><Button variant="danger" onClick={() => setConfirmDisable(true)}>Turn off</Button></div> : <div className="space-y-2"><p className="text-sm text-ink-2">Scan a QR code with any authenticator app. You get ten recovery codes for when the phone is not around.</p><Button variant="primary" onClick={startTotp}><Smartphone className="h-4 w-4" />Set up</Button></div>}
      </Panel>
      </>}
      <Panel title="Signed-in devices" action={<Button size="sm" variant="ghost" onClick={async () => { try { const r = await api.revokeOtherSessions(); toast.success(`${r.revoked} other session${r.revoked === 1 ? '' : 's'} signed out.`); refetchSessions(); } catch (e) { toast.error(api.errorText(e)); } }}><LogOut className="h-3.5 w-3.5" />Sign out others</Button>}>
        <ul className="space-y-1.5">{(sessions?.sessions || []).map((s) => <li key={s.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm"><span><span className="flex items-center gap-2 text-ink">{s.current ? <Badge tone="accent">This device</Badge> : null}<span className="truncate">{describeAgent(s.user_agent)}</span></span><span className="block text-2xs text-ink-3">{s.method} · {s.ip || 'unknown IP'} · active {timeAgo(s.last_used_at || s.created_at)}</span></span>{!s.current && <Button size="xs" variant="ghost" onClick={async () => { try { await api.revokeSession(s.id); refetchSessions(); } catch (e) { toast.error(api.errorText(e)); } }}>Sign out</Button>}</li>)}</ul>
      </Panel>
      <RecordAccessLog />

      <Dialog open={Boolean(totp)} onOpenChange={(o) => { if (!o) setTotp(null); }} title="Set up your authenticator" description="Scan, then enter the code the app shows." size="sm" footer={<><Button variant="ghost" onClick={() => setTotp(null)}>Cancel</Button><Button variant="primary" onClick={confirmTotp} disabled={code.replace(/\s/g, '').length < 6}>Turn on</Button></>}>
        {totp && <div className="space-y-3 text-center"><img src={totp.qr} alt="QR code for authenticator app" width={192} height={192} className="mx-auto h-48 w-48 rounded-md border border-line bg-white p-1" /><p className="text-xs text-ink-3">Cannot scan? Enter this key: <code className="mono select-all break-all text-ink">{totp.secret}</code></p><Field label="Code from the app"><Input inputMode="numeric" autoComplete="one-time-code" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} className="fig text-center text-lg tracking-[0.3em]" /></Field></div>}
      </Dialog>
      <Dialog open={Boolean(codes)} onOpenChange={(o) => { if (!o) setCodes(null); }} title="Recovery codes" description="Each works once. Keep them somewhere other than your phone. Old codes no longer work." size="sm" footer={<><Button variant="ghost" onClick={async () => { if (await copyToClipboard((codes || []).join('\n'))) toast.success('Copied.'); }}><Copy className="h-4 w-4" />Copy</Button><Button variant="ghost" onClick={() => downloadText('vantage-recovery-codes.txt', `Vantage recovery codes for ${u.username}\n\n${(codes || []).join('\n')}\n`)}><Download className="h-4 w-4" />Download</Button><Button variant="primary" onClick={() => setCodes(null)}><Check className="h-4 w-4" />I saved them</Button></>}>
        <ul className="grid grid-cols-2 gap-1.5">{(codes || []).map((c) => <li key={c} className="mono rounded-md border border-line bg-surface-2 px-2 py-1.5 text-center text-sm text-ink">{c}</li>)}</ul>
      </Dialog>
      <ConfirmDialog open={confirmDisable} onOpenChange={setConfirmDisable} title="Turn off the authenticator?" body="Sign-in goes back to password only (plus any passkeys). Recovery codes are deleted." confirmLabel="Turn off" onConfirm={disableTotp} />
    </div>
  );
}

/**
 * Who has looked at the Marine's record, newest first, a page at a time: every entry is in reach, however old. A read
 * that fails says so; it is never shown as nobody having looked.
 */
function RecordAccessLog() {
  const log = useInfiniteQuery({
    queryKey: ['my-audit'],
    queryFn: ({ pageParam }) => api.myAudit(pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last: api.AccessLogPage<api.MyAccessRow>) => last.next,
    refetchOnWindowFocus: false, retry: false,
  });
  const rows = (log.data?.pages ?? []).flatMap((p) => p.rows);
  // Focus moves to the first entry a page added, so it is not lost when the button goes after the last page.
  const focusWhenShown = useFocusWhenShown();
  const loadOlder = async () => {
    const before = rows.length;
    const added = ((await log.fetchNextPage()).data?.pages ?? []).flatMap((p) => p.rows)[before];
    if (added) focusWhenShown(`my-access-${added.id}`);
  };
  return (
    <Panel className="lg:col-span-2" data-tutorial="access-log" title="Who has looked at your record" subtitle="Every open of your data by someone else" padded={false}>
      {log.isPending ? <div className="p-3" aria-hidden><Skeleton className="h-24" /></div>
        : log.isError && !log.data ? <QueryFailure className="" error={log.error} onRetry={() => log.refetch()} what="Your access log" />
        : !rows.length ? <EmptyState icon={ShieldCheck} title="Nobody but you" description="Leaders opening your shared records will show up here." /> : (
          <>
            <Table label="Who has looked at your record" head={<><th className="w-40">When</th><th className="w-40">Who</th><th>What</th></>}>{rows.map((r) => <tr key={r.id} id={`my-access-${r.id}`} tabIndex={-1}><td className="fig text-xs text-ink-3">{formatStamp(r.at)}</td><td className="text-xs">{r.rank_abbr || ''} {r.last_name || 'System'}</td><td className="text-xs text-ink">{humanize(r.action)}{r.entity ? ` · ${r.entity}` : ''}{r.detail ? <span className="text-ink-3"> · {r.detail}</span> : ''}</td></tr>)}</Table>
            <div className="flex flex-wrap items-center justify-center gap-2 border-t border-line p-3">
              <span className="text-xs text-ink-3" role="status" aria-live="polite">{rows.length} shown, newest first</span>
              {log.isFetchNextPageError && <span className="text-xs text-bad" role="alert">Older entries could not load. {api.errorText(log.error)}</span>}
              {log.hasNextPage && <Button size="sm" onClick={loadOlder} loading={log.isFetchingNextPage}>{log.isFetchNextPageError ? 'Try again' : 'Load older'}</Button>}
            </div>
          </>
        )}
    </Panel>
  );
}

/** What an entry of one's own activity says happened: the common ones in words, the rest by the action's name. */
const ACTIVITY_WORDS: Record<string, string> = {
  login: 'Signed in', logout: 'Signed out', register: 'Signed in for the first time', self_register: 'Created your account',
  password_reset_login: 'Signed in after resetting your password', invite_login: 'Signed in from an invitation', invite_accepted: 'Accepted an invitation',
  login_failed: 'A sign-in failed', login_lockout: 'Locked after failed sign-ins', password_reset_requested: 'A password reset was asked for',
  password_reset: 'Reset your password', password_change: 'Changed your password', password_step_up: 'Confirmed it was you with your password',
  session_expired: 'A session ran out', session_evicted: 'A session was signed out to keep within the limit', session_revoked: 'Signed out a device',
  revoke_sessions: 'Signed out everywhere', recovery_code_used: 'Used a recovery code', recovery_codes_regenerated: 'Made new recovery codes',
  mfa_enabled: 'Turned on the authenticator app', mfa_disabled: 'Turned off the authenticator app', passkey_added: 'Added a passkey', passkey_removed: 'Removed a passkey',
  edit_profile: 'Changed your profile', email_confirmed: 'Confirmed your email address', export_personal: 'Downloaded your data', digest_sent: 'Your weekly digest went out',
  create: 'Added', edit: 'Changed', delete: 'Deleted', restore: 'Restored', view_record: 'Opened', export_record: 'Downloaded', comment_added: 'Commented on', request_sent: 'Sent a request on',
};
/** The record an entry is about, for the actions above that name one. */
const ACTIVITY_RECORDS: Record<string, string> = {
  activities: 'an activity', projects: 'a project', tasks: 'a task', goals: 'a goal', trainings: 'a training', awards: 'an award', counselings: 'a counseling',
  duties: 'a duty', work_items: 'a case', contacts: 'a contact', threads: 'a thread', report_drafts: 'a report draft',
};
const ON_A_RECORD = new Set(['create', 'edit', 'delete', 'restore', 'view_record', 'export_record', 'comment_added', 'request_sent']);
function activitySentence(r: api.MyActivityRow) {
  const words = ACTIVITY_WORDS[r.action];
  if (words && ON_A_RECORD.has(r.action) && r.entity) return `${words} ${ACTIVITY_RECORDS[r.entity] ?? humanize(r.entity).toLowerCase()}`;
  return words ?? `${humanize(r.action)}${r.entity ? ` · ${r.entity}` : ''}`;
}
/** An action as the filter offers it: one that names a record says so. */
const actionLabel = (action: string) => {
  const words = ACTIVITY_WORDS[action];
  return words ? `${words}${ON_A_RECORD.has(action) ? ' a record' : ''}` : humanize(action);
};
const ACTIVITY_CATEGORIES = [{ value: 'all', label: 'Every category' }, ...AUDIT_CATEGORIES.map((c) => ({ value: c, label: AUDIT_CATEGORY_LABELS[c] }))];
/**
 * The actions one may filter by, in the words the list uses: every catalogued action, whatever the category. Some
 * entries are sealed in another category than the catalogue lists their action under (a refused administration page,
 * a help queue answer), so narrowing this list by category would hide pairs that match.
 */
const ACTIVITY_ACTIONS = [...new Set(AUDIT_CATEGORIES.flatMap((c) => AUDIT_CATALOG_GROUPS[c]))]
  .map((a) => ({ value: a, label: actionLabel(a) })).sort((a, b) => a.label.localeCompare(b.label));
interface ActivityFilter { category: string; action: string; from: string; to: string }
const NO_ACTIVITY_FILTER: ActivityFilter = { category: '', action: '', from: '', to: '' };

/**
 * What the Marine did in Vantage, in every Unit Instance, and what happened on their account with nobody signed in (a
 * failed sign-in, a session that ran out), newest first and a page at a time. Filtered on the server as the audit trails
 * are. Who opened their record is under Security; this is their own.
 */
function ActivityTab() {
  const [draft, setDraft] = useState<ActivityFilter>(NO_ACTIVITY_FILTER);
  const [filter, setFilter] = useState<ActivityFilter>(NO_ACTIVITY_FILTER);
  const [rangeError, setRangeError] = useState<RangeProblem['fieldErrors'] | null>(null);
  const sent: api.MyActivityFilter = Object.fromEntries(Object.entries(filter).filter(([, v]) => v));
  const log = useInfiniteQuery({
    queryKey: ['my-activity', sent],
    queryFn: ({ pageParam }) => api.myActivity(sent, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last: api.AccessLogPage<api.MyActivityRow>) => last.next,
    refetchOnWindowFocus: false, retry: false,
  });
  const rows = (log.data?.pages ?? []).flatMap((p) => p.rows);
  const filtered = Object.values(filter).some(Boolean);
  const fieldErrors = log.error instanceof api.ApiError ? log.error.fieldErrors : null;
  const focusWhenShown = useFocusWhenShown();
  const loadOlder = async () => {
    const before = rows.length;
    const added = ((await log.fetchNextPage()).data?.pages ?? []).flatMap((p) => p.rows)[before];
    if (added) focusWhenShown(`my-activity-${added.id}`);
  };
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    // Both days or neither, in order and within the span every range keeps (ADR-0038), checked before anything is sent.
    const problem = draft.from || draft.to ? rangeProblems(draft.from, draft.to, { required: true }) : null;
    if (problem) { setRangeError(problem.fieldErrors); return; }
    setRangeError(null);
    setFilter(draft);
  };
  return (
    <Panel title="Your activity" subtitle="What you did in Vantage, and what happened on your account" padded={false}>
      <form className="flex flex-wrap items-end gap-2 border-b border-line p-3" onSubmit={apply} noValidate>
        <Field label="Category" className="w-52"><Select aria-label="Category" value={draft.category || 'all'} onValueChange={(v) => setDraft({ ...draft, category: v === 'all' ? '' : v })} options={ACTIVITY_CATEGORIES} /></Field>
        <Field label="Action" className="w-52"><Select aria-label="Action" value={draft.action || 'all'} onValueChange={(v) => setDraft({ ...draft, action: v === 'all' ? '' : v })} options={[{ value: 'all', label: 'Every action' }, ...ACTIVITY_ACTIONS]} /></Field>
        <Field label="From (UTC)" className="w-40" error={rangeError?.from ?? fieldErrors?.from}><Input type="date" value={draft.from} onChange={(e) => { setRangeError(null); setDraft({ ...draft, from: e.target.value }); }} /></Field>
        <Field label="To (UTC)" className="w-40" error={rangeError?.to ?? fieldErrors?.to}><Input type="date" value={draft.to} onChange={(e) => { setRangeError(null); setDraft({ ...draft, to: e.target.value }); }} /></Field>
        <Button type="submit" variant="primary">Apply</Button>
        {filtered && <Button type="button" variant="ghost" onClick={() => { setRangeError(null); setDraft(NO_ACTIVITY_FILTER); setFilter(NO_ACTIVITY_FILTER); }}>Clear</Button>}
      </form>
      {log.isPending ? <div className="p-3" aria-hidden><Skeleton className="h-24" /></div>
        : log.isError && !log.data ? (fieldErrors?.from || fieldErrors?.to ? null : <QueryFailure className="" error={log.error} onRetry={() => log.refetch()} what="Your activity" />)
        : !rows.length ? <EmptyState icon={History} title={filtered ? 'Nothing matches' : 'Nothing yet'} description={filtered ? 'Try a wider date range, another category or another action.' : 'What you do in Vantage shows up here.'} /> : (
          <>
            <Table label="Your activity, newest first" minWidth={320} head={<><th className="w-40">When</th><th>What happened</th></>}>{rows.map((r) => (
              <tr key={r.id} id={`my-activity-${r.id}`} tabIndex={-1}>
                <td className="fig text-xs text-ink-3">{formatStamp(r.at)}</td>
                <td className="text-xs text-ink">
                  {r.by === 'account' && <Badge tone="info" className="mr-1.5">On your account</Badge>}
                  {activitySentence(r)}{r.detail ? <span className="text-ink-3 [overflow-wrap:anywhere]"> · {r.detail}</span> : ''}
                  <span className="block text-2xs text-ink-3">{isAuditCategory(r.category) ? AUDIT_CATEGORY_LABELS[r.category] : 'Uncategorised'}</span>
                </td>
              </tr>
            ))}</Table>
            <div className="flex flex-wrap items-center justify-center gap-2 border-t border-line p-3">
              <span className="text-xs text-ink-3" role="status" aria-live="polite">{rows.length} shown{filtered ? ', filtered' : ''}, newest first</span>
              {log.isFetchNextPageError && <span className="text-xs text-bad" role="alert">Older entries could not load. {api.errorText(log.error)}</span>}
              {log.hasNextPage && <Button size="sm" onClick={loadOlder} loading={log.isFetchingNextPage}>{log.isFetchNextPageError ? 'Try again' : 'Load older'}</Button>}
            </div>
          </>
        )}
    </Panel>
  );
}

function defaultPasskeyName() { const ua = navigator.userAgent; if (/iPhone|iPad/.test(ua)) return 'iPhone'; if (/Android/.test(ua)) return 'Android phone'; if (/Mac/.test(ua)) return 'Mac'; if (/Windows/.test(ua)) return 'Windows PC'; return 'Passkey'; }
function describeAgent(ua?: string | null) { if (!ua) return 'Unknown device'; const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device'; const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'browser'; return `${browser} on ${os}`; }

function Appearance() {
  const prefs = usePrefs(); const save = useSavePrefs();
  const theme = prefs.theme || 'light';
  const resolved = resolveTheme(theme as ThemeMode);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Theme" className="lg:col-span-2">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-5">
          <div><p className="mb-2 text-xs font-semibold text-ink-2">Mode</p><Segmented label="Theme" value={theme} onChange={(v) => save.mutate({ theme: v })} options={[{ value: 'light', label: <span className="flex items-center gap-1.5"><Sun className="h-4 w-4" />Light</span> }, { value: 'dark', label: <span className="flex items-center gap-1.5"><Moon className="h-4 w-4" />Dark</span> }, { value: 'system', label: <span className="flex items-center gap-1.5"><Monitor className="h-4 w-4" />System</span> }]} /></div>
          <div><p className="mb-2 text-xs font-semibold text-ink-2">Density</p><Segmented label="Density" value={prefs.density || 'comfortable'} onChange={(v) => save.mutate({ density: v })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /></div>
        </div>
      </Panel>
      <Panel title="Color" subtitle="A palette for the whole app: the page, cards, navigation, tabs and buttons, tuned for light and dark." className="lg:col-span-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{ACCENTS.map((a) => {
          const on = (prefs.accent || DEFAULT_ACCENT) === a.id;
          return (
            <button key={a.id} type="button" aria-pressed={on} onClick={() => save.mutate({ accent: a.id })}
              className={cn('flex items-center gap-3 rounded-lg border p-2 pr-3 text-left transition-colors', on ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong')}>
              <span data-accent={a.id} data-theme={resolved} className="flex h-11 w-16 shrink-0 overflow-hidden rounded-md ring-1 ring-inset ring-black/10" aria-hidden>
                <span className="relative w-4 bg-rail"><span className="absolute left-0 top-3 h-2.5 w-[3px] rounded-r-sm bg-marker shadow-[0_0_6px_rgb(var(--marker)/.8)]" /></span>
                <span className="flex flex-1 items-center justify-center bg-canvas">
                  <span className="flex h-6 w-8 items-center justify-center rounded bg-surface shadow-card"><span className="h-1.5 w-4 rounded-full bg-accent" /></span>
                </span>
              </span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{a.label}</span><span className="block text-xs text-ink-3">{a.hint}</span></span>
              {on && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
            </button>
          );
        })}</div>
      </Panel>
      <Panel title="Defaults" className="lg:col-span-2">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="New entries are"><Select value={prefs.defaultVisibility || 'private'} onValueChange={(v) => save.mutate({ defaultVisibility: v as never })} options={VISIBILITIES.map((v) => ({ value: v, label: v === 'private' ? 'Only me' : 'Shared with my unit' }))} /></Field>
          <div className="pt-5"><Switch checked={Boolean(prefs.quickLogExpanded)} onChange={(v) => save.mutate({ quickLogExpanded: v })} label="Show every field in Quick Log" description="Organization, system, notes, and visibility open by default." /></div>
        </div>
      </Panel>
      {/* The line under a page's title that offers its tutorials (ADR-0034). Every tutorial stays in Help and in search. */}
      <Panel title="Tutorials" className="lg:col-span-2">
        <Switch checked={prefs.tutorialPrompts !== false} onChange={(v) => save.mutate({ tutorialPrompts: v })} label="Offer a page’s tutorial under its title"
          description="A line under the title of a page names the tutorials for what is done there. Off, every tutorial is still in Help → Field guide and in search (⌘K)." />
      </Panel>
      {/* Single printable keys can be turned off (WCAG 2.1.4): a stray key, or a word said to speech input, acts on none of them. */}
      <Panel title="Keyboard" className="lg:col-span-2">
        <Switch checked={shortcutsOn(prefs)} onChange={(v) => save.mutate({ shortcuts: v })} label="Keyboard shortcuts"
          description="Single keys: N logs an activity, / searches, ? lists the keys, G then a letter opens a page, and in the work queue's rows J, K, Space, Enter and C move, select, open and claim. None acts in a text field. Off, only ⌘K or Ctrl+K is left, for search." />
      </Panel>
    </div>
  );
}

/**
 * What this person is told (ADR-0031): every group of notices, in the order the Notifications page lists them. Only
 * Discussion, Work updates and Announcements can be turned off; the rest are what they are asked to do or must know, and
 * always arrive. The weekly digest, an email a person may turn on, follows under its own heading.
 */
function NotificationsTab() {
  const uid = useId();
  return (
    <div className="space-y-6">
      <NoticeGroups />
      <section aria-labelledby={`${uid}-digest`} className="space-y-3">
        <div>
          <h2 id={`${uid}-digest`} className="text-md font-semibold tracking-[-0.012em] text-ink">Weekly digest</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-3">An email once a week, if you turn it on: your week’s work, what is due, and how many questions, reviews and notices wait for you. It counts them and never says what anyone wrote.</p>
        </div>
        <Digest />
      </section>
    </div>
  );
}

function NoticeGroups() {
  const prefs = usePrefs(); const save = useSavePrefs(); const toast = useToast();
  const muted = (prefs.notifications?.muted ?? []).filter(isMutableGroup);
  const turn = (group: MutableGroup, on: boolean) => {
    const next = on ? muted.filter((g) => g !== group) : [...new Set([...muted, group])];
    save.mutate({ notifications: { muted: next } }, {
      onSuccess: () => toast.success(on ? `${GROUP_LABELS[group]} turned on.` : `${GROUP_LABELS[group]} turned off.`),
      onError: (e) => toast.error(api.errorText(e)),
    });
  };
  return (
    <Panel title="What you are told" subtitle="Turn off Discussion, Work updates or Announcements if they are more than you need. Everything else always arrives, because it is something you are asked to do or must know." action={<Button size="xs" variant="ghost" asChild><Link to="/notifications">Open Notifications</Link></Button>}>
      <ul className="-my-2 divide-y divide-line">
        {NOTICE_GROUPS.map((group) => (
          <li key={group} className="py-2">
            {isMutableGroup(group)
              ? <Switch checked={!muted.includes(group)} onChange={(on) => turn(group, on)} label={GROUP_LABELS[group]} description={GROUP_HINTS[group]} />
              : (
                <div className="flex items-start justify-between gap-4 px-1 py-2">
                  <span className="min-w-0">
                    <span className="block text-base font-medium text-ink">{GROUP_LABELS[group]}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-3">{GROUP_HINTS[group]}</span>
                  </span>
                  <span className="shrink-0 text-xs text-ink-2">Always arrives</span>
                </div>
              )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Digest() {
  const { data: identity } = useIdentity(); const prefs = usePrefs(); const save = useSavePrefs(); const toast = useToast();
  const digest = prefs.digest || { enabled: false, weekday: 1, hour: 6 };
  const { data: preview, isPending } = useQuery({ queryKey: ['digest-preview'], queryFn: api.digestPreview });
  const [sending, setSending] = useState(false);
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Weekly email" subtitle={identity!.instance.emailEnabled ? 'what you logged, what is overdue, what is closing' : 'email is off on Vantage right now'}>
        <Switch checked={digest.enabled} onChange={(v) => save.mutate({ digest: { ...digest, enabled: v } })} label="Send me a weekly digest" description={identity!.user.email ? `To ${identity!.user.email}` : 'Add an email in Profile first.'} disabled={!identity!.instance.emailEnabled || !identity!.user.email} />
        <div className="mt-3 grid grid-cols-2 gap-3"><Field label="Day"><Select value={String(digest.weekday)} onValueChange={(v) => save.mutate({ digest: { ...digest, weekday: Number(v) } })} options={days.map((d, i) => ({ value: String(i), label: d }))} /></Field><Field label="Hour" hint="server time zone"><Select value={String(digest.hour)} onValueChange={(v) => save.mutate({ digest: { ...digest, hour: Number(v) } })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} /></Field></div>
        <Button className="mt-3" onClick={async () => { setSending(true); try { await api.digestSendNow(); toast.success('Digest sent.'); } catch (e) { toast.error(api.errorText(e)); } finally { setSending(false); } }} loading={sending} disabled={!identity!.instance.emailEnabled || !identity!.user.email}><Mail className="h-4 w-4" />Send one now</Button>
      </Panel>
      <Panel title="Preview" subtitle={preview?.subject}>{isPending ? <Skeleton className="h-40" /> : <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-ink-2">{preview?.text}</pre>}</Panel>
    </div>
  );
}

function DataTab() {
  const toast = useToast(); const qc = useQueryClient();
  const [importOpen, setImportOpen] = useState(false); const [exporting, setExporting] = useState<string | null>(null);
  // ?import=1 opens the import, from the help page and the palette.
  const [importParam, setImportParam] = useParam('import');
  const [recordsOpen, setRecordsOpen] = useState(false);
  useEffect(() => { if (importParam === '1') setRecordsOpen(true); }, [importParam]);
  const [sections, setSections] = useState<string[]>([]);
  const [format, setFormat] = useState<'json' | 'xlsx' | 'zip' | 'csv'>('xlsx');
  const [undoing, setUndoing] = useState<ImportSummary | null>(null);
  const { data: imports } = useQuery({ queryKey: ['record-imports'], queryFn: api.recordImports });
  const download = async (key: string, url: string, fallback: string) => {
    setExporting(key);
    try { const n = await withSudo(() => api.downloadFile(url, fallback)); toast.success(`Downloaded ${n}.`); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setExporting(null); }
  };
  const exportAll = (f: 'zip' | 'json' | 'xlsx') => download(f, api.myExportUrl(f), `vantage-export.${f}`);
  const exportCsv = async () => { try { const n = await api.downloadFile(api.reportCsvUrl({ period: 'all' }), 'vantage-activities.csv'); toast.success(`Downloaded ${n}.`); } catch (e) { toast.error(api.errorText(e)); } };
  const exportPdf = async () => { try { const n = await api.downloadFile(api.reportPdfUrl({ period: DEFAULT_PERIOD, limit: 12 }), 'vantage-report.pdf'); toast.success(`Downloaded ${n}.`); } catch (e) { toast.error(api.errorText(e)); } };
  // A CSV is one table: it takes one category at a time.
  const csvOk = sections.length === 1 && (Boolean(categoryOf(sections[0])?.table) || sections[0] === 'profile');
  const chosenFormat = format === 'csv' && !csvOk ? 'xlsx' : format;
  const undo = async (i: ImportSummary) => {
    try { await api.undoRecordImport(i.id); invalidateImported(qc); toast.success('Import undone.'); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const recent = (imports?.imports ?? []).filter((i) => i.status === 'imported' || i.status === 'undone').slice(0, 8);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Export everything" subtitle="Your record belongs to you" className="lg:col-span-2">
        <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={() => exportAll('zip')} loading={exporting === 'zip'} data-tutorial="export-everything"><Download className="h-4 w-4" />Everything (ZIP)</Button><Button onClick={() => exportAll('json')} loading={exporting === 'json'}><Download className="h-4 w-4" />Everything (JSON)</Button><Button onClick={() => exportAll('xlsx')} loading={exporting === 'xlsx'}><Download className="h-4 w-4" />Everything (Excel)</Button><Button onClick={exportCsv}><Download className="h-4 w-4" />Activities (CSV)</Button><Button onClick={exportPdf}><Printer className="h-4 w-4" />{PERIOD_OPTIONS.find((p) => p.value === DEFAULT_PERIOD)?.label ?? 'This period'} as PDF</Button></div>
        <p className="mt-3 text-xs leading-relaxed text-ink-3">The ZIP holds every piece of data tied to your account: profile, rank, MOS and EAS, units, memberships and roles, every activity, task, project, goal, training, award and counseling (recycle bin included), readiness figures, attachments as files, notifications, preferences, the audit trail of your record, AI usage, and email history. It arrives as one JSON file plus a CSV per dataset. Secrets never leave: no password, authenticator, or passkey material.</p>
        <p className="mt-2 text-xs leading-relaxed text-ink-3">Each record keeps its type: awards come out as awards, training as training, counselings as counselings, and the Excel workbook has a sheet for each. Import any of them back with Import records, here or in another Vantage, and each comes back as what it was. Rows with a Vantage ID update the original instead of duplicating it.</p>
      </Panel>
      <Panel title="Choose what to export" subtitle="One category, or several" className="lg:col-span-2">
        <fieldset>
          <legend className="sr-only">Categories to export</legend>
          <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {TRANSFER_CATEGORIES.map((c) => (
              <label key={c.key} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={sections.includes(c.key)} onChange={(e) => setSections((s) => (e.target.checked ? [...s, c.key] : s.filter((k) => k !== c.key)))} />
                <span className="min-w-0"><span className="block text-ink">{c.label}</span><span className="block text-2xs leading-relaxed text-ink-3">{c.hint}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Format" className="w-56"><Select value={chosenFormat} onValueChange={(v) => setFormat(v as typeof format)} options={[{ value: 'xlsx', label: 'Excel workbook, a sheet each' }, { value: 'json', label: 'Vantage file (JSON)' }, { value: 'zip', label: 'ZIP, with the files' }, { value: 'csv', label: 'CSV, one category', disabled: !csvOk }]} /></Field>
          <Button variant="primary" disabled={!sections.length} loading={exporting === 'selected'} onClick={() => download('selected', api.myExportUrl(chosenFormat, sections), `vantage-export.${chosenFormat}`)}><Download className="h-4 w-4" />Export {sections.length ? `${sections.length} ${sections.length === 1 ? 'category' : 'categories'}` : 'selected'}</Button>
        </div>
      </Panel>
      <Panel title="Import" subtitle="From a Vantage export or any spreadsheet">
        <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={() => setRecordsOpen(true)} data-tutorial="import-records"><Upload className="h-4 w-4" />Import records</Button><Button onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Activities from a CSV</Button></div>
        <p className="mt-3 text-xs leading-relaxed text-ink-3">Import records reads a Vantage export (JSON or ZIP), a CSV, or an Excel workbook, and shows what each row is, where it goes and what looks like something you already have. Nothing is written until you import, and an import can be undone.</p>
      </Panel>
      <Panel title="Recent imports" subtitle="What each one did">
        {!imports ? <Skeleton className="h-16" /> : !recent.length ? <p className="text-sm text-ink-3">No imports yet.</p> : (
          <ul className="divide-y divide-line text-sm">
            {recent.map((i) => {
              const made = Object.values(i.results?.created ?? {}).reduce((n, v) => n + v, 0);
              const changed = Object.values(i.results?.updated ?? {}).reduce((n, v) => n + v, 0);
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1"><span className="block truncate text-ink">{i.filename || 'File'}</span><span className="block text-2xs text-ink-3">{formatStamp(i.committed_at || i.created_at)} · {made} added{changed ? `, ${changed} updated` : ''}{i.results?.attachments ? `, ${i.results.attachments} files` : ''}</span></span>
                  {i.status === 'undone' ? <Badge>Undone</Badge> : <Button size="xs" variant="ghost" onClick={() => setUndoing(i)}>Undo</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Panel title="Changing teams, PCS or EAS" subtitle="What happens to your record when you move on" className="lg:col-span-2">
        <ol className="stagger grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            ['Take a copy', 'Download everything above before your last day. The ZIP opens without Vantage.'],
            ['Hand off open work', 'Close or reassign what you have claimed. Anything still claimed is released to the team when you leave it.'],
            ['Moving within the command', 'Your leader moves you between teams in one step. Roles carry over where the new team has them, and your shared entries can travel with you.'],
          ].map(([title, text], i) => (
            <li key={title} className="rounded-xl bg-surface-2/60 p-3 ring-1 ring-inset ring-line" style={{ '--i': i } as React.CSSProperties}>
              <span className="flex items-center gap-2 text-sm font-medium text-ink"><span className="fig flex h-5 w-5 items-center justify-center rounded-full bg-accent/10 text-2xs text-accent">{i + 1}</span>{title}</span>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{text}</p>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs leading-relaxed text-ink-3">When you leave a unit, entries you shared with it stay there, read-only, as the record of work done for that unit. Private entries, drafts and career plans are never shared and stay yours. When your account is deactivated at EAS, you can no longer sign in; nothing is deleted, and the instance owner can reactivate it.</p>
      </Panel>
      <Panel title="Sign out everywhere" className="lg:col-span-2"><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-ink-2">Ends this session and every other one, on every device.</p><Button variant="danger" onClick={() => signOutEverywhere()}><LogOut className="h-4 w-4" />Sign out</Button></div></Panel>
      <CsvImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <RecordImportDialog open={recordsOpen} onOpenChange={(o) => { setRecordsOpen(o); if (!o && importParam) setImportParam(''); }} />
      <ConfirmDialog open={Boolean(undoing)} onOpenChange={(o) => { if (!o) setUndoing(null); }} title="Undo this import?" body="What it added goes to the recycle bin, and what it changed is put back, except anything you have changed since. It can be undone once." confirmLabel="Undo import" onConfirm={() => undo(undoing!)} />
    </div>
  );
}
