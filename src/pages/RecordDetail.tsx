import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Paperclip, Trash2, RotateCcw, ExternalLink, Lock, Users, Pencil, Sparkles, CopyPlus, ArrowRightLeft } from 'lucide-react';
import { Button, Badge, Panel, EmptyState, Skeleton, Segmented, Tooltip } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import RecordDialog from '@/components/RecordDialog';
import { ActivityFields, toActivityDraft, type ActivityDraft } from '@/components/ActivityForm';
import { AiAction, AiResult } from '@/components/AiPanel';
import { DescriptionList, StatusBadge, CategoryDot } from '@/components/common';
import { TimeframeText, timeframeCheck } from '@/components/Timeframe';
import { Discussion } from '@/components/Comments';
import { ScanBadge } from '@/components/Attachments';
import MoveRecordDialog, { entryHref, type MovedEntry } from '@/components/MoveRecordDialog';
import RecordLineage from '@/components/RecordLineage';
import DownloadMenu, { recordDownloads } from '@/components/DownloadMenu';
import { can, keys, useDeleteRecord, useIdentity, useRestoreRecord, useTrack, unitName, useOrg, useMetrics } from '@/lib/queries';
import { PERMISSIONS } from '../../shared/permissions';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { useForgetVisit, useRememberVisit } from '@/lib/recent';
import { composeBullet, STRENGTH_MAX, STRENGTH_TOOLTIP, type BulletStyle } from '../../shared/bullets';
import { coachEntry } from '../../shared/writer/coach';
import { spellOut } from '../../shared/writer/realize';
import { formatDollarsExact, formatNumber } from '../../shared/metrics';
import { valueType } from '../../shared/constants';
import { mapAreaToTrack, trackMeta } from '../../shared/evaluationTracks';
import { isDrawnFromWork } from '../../shared/recordKinds';
import { copyToClipboard, cn, formatStamp } from '@/lib/utils';

