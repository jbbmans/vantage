import { Paperclip } from 'lucide-react';
import { Panel, Button, Field, Input, Select, Badge, Skeleton } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import * as api from '@/lib/api';
import { formatStamp } from '@/lib/utils';
import { readFailed } from '@/lib/loadState';
import {
  ATTACHMENT_EXTENSIONS, ATTACHMENT_LIMITS, ATTACHMENT_TYPE_NAMES, EVIDENCE_KINDS, EVIDENCE_KIND_LABELS, SCAN_STATUS_LABELS, formatFileSize,
  type EvidenceKind, type ScanStatus,
} from '../../shared/attachments';
import { useAttachmentsPanel } from './attachments/useAttachmentsPanel';

const KIND_OPTIONS = EVIDENCE_KINDS.map((k) => ({ value: k, label: EVIDENCE_KIND_LABELS[k] }));
export const FILE_INPUT = 'block w-full min-w-0 text-sm text-ink-2 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-surface-3 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-ink';

export function ScanBadge({ status }: { status: ScanStatus | undefined }) {
  if (!status || status === 'clean') return null;
  return <Badge tone={status === 'skipped' ? 'warn' : 'neutral'}>{SCAN_STATUS_LABELS[status]}</Badge>;
}

/** "PDF, JPEG, PNG, TXT or CSV": the file types this service takes, as a sentence reads them. */
export function typeList(allowed: string[]): string {
  const names = allowed.map((t) => ATTACHMENT_TYPE_NAMES[t]).filter(Boolean);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0] || '';
}
/** What a file chooser offers: each allowed type and its extensions, since a browser does not always know a CSV's type. */
export const acceptFor = (allowed: string[]) => allowed.flatMap((t) => [t, ...(ATTACHMENT_EXTENSIONS[t] || []).map((e) => `.${e}`)]).join(',');


/**
 * A file's actions, and the question that takes their place before a removal. Both take the same room at the row's
 * right, so the row wraps the same way in both states and Keep lands where Remove was at every width.
 */
const ACTIONS = 'ml-auto flex min-w-[min(17rem,100%)] shrink-0 items-center justify-end gap-1';


/**
 * The files on a record. On a training they are its evidence (ADR-0025): each says what it is (a certificate, a
 * transcript, a completion or qualification document, a roster) and what it shows. Whoever may read the record opens
 * them; whoever may edit it adds, describes and removes them. The server decides all of it again: this only offers what
 * it will accept.
 */
export function Attachments(props: {
  table: api.Store; id: string; canEdit: boolean;
  /** Called after a file is added, described or removed. A duty moves on with its files, so its page reads it again. */
  onChanged?: () => void;
}) {
  // One panel per record: a form or a confirmation left open never carries over to the next record shown in its place.
  return <AttachmentsPanel key={`${props.table}:${props.id}`} {...props} />;
}

