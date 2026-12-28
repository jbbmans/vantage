import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import * as api from '@/lib/api';
import { keys, useIdentity, useSavePrefs } from '@/lib/queries';
import { focusPast } from '@/lib/utils';
import type { WelcomeMessage } from '../../../shared/api/orgs';

/** A hidden welcome message, named by its Unit Instance and when it last changed, so a changed one shows again. */
const hiddenKey = (w: WelcomeMessage) => `${w.orgId}@${w.updatedAt}`;

/**
 * What each Unit Instance the person belongs to says to its members, at the top of Today: written by its Unit Managers
 * in the Unit Manager console, shown as text with its line breaks. Hide keeps it off the person's Today on every device
 * until the Unit Instance changes it.
 */
export function Welcome() {
  const { data: identity } = useIdentity();
  const save = useSavePrefs();
  const { data } = useQuery({ queryKey: [...keys.me, 'welcome'], queryFn: () => api.myWelcome(), staleTime: 5 * 60_000, enabled: Boolean(identity) });
  const hidden = identity?.prefs?.welcomeHidden ?? [];
  const shown = (data?.messages ?? []).filter((w) => !hidden.includes(hiddenKey(w)));
  if (!shown.length) return null;
  // One kept per Unit Instance, the newest twenty at most: an older version of the same message is no longer shown anyway.
  const hide = (w: WelcomeMessage) => save.mutate({ welcomeHidden: [...hidden.filter((k) => !k.startsWith(`${w.orgId}@`)), hiddenKey(w)].slice(-20) });
  return (
    <div className="mb-6 space-y-3">
      {shown.map((w) => (
        <section key={w.orgId} aria-labelledby={`welcome-${w.orgId}`} className="card px-5 py-4" data-welcome={w.orgId}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={`welcome-${w.orgId}`} className="text-md font-semibold text-ink">From {w.orgName}</h2>
              <p className="mt-1 whitespace-pre-line break-words text-sm text-ink-2">{w.message}</p>
            </div>
            <button type="button" onClick={(e) => { focusPast(e.currentTarget.closest('section')); hide(w); }} className="shrink-0 rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label={`Hide the message from ${w.orgName}`}>
              <X className="h-4 w-4" />
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
