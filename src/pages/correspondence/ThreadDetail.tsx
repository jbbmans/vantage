import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Paperclip, Send, Upload, ShieldAlert, ImageOff } from 'lucide-react';
import { Panel, Button, Textarea, Badge, Skeleton } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { DateText } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { AiAction, AiResult } from '@/components/AiPanel';
import { useThread, invalidateCorrespondence } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { emptied } from '@/lib/useAct';
import { useKept } from '@/lib/useKept';
import { cn } from '@/lib/utils';
import { documentNumber } from '../../../shared/documentName';
import { MESSAGE_TEXT_MAX, THREAD_MOVES } from '../../../shared/api/correspondence';
import { CONTACT_HIDDEN, STATES, STATE_LABEL, STATE_MEANING, STATE_TONE, type State } from './states';

const blank = () => ({ reply: '' });
const worded = (f: ReturnType<typeof blank>) => Boolean(f.reply);

export function ThreadDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const detail = useThread(id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [{ reply }, set] = useKept('thread', id ?? '', blank, worded);
  const [aiOut, setAiOut] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);

  // A later read refused, or answered that it is gone, closes the thread; any other failure leaves it as it was.
  const failed = readFailed(detail);
  const thread = failed ? undefined : detail.data?.thread;
  const state = (thread?.state || 'draft') as State;
  // The server decides who may change a thread; a reader who may not is shown it without the controls.
  const canEdit = Boolean(detail.data?.can_edit);

  const move = async (next: State) => {
    if (!thread) return;
    setBusy(true);
    try {
      await api.setThreadState(thread.id, { state: next, version: thread.version });
      invalidateCorrespondence(qc, thread.id);
      toast.success(STATE_MEANING[next]);
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); }
  };

  const importFile = async (file: File) => {
    if (!thread) return;
    setBusy(true);
    try {
      const res = await api.importEmail(file, { threadId: thread.id, unitId: thread.unit_id, visibility: thread.visibility, direction: 'inbound' });
      invalidateCorrespondence(qc, thread.id);
      toast.success(res.replayed ? 'That email is already on this thread. Nothing was duplicated.' : 'Email imported.');
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const send = async () => {
    if (!thread || !reply.trim()) return;
    setBusy(true);
    try {
      await api.addThreadMessage(thread.id, { direction: 'outbound', subject: thread.subject, body_text: reply });
      // Only what was sent is cleared: the box can be typed in while it is recorded.
      set((now) => ({ reply: emptied(reply)(now.reply) }));
      setAiOut((now) => (now === aiOut ? null : now));
      invalidateCorrespondence(qc, thread.id);
      toast.success('Message recorded. Vantage records what you sent; it does not send it for you.');
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog
      open={Boolean(id)}
      onOpenChange={(o) => { if (!o) onClose(); }}
      variant="drawer"
      title={thread?.subject || 'Thread'}
      description={thread ? STATE_MEANING[state] : undefined}
    >
      {failed ? (
        <QueryFailure error={detail.error} onRetry={() => detail.refetch()} what="This thread" denied={{ title: 'Not yours to see', description: api.errorText(detail.error) }} className="py-2" />
      ) : detail.isPending || !thread ? (
        <div className="space-y-3"><Skeleton className="h-10" /><Skeleton className="h-32" /></div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state]}</Badge>
            {thread.visibility === 'private' && <Badge>Private</Badge>}
            {detail.data?.contact && <Badge>{String(detail.data.contact.name)}</Badge>}
            {detail.data?.contact_hidden && <Badge>{CONTACT_HIDDEN}</Badge>}
          </div>

          <Panel title="Where it stands" subtitle="A reply, the knowledge you asked for, and a closed matter are three separate facts">
            <div className="space-y-3">
              <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                <Fact label="Response received" value={thread.response_at} />
                <Fact label="KSD received" value={thread.ksd_at} />
                <Fact label="Resolved" value={thread.resolved_at} />
              </dl>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  {STATES.filter((s) => THREAD_MOVES[state].includes(s)).map((s) => (
                    <Button key={s} size="xs" variant="soft" disabled={busy} onClick={() => move(s)}>{STATE_LABEL[s]}</Button>
                  ))}
                </div>
              )}
            </div>
          </Panel>

          <Panel
            title={`Messages (${detail.data?.messages.length || 0})`}
            action={canEdit && (
              <>
                <input ref={fileRef} type="file" aria-label="Choose saved email files" tabIndex={-1} aria-hidden="true" accept=".eml,message/rfc822" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); }} />
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" />Import .eml</Button>
              </>
            )}
          >
            {detail.data?.messages.length ? (
              <ul className="space-y-3">{detail.data.messages.map((m) => <Message key={String(m.id)} message={m} />)}</ul>
            ) : (
              <p className="text-sm text-ink-3">Nothing on this thread yet.{canEdit && ' Import the email you received, or record what you sent.'}</p>
            )}
          </Panel>

          {canEdit && (
            <Panel title="Record what you sent" subtitle="Vantage keeps the record; it does not send mail on your behalf">
              <div className="space-y-3">
                <Textarea rows={4} value={reply} maxLength={MESSAGE_TEXT_MAX} onChange={(e) => set({ reply: e.target.value })} placeholder="What you wrote, or the facts you want drafted into a request." />
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="primary" size="sm" loading={busy} disabled={!reply.trim()} onClick={send}><Send className="h-3.5 w-3.5" />Record message</Button>
                  <AiAction
                    workflow="writing"
                    surface="correspondence"
                    input={{ kind: 'email', source: `Subject: ${thread.subject}\n${reply}`, audience: detail.data?.contact ? `${detail.data.contact.name}${detail.data.contact.organization ? `, ${detail.data.contact.organization}` : ''}` : undefined, limit: 1200 }}
                    label="Draft this email"
                    disabled={!reply.trim()}
                    onResult={(output, meta) => setAiOut({ output, meta })}
                  />
                </div>
                {aiOut && (
                  <div className="space-y-2">
                    <AiResult output={aiOut.output} meta={aiOut.meta} primaryKey="draft" />
                    {typeof aiOut.output.draft === 'string' && (
                      <Button size="xs" variant="soft" onClick={() => set({ reply: String(aiOut.output.draft) })}>Use this draft</Button>
                    )}
                  </div>
                )}
              </div>
            </Panel>
          )}

          <Panel title={`Linked work (${detail.data?.links.length || 0})`} subtitle="One email can be about a hundred rows and is still one email">
            {detail.data?.links.length ? (
              <ul className="space-y-1.5">
                {detail.data.links.map((l) => (
                  <li key={String(l.id)} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-sm">
                    <span className="min-w-0">{documentNumber(l)
                      ? <><Link to={`/work/items/${l.work_item_id}`} className="link font-mono text-xs">{documentNumber(l)}</Link> <span className="truncate text-ink-2">{String(l.title || '')}</span></>
                      : <Link to={`/work/items/${l.work_item_id}`} className="link">{String(l.title || '')}</Link>}</span>
                    {canEdit && <Button size="xs" variant="ghost" disabled={busy} onClick={async () => {
                      setBusy(true);
                      try { await api.unlinkThreadWork(thread.id, String(l.work_item_id)); invalidateCorrespondence(qc, thread.id); }
                      catch (err) { toast.error(api.errorText(err)); }
                      finally { setBusy(false); }
                    }}>Unlink</Button>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">{canEdit ? 'Link this thread from a row in the Queue to tie it to the work it is about.' : 'No work you can open is linked to this thread.'}</p>
            )}
          </Panel>
        </div>
      )}
    </Dialog>
  );
}

