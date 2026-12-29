import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { cn } from '@/lib/utils';
import type { JoinCodePeek } from '../../shared/api/org';

/**
 * The box a person types a join code into, and the question that names the unit before they join. It stands in
 * Settings, under Profile, and on Today while the person is in no unit yet. `onAsking` hears when a code is being looked
 * up or asked about and when that is over, so Today does not take the box away in the middle of it.
 */
export function JoinUnit({ className, heading = 'Join with a code', onAsking }: { className?: string; heading?: string; onAsking?: (asking: boolean) => void }) {
  const toast = useToast(); const qc = useQueryClient();
  const [code, setCode] = useState(''); const [busy, setBusy] = useState(false);
  // The unit found, with the code the question is about: the box can be typed in while that code is looked up.
  const [found, setFound] = useState<JoinCodePeek & { asked: string } | null>(null);
  const look = async () => { const asked = code; setBusy(true); onAsking?.(true); try { setFound({ ...await api.peekJoinCode(asked.trim()), asked }); } catch (e) { onAsking?.(false); toast.error(api.errorText(e)); } finally { setBusy(false); } };
  const join = async () => {
    if (!found) return;
    // Only the code that was sent is cleared: the question can be cancelled while it works, and another code typed since.
    const sent = found.asked;
    try { const r = await api.joinWithCode(sent.trim()); setCode((now) => (now === sent ? '' : now)); qc.invalidateQueries(); toast.success(`You joined ${r.unit_name}.`); } catch (e) { toast.error(api.errorText(e)); }
  };
  return (
    <form className={cn('mt-3 border-t border-line pt-3', className)} onSubmit={(e) => { e.preventDefault(); look(); }}>
      <p className="mb-1.5 text-sm font-medium text-ink">{heading}</p>
      <div className="flex gap-2"><Input aria-label="Join code" className="font-mono uppercase" autoComplete="off" spellCheck={false} maxLength={20} placeholder="ABCDE-FGHJK" value={code} onChange={(e) => setCode(e.target.value)} /><Button type="submit" loading={busy} disabled={code.trim().length < 10}>Continue</Button></div>
      <p className="mt-1 text-xs text-ink-3">Your leader gives it out at formation or in the section chat.</p>
      <ConfirmDialog open={Boolean(found)} onOpenChange={(o) => { if (!o) { setFound(null); onAsking?.(false); } }} title={`Join ${found?.unit_name}?`} body={<>{found?.note && <span className="mb-2 block text-ink">“{found.note}”</span>}Its leaders will see what you share with the unit. Private entries stay private.</>} confirmLabel="Join" danger={false} onConfirm={join} />
    </form>
  );
}