export default function RecordDetail() {
  const cfg = useMetrics();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const track = useTrack();
  const { data: identity } = useIdentity();
  const { data: org } = useOrg();
  // Once this entry moves to another record type (or a move of it is undone) it no longer lives here: the page stops
  // asking for it while it goes to where it is now, rather than fetching it again and flashing "not available".
  const [movedAway, setMovedAway] = useState<string | null>(null);
  const gone = movedAway === id;
  const { data: a, isPending, error } = useQuery({ queryKey: keys.record('activities', id), queryFn: () => api.getRecord('activities', id), retry: false, enabled: !gone });
  const { data: files, isPending: filesPending, error: filesError, refetch: refetchFiles } = useQuery({ queryKey: ['attachments', 'activities', id], queryFn: () => api.attachments('activities', id), enabled: Boolean(a) && Boolean(identity?.instance.attachmentsEnabled) });
  // Withheld from this record's Unit Instance (ADR-0014): files attached stay readable; nothing new is added.
  const filesWithheld = Boolean(identity?.instance.attachmentsEnabled) && files?.enabled === false;
  const remove = useDeleteRecord('activities');
  useRememberVisit(identity?.user.id, a && !a.deleted_at ? { to: `/records/${id}`, title: a.title, kind: 'entry' } : null);
  useForgetVisit(identity?.user.id, `/records/${id}`, error, gone || Boolean(a?.deleted_at));
  const restore = useRestoreRecord('activities');
  const [style, setStyle] = useState<BulletStyle>(track === 'fitrep' ? 'fitrep' : 'jepes');
  const [editing, setEditing] = useState<ActivityDraft | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [moving, setMoving] = useState(false);
  const [aiOut, setAiOut] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setStyle(track === 'fitrep' ? 'fitrep' : 'jepes'); }, [track]);
  useEffect(() => { if (a?.title) document.title = `${a.title} · Vantage`; }, [a?.title]);

  const bullet = useMemo(() => (a ? composeBullet(a, { style, includeDate: style !== 'resume', metrics: cfg }) : ''), [a, style, cfg]);
  // The writer's notes for this entry, read for the style shown (the résumé is the JEPES sentence spelled out): the
  // same coaching Quick Log and the narrative reviewer give, and the badge counts from the same reading.
  const coach = useMemo(() => (a ? coachEntry(a, style === 'fitrep' ? 'fitrep' : 'jepes', cfg) : null), [a, style, cfg]);
  const gaps = useMemo(() => {
    const missing = new Set(coach?.strength.missing || []);
    return [
      ...(coach?.held ? [coach.held] : []), ...(coach?.notes || []).map((n) => n.message),
      ...(missing.has('measured') && !missing.has('outcome') ? ['Outcome has no measure'] : []),
      ...(missing.has('area') ? ['Untagged: no evaluation area'] : []),
    ];
  }, [coach]);
  const score = coach?.strength.points ?? 0;
  const mine = a?.user_id === identity?.user.id;
  const canEdit = a ? (mine ? !a.frozen_at : can(identity, PERMISSIONS.MANAGE_RECORDS, a.unit_id)) : false;
  // Only its owner moves an entry to another record type; one drawn from a financial case stays tied to it (ADR-0015).
  const canMove = Boolean(a && mine && !a.deleted_at && !a.frozen_at && !isDrawnFromWork(a.fingerprint));

  if (isPending) return <div className="page space-y-3"><Skeleton className="h-8 w-40" /><Skeleton className="h-40" /><Skeleton className="h-64" /></div>;
  if (readFailed({ data: a, error }) || !a) return <div className="page"><div className="card"><EmptyState title="That entry is not available" description={api.errorText(error) || 'It may have been deleted, or it is private to another Marine.'} action={<Button onClick={() => navigate('/records')}>Back to records</Button>} /></div></div>;

  const upload = async (file: File) => {
    setUploading(true);
    try { await api.uploadAttachment('activities', id, file); toast.success(`Attached ${file.name}.`); refetchFiles(); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setUploading(false); if (fileInput.current) fileInput.current.value = ''; }
  };
  const copy = async () => { if (await copyToClipboard(bullet)) toast.success('Bullet copied.'); else toast.error('Could not copy.'); };
  const dollarType = valueType(a.dollar_type, cfg);
  const goTo = (entry: MovedEntry) => { if (entry.table !== 'activities' || entry.id !== id) setMovedAway(id); navigate(entryHref(entry.table, entry.id)); };

  return (
    <div className="page page-narrow">
      <Link to="/record/activities" className="mb-3 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />All records</Link>
      {a.deleted_at && <div className="mb-4 flex items-center gap-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink"><span className="flex-1">This entry is in the recycle bin. It is excluded from reports and will be purged after 30 days.</span><Button size="sm" onClick={() => restore.mutateAsync(id).then(() => toast.success('Restored.')).catch((e) => toast.error(api.errorText(e)))}><RotateCcw className="h-4 w-4" />Restore</Button></div>}
      {a.frozen_at && <div className="mb-4 rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2">This entry was frozen when the unit membership ended. It stays on your record but cannot be edited.</div>}
      <RecordLineage store="activities" id={id} onUndone={goTo} className="mb-4" />
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-3"><span className="flex items-center gap-1.5"><CategoryDot category={a.category} />{a.category || 'Uncategorized'}</span><span>·</span><TimeframeText table="activities" row={a} /><span>·</span><span className="flex items-center gap-1">{a.visibility === 'unit' ? <Users className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}{a.visibility === 'unit' ? `Shared with ${unitName(identity, a.unit_id, org)}` : 'Only you'}</span></p>
          <h1 className="page-title text-xl sm:text-2xl">{a.title}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {mine && !a.deleted_at && <Button variant="ghost" onClick={() => window.dispatchEvent(new CustomEvent('vantage:open-quick-log', { detail: a.title }))} title="Opens Quick Log with this entry's words, ready to change"><CopyPlus className="h-4 w-4" />Log another like this</Button>}
          {canMove && <Button onClick={() => setMoving(true)} title="Move it to Awards or Training if that is what it really is"><ArrowRightLeft className="h-4 w-4" />Move to…</Button>}
          {canEdit && !a.deleted_at && <Button onClick={() => setEditing(toActivityDraft(a))}><Pencil className="h-4 w-4" />Edit</Button>}
          {canEdit && !a.deleted_at && <Button variant="danger" onClick={() => setConfirm(true)}><Trash2 className="h-4 w-4" />Delete</Button>}
          <DownloadMenu choices={recordDownloads('activities', id, Boolean(files?.attachments?.length))} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Panel title="As a bullet" subtitle="How this reads in a package" action={<><Segmented size="sm" label="Bullet style" value={style} onChange={setStyle} options={[{ value: 'jepes', label: 'JEPES' }, { value: 'fitrep', label: 'FITREP' }, { value: 'resume', label: 'Résumé' }]} /><Button size="sm" variant="ghost" onClick={copy}><Copy className="h-3.5 w-3.5" />Copy</Button></>}>
            <p className="rounded-md border border-line bg-surface-2 px-3 py-2.5 font-mono text-sm leading-relaxed text-ink">{bullet}</p>
            {style === 'fitrep' && spellOut([bullet])[0] !== bullet && <p className="mt-2 text-xs text-ink-3">Expanded: {spellOut([bullet])[0]}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Tooltip content={STRENGTH_TOOLTIP}><span className={cn('fig rounded-full border px-2 py-0.5 text-xs font-semibold', score >= STRENGTH_MAX ? 'border-good/40 text-good' : score >= 3 ? 'border-line text-ink-2' : 'border-warn/40 text-warn')}>Strength {score}/{STRENGTH_MAX}</span></Tooltip>
              {gaps.map((g) => {
                const label = g[0].toUpperCase() + g.slice(1);
                return canEdit && !a.deleted_at
                  ? <button key={g} type="button" className="rounded-full" onClick={() => setEditing(toActivityDraft(a))} title="Add it in Edit"><Badge tone="warn" className="cursor-pointer transition-[filter] hover:brightness-95">{label}</Badge></button>
                  : <Badge key={g} tone="warn">{label}</Badge>;
              })}
              {gaps.length === 0 && score >= STRENGTH_MAX && <span className="text-xs text-good">Complete. This one survives the cut.</span>}
            </div>
          </Panel>

          <Panel title="Details">
            <DescriptionList items={[
              ['Result', a.result], ['Quantity', a.quantity != null ? `${formatNumber(a.quantity)} ${a.unit_label || ''}` : null],
              ['Transaction value', a.dollar_amount != null ? `${formatDollarsExact(a.dollar_amount)}${dollarType ? ` · ${dollarType.label}` : ''}` : null],
              [trackMeta(track).areaLabel, mapAreaToTrack(a.eval_area, track) === 'Unassigned' ? <span className="text-warn">Untagged</span> : mapAreaToTrack(a.eval_area, track)], ['Organization', a.organization], ['System', a.system], ['Status', <StatusBadge value={a.status} />],
              ['Notes', a.notes ? <span className="whitespace-pre-wrap">{a.notes}</span> : null],
            ]} />
            {(a.evidence_links || []).length > 0 && <div className="mt-4"><p className="eyebrow mb-1.5">Evidence</p><ul className="space-y-1">{a.evidence_links.map((l, i) => <li key={i} className="text-sm">{l.url ? <a href={l.url} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">{l.label || l.url}<ExternalLink className="h-3 w-3" /></a> : <span className="text-ink-2">{l.label}</span>}</li>)}</ul></div>}
            <p className="mt-4 text-2xs text-ink-3">Created {formatStamp(a.created_at)} · updated {formatStamp(a.updated_at)} · version {a.version}{a.imported ? ` · imported ${formatStamp(a.imported.at)}${a.imported.filename ? ` from ${a.imported.filename}` : ''}${a.imported.author ? `, written by ${a.imported.author}` : ''}` : ''}</p>
          </Panel>

          {identity?.instance.aiEnabled && mine && (
            <Panel title="Improve the wording" subtitle="AI drafts a stronger bullet from your facts; nothing is saved automatically" action={<AiAction workflow="writing" input={{ kind: 'evaluation_bullet', source: `Title: ${a.title}\nDate: ${a.date}\nQuantity: ${a.quantity ?? ''} ${a.unit_label || ''}\nValue: ${a.dollar_amount ?? ''} ${a.dollar_type || ''}\nResult: ${a.result || ''}\nOrganization: ${a.organization || ''}\nSystem: ${a.system || ''}\nNotes: ${a.notes || ''}`, limit: 400 }} label="Draft with AI" onResult={(output, meta) => setAiOut({ output, meta })} />}>
              {aiOut ? <AiResult output={aiOut.output} meta={aiOut.meta} /> : <p className="flex items-center gap-2 text-sm text-ink-3"><Sparkles className="h-4 w-4" />Uses only the fields on this page.</p>}
            </Panel>
          )}
        </div>

        <div className="space-y-4">
          <Panel title="Attachments" subtitle={filesWithheld ? 'turned off for this Unit Instance' : identity?.instance.attachmentsEnabled ? 'PDFs and images, kept in Vantage' : 'turned off on Vantage'} action={canEdit && identity?.instance.attachmentsEnabled && !filesWithheld && !a.deleted_at ? <Button size="sm" loading={uploading} onClick={() => fileInput.current?.click()}><Paperclip className="h-3.5 w-3.5" />Add</Button> : undefined}>
            <input ref={fileInput} type="file" className="sr-only" aria-label="Attach a file" tabIndex={-1} accept={(files?.allowedTypes || []).join(',')} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
            {!identity?.instance.attachmentsEnabled ? <p className="text-sm text-ink-3">Use evidence links instead.</p> : filesPending ? <Skeleton className="h-8" /> : readFailed({ data: files, error: filesError }) ? <QueryFailure error={filesError} onRetry={() => refetchFiles()} what="Attachments" className="py-2" /> : !files?.attachments?.length ? <p className="text-sm text-ink-3">{filesWithheld ? 'No files. Vantage has turned attachments off for this Unit Instance; use evidence links instead.' : `No files yet. Attach the LOA, the screenshot, or the signed sheet. Max ${Math.round((files?.maxBytes || 0) / 1_048_576) || 8} MB each.`}</p> : (
              <ul className="space-y-1.5">{files.attachments.map((f) => (
                <li key={f.id} className="flex items-center gap-2 text-sm"><a href={api.attachmentUrl('activities', id, f.id)} className="link min-w-0 flex-1 truncate">{f.original_name}</a><ScanBadge status={f.scan_status} /><span className="fig text-2xs text-ink-3">{Math.max(1, Math.round(f.size_bytes / 1024))} KB</span>{canEdit && <button type="button" className="text-ink-3 hover:text-bad" aria-label={`Remove ${f.original_name}`} onClick={async () => { try { await api.deleteAttachment('activities', id, f.id); refetchFiles(); } catch (e) { toast.error(api.errorText(e)); } }}>×</button>}</li>
              ))}</ul>
            )}
          </Panel>
          <Panel title="Where it counts">
            <ul className="space-y-1.5 text-sm text-ink-2">
              <li>Included in <Link to="/reports" className="link">{trackMeta(track).inputName}</Link> for {a.date ? a.date.slice(0, 4) : 'its'} period.</li>
              {a.dollar_amount != null && <li>{dollarType?.summable === false ? 'Reviewed dollars are tracked separately from headline totals.' : 'Counts toward headline dollar totals.'}</li>}
              {a.visibility === 'unit' ? <li>Visible on the unit dashboard for {unitName(identity, a.unit_id, org)}.</li> : <li>Never visible to leaders or the unit.</li>}
            </ul>
          </Panel>
        </div>
      </div>

      <Discussion host={{ kind: 'record', table: 'activities', id }} canModerate={can(identity, PERMISSIONS.MANAGE_RECORDS, a.unit_id)} />

      <RecordDialog<ActivityDraft> store="activities" open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} initial={editing} title="Edit activity" noun="Activity" size="lg" fields={(draft, set, errors) => <ActivityFields draft={draft} set={set} errors={errors} />} validate={(d) => (!d.title.trim() ? 'A title is required.' : timeframeCheck('activities', d))} onSaved={() => qc.invalidateQueries({ queryKey: keys.record('activities', id) })} />
      <MoveRecordDialog store="activities" row={canMove ? a : null} open={moving} onOpenChange={setMoving} onMoved={goTo} onUndone={goTo} />
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Delete this entry?" body="It moves to the recycle bin for 30 days and can be restored from this page." onConfirm={async () => { try { await remove.mutateAsync(id); toast.success('Entry deleted.', { label: 'Undo', onClick: () => restore.mutateAsync(id).then(() => { toast.success('Entry restored.'); navigate(`/records/${id}`); }).catch((e) => toast.error(api.errorText(e))) }); navigate('/records'); } catch (e) { toast.error(api.errorText(e)); } }} />
    </div>
  );
}