const Fact = ({ label, value }: { label: string; value: string | null }) => (
  <div className="rounded-md border border-line px-3 py-2">
    <dt className="eyebrow">{label}</dt>
    <dd className="mt-0.5 text-sm text-ink">{value ? <DateText value={value} /> : <span className="text-ink-3">Not yet</span>}</dd>
  </div>
);

function Message({ message }: { message: api.ThreadMessage }) {
  const inbound = message.direction === 'inbound';
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  return (
    <li className={cn('rounded-lg border p-3', inbound ? 'border-line bg-surface-2/50' : 'border-accent/25 bg-accent-soft/25')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-ink">{inbound ? 'Received' : 'Sent'}{message.from_name || message.from_email ? ` · ${message.from_name || message.from_email}` : ''}</p>
        {message.sent_at ? <p className="text-2xs text-ink-3"><DateText value={String(message.sent_at)} /></p> : null}
      </div>
      {message.subject ? <p className="mt-1 text-sm font-medium text-ink-2">{String(message.subject)}</p> : null}
      {message.body_html
        ? <div className="prose-email mt-2 text-sm leading-relaxed text-ink-2" dangerouslySetInnerHTML={{ __html: String(message.body_html) }} />
        : message.body_text
          ? <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{message.body_text}</p>
          : <p className="mt-2 text-sm text-ink-3">{attachments.some((a) => /pkcs7-mime/i.test(a.contentType))
            ? 'This message is encrypted, or signed as one piece, so its words cannot be shown here. Read it in your mail program.'
            : 'This message has no text.'}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-2xs text-ink-3">
        {message.blocked_remote_images ? <span className="flex items-center gap-1"><ImageOff className="h-3 w-3" />Images from elsewhere were not loaded.</span> : null}
        {message.blocked_active_content ? <span className="flex items-center gap-1 text-warn"><ShieldAlert className="h-3 w-3" />Something that could run was removed.</span> : null}
        {attachments.map((a, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]"><Paperclip className="h-3 w-3 shrink-0" />{a.filename || 'Attachment'}</span>
        ))}
      </div>
    </li>
  );
}
