import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { Button, Field, Select, Panel, Switch, Skeleton } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import { useIdentity, usePrefs, useSavePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { zoneLabel } from '@/lib/zoneLabel';
import { GROUP_HINTS, GROUP_LABELS, NOTICE_GROUPS, isMutableGroup, type MutableGroup } from '../../../shared/notifications';

/**
 * What this person is told (ADR-0031): every group of notices, in the order the Notifications page lists them. Only
 * Discussion, Work updates and Announcements can be turned off; the rest are what they are asked to do or must know, and
 * always arrive. The weekly digest, an email a person may turn on, follows under its own heading.
 */
export function NotificationsTab() {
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
  const prefs = usePrefs(); const toast = useToast(); const save = useSavePrefs({ onRefused: (e) => toast.error(api.errorText(e)) });
  const muted = (prefs.notifications?.muted ?? []).filter(isMutableGroup);
  const turn = (group: MutableGroup, on: boolean) => {
    const next = on ? muted.filter((g) => g !== group) : [...new Set([...muted, group])];
    save.mutate({ notifications: { muted: next } }, {
      onSuccess: () => toast.success(on ? `${GROUP_LABELS[group]} turned on.` : `${GROUP_LABELS[group]} turned off.`),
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
  const { data: identity } = useIdentity(); const prefs = usePrefs(); const toast = useToast(); const save = useSavePrefs({ onRefused: (e) => toast.error(api.errorText(e)) });
  const digest = prefs.digest || { enabled: false, weekday: 1, hour: 6 };
  const { data: preview, isPending, error, refetch } = useQuery({ queryKey: ['digest-preview'], queryFn: api.digestPreview });
  const [sending, setSending] = useState(false);
  // The hour is read on the zone they chose, else the unit's (server/lib/zone.ts); an email has no device to ask.
  const chosen = identity!.user.timezone;
  const zone = chosen ? `in your time zone (${zoneLabel(chosen)})` : `in the unit’s time zone (${zoneLabel(identity!.instance.timezone)})`;
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Weekly email" subtitle={identity!.instance.emailEnabled ? 'what you logged, what is overdue, what is closing' : 'email is off on Vantage right now'}>
        <Switch checked={digest.enabled} onChange={(v) => save.mutate({ digest: { ...digest, enabled: v } })} label="Send me a weekly digest" description={identity!.user.email ? `To ${identity!.user.email}` : 'Add an email in Profile first.'} disabled={!identity!.instance.emailEnabled || !identity!.user.email} />
        <div className="mt-3 grid grid-cols-2 items-end gap-3"><Field label="Day"><Select value={String(digest.weekday)} onValueChange={(v) => save.mutate({ digest: { ...digest, weekday: Number(v) } })} options={days.map((d, i) => ({ value: String(i), label: d }))} /></Field><Field label="Hour" hint={zone}><Select value={String(digest.hour)} onValueChange={(v) => save.mutate({ digest: { ...digest, hour: Number(v) } })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} /></Field></div>
        <Button className="mt-3" onClick={async () => { setSending(true); try { await api.digestSendNow(); toast.success('Digest sent.'); } catch (e) { toast.error(api.errorText(e)); } finally { setSending(false); } }} loading={sending} disabled={!identity!.instance.emailEnabled || !identity!.user.email}><Mail className="h-4 w-4" />Send one now</Button>
      </Panel>
      <Panel title="Preview" subtitle={preview?.subject}>{isPending ? <Skeleton className="h-40" /> : readFailed({ data: preview, error }) ? <QueryFailure error={error} onRetry={() => refetch()} what="The preview" className="py-2" /> : <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-ink-2">{preview?.text}</pre>}</Panel>
    </div>
  );
}
