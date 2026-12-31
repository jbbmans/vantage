import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Field, Input } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { withSudo } from '@/components/SudoDialog';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { personName, type PlatformAccount } from '@/lib/tenancy';

/** Find an account by username, name, email or EDIPI, for naming a Lead Unit Manager or a staff member. */
export function AccountPicker({ value, onChange, label = 'Account' }: { value: PlatformAccount | null; onChange: (a: PlatformAccount | null) => void; label?: string }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const results = useQuery({ queryKey: ['admin', 'picker', debounced], queryFn: () => withSudo(() => api.platformAccounts(debounced)), enabled: debounced.length >= 2, retry: false });
  if (value) {
    return (
      <Field label={label}>
        <div className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
          <span><span className="font-medium text-ink">{personName(value)}</span> <span className="text-ink-3">@{value.username}</span></span>
          <Button size="xs" variant="ghost" onClick={() => onChange(null)}>Change</Button>
        </div>
      </Field>
    );
  }
  const found = (results.data?.accounts ?? []).filter((a) => a.active).slice(0, 8);
  return (
    <Field label={label} hint="username, name, email or EDIPI">
      <div>
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search accounts…" />
        {debounced.length >= 2 && (readFailed(results) ? <div className="mt-1"><Failed error={results.error} retry={() => results.refetch()} /></div> : (
          <ul className="mt-1 max-h-56 overflow-y-auto rounded-md border border-line">
            {results.isPending ? <li className="px-3 py-2 text-xs text-ink-3">Searching…</li>
              : !found.length ? <li className="px-3 py-2 text-xs text-ink-3">No active account matches.</li>
                : found.map((a) => (
                  <li key={a.id}>
                    <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2 focus-visible:-outline-offset-2" onClick={() => onChange(a)}>
                      <span><span className="font-medium text-ink">{personName(a)}</span> <span className="text-ink-3">@{a.username}</span></span>
                      <span className="truncate text-2xs text-ink-3">{a.organizations || 'no Unit Instance'}</span>
                    </button>
                  </li>
                ))}
          </ul>
        ))}
      </div>
    </Field>
  );
}