function AttachmentsPanel({ table, id, canEdit, onChanged }: { table: api.Store; id: string; canEdit: boolean; onChanged?: () => void }) {
  const {
    on, evidence, me, root, addButton, quickInput, busy, draft, setDraft, errors, setErrors, editing, setEditing, editErrors, removing, files, error, refetch, isPending,
    rows, allowed, maxMb, withheld, full, adding, noun, working, quickAdd, openForm, closeForm, submit, startEdit, closeEdit, saveEdit, askRemove, keep, remove,
  } = useAttachmentsPanel(table, id, canEdit, onChanged);

  const subtitle = withheld ? 'turned off for this Unit Instance' : !on ? 'turned off on Vantage'
    : evidence ? 'Certificates, transcripts, completion and qualification documents, and rosters' : 'Kept in Vantage, never sent anywhere else';
  const empty = !on ? (evidence ? 'No evidence on file. Attachments are turned off on Vantage.' : 'Use evidence links instead.')
    : withheld ? `No ${noun}. Vantage has turned attachments off for this Unit Instance${evidence ? '.' : '; use evidence links instead.'}`
      : evidence ? (canEdit ? `No evidence yet. Add the certificate, the transcript, the completion or qualification document, or the roster. ${typeList(allowed)}, up to ${maxMb} MB each.` : 'No evidence on file.')
        : `No files yet.${canEdit ? ` Attach the sheet, the signed copy, or the screenshot. Up to ${maxMb} MB each.` : ''}`;

  return (
    <Panel
      title={evidence ? 'Evidence' : 'Files'}
      subtitle={subtitle}
      action={adding && !draft
        ? evidence
          ? <Button ref={addButton} size="sm" disabled={working} onClick={openForm}><Paperclip className="h-3.5 w-3.5" />Add evidence</Button>
          : <Button ref={addButton} size="sm" loading={busy === 'add'} disabled={working} onClick={() => quickInput.current?.click()}><Paperclip className="h-3.5 w-3.5" />Add</Button>
        : undefined}
    >
      <div ref={root} role="group" aria-label={evidence ? 'Evidence' : 'Files'} tabIndex={-1}>
        {!evidence && <input ref={quickInput} type="file" className="sr-only" aria-hidden="true" tabIndex={-1} accept={acceptFor(allowed) || undefined}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void quickAdd(f); }} />}

        {draft && (
          <div data-add-form role="group" aria-label="Add evidence" className="mb-4 rounded-md border border-line bg-surface-2 p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="What it is" required error={errors.kind}>
                <Select value={draft.kind} onValueChange={(v) => { setDraft({ ...draft, kind: v as EvidenceKind }); setErrors({ ...errors, kind: undefined }); }} options={KIND_OPTIONS} placeholder="Choose a type" />
              </Field>
              <Field label="File" required hint={`${typeList(allowed)}, up to ${maxMb} MB`} error={errors.file}>
                <input type="file" className={FILE_INPUT} accept={acceptFor(allowed) || undefined}
                  onChange={(e) => { setDraft({ ...draft, file: e.target.files?.[0] ?? null }); setErrors({ ...errors, file: undefined }); }} />
              </Field>
              <Field label="Description" hint="optional: what it shows, in a line" error={errors.description} className="sm:col-span-2">
                <Input value={draft.description} maxLength={ATTACHMENT_LIMITS.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }} placeholder="Signed by the course director, class 3-26" />
              </Field>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button variant="ghost" disabled={working} onClick={closeForm}>Cancel</Button>
              <Button variant="primary" loading={busy === 'add'} disabled={working} onClick={() => void submit()}>Attach</Button>
            </div>
          </div>
        )}

        {readFailed({ data: files, error }) ? <PartFailed error={error} what="These files" retry={() => refetch()} />
          : isPending ? <Skeleton className="h-10" />
            : !rows.length ? (draft ? null : <p className="text-sm text-ink-3">{empty}</p>)
              : (
                <ul className="divide-y divide-line">
                  {rows.map((f) => {
                    const mine = f.uploaded_by === me;
                    const facts = [ATTACHMENT_TYPE_NAMES[f.mime_type] || f.mime_type, formatFileSize(f.size_bytes), `added${mine ? ' by you' : f.uploader_name ? ` by ${f.uploader_name}` : ''} ${formatStamp(f.created_at)}`];
                    const confirming = removing === f.id;
                    return (
                      <li key={f.id} className="py-2.5 first:pt-0 last:pb-0">
                        {editing?.id === f.id ? (
                          <div data-edit-form role="group" aria-label={`Details of ${f.original_name}`} className="rounded-md border border-line bg-surface-2 p-3">
                            <p className="mb-2 truncate text-sm font-medium text-ink">{f.original_name}</p>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              {evidence && <Field label="What it is" error={editErrors.kind}>
                                <Select value={editing.kind} onValueChange={(v) => setEditing({ ...editing, kind: v as EvidenceKind })} options={KIND_OPTIONS} placeholder="Choose a type" />
                              </Field>}
                              <Field label="Description" hint="optional: what it shows, in a line" error={editErrors.description} className={evidence ? undefined : 'sm:col-span-2'}>
                                <Input value={editing.description} maxLength={ATTACHMENT_LIMITS.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void saveEdit(); } }} />
                              </Field>
                            </div>
                            <div className="mt-3 flex justify-end gap-2">
                              <Button size="sm" variant="ghost" disabled={working} onClick={() => closeEdit(f.id)}>Cancel</Button>
                              <Button size="sm" variant="primary" loading={busy === f.id} disabled={working} onClick={() => void saveEdit()}>Save details</Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                            <div className="min-w-0 flex-1 basis-56">
                              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                {evidence && (f.kind ? <Badge tone="accent">{EVIDENCE_KIND_LABELS[f.kind]}</Badge> : <Badge tone="warn">Type not set</Badge>)}
                                <a href={api.attachmentUrl(table, id, f.id)} className="link min-w-0 text-sm [overflow-wrap:anywhere]">{f.original_name}</a>
                                <ScanBadge status={f.scan_status} />
                              </div>
                              {f.description && <p className="mt-1 text-sm text-ink-2 [overflow-wrap:anywhere]">{f.description}</p>}
                              <p className="mt-1 text-2xs text-ink-3">{facts.filter(Boolean).join(' · ')}</p>
                            </div>
                            {canEdit && (confirming ? (
                              <div className={ACTIONS} role="group" aria-label={`Remove ${f.original_name}?`}>
                                <span className="text-xs text-ink-2">Remove this file?</span>
                                <Button size="xs" variant="danger" loading={busy === f.id} disabled={working} aria-label={`Yes, remove ${f.original_name}`} onClick={() => void remove(f)}>Yes, remove</Button>
                                <Button size="xs" variant="ghost" className="min-w-16" data-keep disabled={working} aria-label={`Keep ${f.original_name}`} onClick={() => keep(f.id)}>Keep</Button>
                              </div>
                            ) : (
                              <div className={ACTIONS}>
                                <Button size="xs" variant="ghost" data-edit={f.id} disabled={working} aria-label={`Edit details of ${f.original_name}`} onClick={() => startEdit(f)}>Edit details</Button>
                                <Button size="xs" variant="ghost" className="min-w-16" data-remove={f.id} disabled={working} aria-label={`Remove ${f.original_name}`} onClick={() => askRemove(f.id)}>Remove</Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

        {canEdit && on && !withheld && full && <p className="mt-3 text-2xs text-ink-3">This record holds the most files it can ({files?.maxPerRecord}). Remove one to add another.</p>}
        {rows.length > 0 && !on && <p className="mt-3 text-2xs text-ink-3">Attachments are turned off on Vantage. What is here stays readable.</p>}
        {rows.length > 0 && withheld && <p className="mt-3 text-2xs text-ink-3">Vantage has turned attachments off for this Unit Instance. What is here stays readable.</p>}
      </div>
    </Panel>
  );
}
