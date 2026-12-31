import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { invalidateRecords, useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { fileLimit, takesEvidenceKind, type AttachmentDetails, type AttachmentRow, type AttachmentsResponse, type EvidenceKind } from '../../../shared/attachments';

interface AddDraft { kind: EvidenceKind | ''; description: string; file: File | null }
interface EditDraft { id: string; kind: EvidenceKind | ''; description: string }
type FieldErrors = { kind?: string; description?: string; file?: string };

/** How many frames focus waits for what comes next to be drawn and enabled: about half a second. */
const FOCUS_FRAMES = 30;

export function useAttachmentsPanel(table: api.Store, id: string, canEdit: boolean, onChanged?: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const on = Boolean(identity?.instance.attachmentsEnabled);
  const evidence = takesEvidenceKind(table);
  const me = identity?.user.id;
  const root = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const quickInput = useRef<HTMLInputElement>(null);
  /** How many times the panel has been drawn. Focus moves on what a change drew, never on what was there before it. */
  const drawn = useRef(0);
  useLayoutEffect(() => { drawn.current += 1; });
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<AddDraft | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const [editErrors, setEditErrors] = useState<FieldErrors>({});
  const [removing, setRemoving] = useState<string | null>(null);

  // What is already attached stays readable when attachments are turned off, so the list is read either way.
  const { data: files, error, isPending, refetch } = useQuery({ queryKey: ['attachments', table, id], queryFn: () => api.attachments(table, id), enabled: Boolean(id), retry: false });

  const rows = files?.attachments ?? [];
  const allowed = files?.allowedTypes ?? [];
  // The limit as the server words it when it refuses a file: a limit under a megabyte read "8 MB" here.
  const limit = fileLimit(files?.maxBytes ?? 0);
  // Vantage can withhold attachments from one Unit Instance (ADR-0014): what is attached stays readable, nothing new is added.
  const withheld = on && files?.enabled === false;
  const full = Boolean(files) && rows.length >= (files?.maxPerRecord ?? Infinity);
  const adding = canEdit && on && Boolean(files) && !withheld && !full;
  const noun = evidence ? 'evidence' : 'files';
  // One request at a time. While one is in flight nothing else here is offered, so what comes back is about the form
  // that sent it and never closes, fills or blames another.
  const working = busy !== null;

  /**
   * After the panel changes under the keyboard, put focus where the person will act next, once it is drawn and can take
   * it: that can be a frame or more after the change, and a control stays disabled until its request has ended. Only
   * while focus is still on the control in the panel it was on, or went with it: someone who has moved on, to another
   * field here or anywhere else, keeps their place there.
   *
   * A frame can come before the panel is drawn again, on a busy machine more than now and then. What the panel showed
   * before the change says nothing about where focus belongs: the control wanted is not there yet, and what stands in
   * for it is about to go. So nothing is looked for until the panel has been drawn once more. (Before, a file attached
   * to a training with no other file to remove could leave the keyboard on the panel itself, when a frame came before
   * Add evidence was drawn again; the browser test of this panel failed that way now and then.)
   */
  const focusOn = (find: () => HTMLElement | null | undefined) => {
    const from = document.activeElement;
    const before = drawn.current;
    const attempt = (left: number) => requestAnimationFrame(() => {
      if (drawn.current === before && left > 0) { attempt(left - 1); return; }
      const active = document.activeElement;
      const panel = root.current;
      const stayed = !active || active === document.body || (active instanceof HTMLElement && Boolean(panel) && active.contains(panel))
        || (active === from && Boolean(panel?.contains(active)));
      if (!stayed) return;
      const target = find();
      if (target?.isConnected && !(target as HTMLButtonElement).disabled) {
        target.focus();
        if (document.activeElement === target) return;
      }
      if (left > 0) attempt(left - 1);
    });
    attempt(FOCUS_FRAMES);
  };
  /** When the control the keyboard was on is gone: the Add button, else a file's Remove, else the panel itself. */
  const focusHome = () => focusOn(() => addButton.current ?? root.current?.querySelector<HTMLElement>('[data-remove]') ?? root.current);
  /** A file just added shows at once, and the panel knows at once if it is now full. */
  const listed = (added: AttachmentRow) => qc.setQueryData<AttachmentsResponse>(['attachments', table, id], (d) => (d && !d.attachments.some((a) => a.id === added.id) ? { ...d, attachments: [added, ...d.attachments] } : d));
  const changed = () => {
    void qc.invalidateQueries({ queryKey: ['attachments', table, id] });
    // The lists that count a training's evidence.
    if (evidence) { void qc.invalidateQueries({ queryKey: ['records', table] }); void qc.invalidateQueries({ queryKey: ['member'] }); }
    // A duty moves on with its files (ADR-0024 §3): the lists that hold it are read again, so the next save or decision
    // is made on the duty as it stands, and whoever shows it is told.
    if (table === 'duties') invalidateRecords(qc, 'duties');
    onChanged?.();
  };
  const tooLarge = (file: File) => (files && file.size > files.maxBytes ? `Files are limited to ${limit}.` : null);
  const fromServer = (e: unknown, fallback: keyof FieldErrors): FieldErrors => (e instanceof api.ApiError && e.fieldErrors && Object.keys(e.fieldErrors).length ? e.fieldErrors as FieldErrors : { [fallback]: api.errorText(e) });

  // Any other record type: choose a file and it is attached.
  const quickAdd = async (file: File) => {
    const refused = tooLarge(file);
    if (refused || working) { if (refused) toast.error(refused); if (quickInput.current) quickInput.current.value = ''; return; }
    setBusy('add');
    try { listed(await api.uploadAttachment(table, id, file)); toast.success(`Attached ${file.name}.`); changed(); focusHome(); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(null); if (quickInput.current) quickInput.current.value = ''; }
  };

  // A training's evidence says what it is before it is kept.
  const openForm = () => { setDraft({ kind: '', description: '', file: null }); setErrors({}); focusOn(() => root.current?.querySelector<HTMLElement>('[data-add-form] button, [data-add-form] input')); };
  const closeForm = () => { setDraft(null); setErrors({}); focusOn(() => addButton.current); };
  const submit = async () => {
    if (!draft || working) return;
    const found: FieldErrors = {};
    if (!draft.kind) found.kind = 'Choose what this file is.';
    if (!draft.file) found.file = 'Choose a file.';
    else { const refused = tooLarge(draft.file); if (refused) found.file = refused; }
    setErrors(found);
    if (Object.keys(found).length || !draft.file || !draft.kind) return;
    setBusy('add');
    try {
      listed(await api.uploadAttachment(table, id, draft.file, { kind: draft.kind, description: draft.description.trim() || null }));
      toast.success(`Attached ${draft.file.name}.`);
      changed();
      setDraft(null); setErrors({});
      // The Add button, unless that file filled the record.
      focusHome();
    } catch (e) { setErrors(fromServer(e, 'file')); }
    finally { setBusy(null); }
  };

  const startEdit = (f: AttachmentRow) => { setRemoving(null); setEditErrors({}); setEditing({ id: f.id, kind: f.kind ?? '', description: f.description ?? '' }); focusOn(() => root.current?.querySelector<HTMLElement>('[data-edit-form] button, [data-edit-form] input')); };
  const closeEdit = (fileId: string) => { setEditing(null); setEditErrors({}); focusOn(() => root.current?.querySelector<HTMLElement>(`[data-edit="${CSS.escape(fileId)}"]`)); };
  const saveEdit = async () => {
    if (!editing || working) return;
    // A type is sent only once one is chosen: a file that arrived without one keeps its description correctable.
    const details: AttachmentDetails = { description: editing.description.trim() || null, ...(evidence && editing.kind ? { kind: editing.kind } : {}) };
    setBusy(editing.id);
    try {
      const saved = await api.updateAttachment(table, id, editing.id, details);
      // What was saved shows at once, not when the list has been read again.
      qc.setQueryData<AttachmentsResponse>(['attachments', table, id], (d) => (d ? { ...d, attachments: d.attachments.map((a) => (a.id === saved.id ? { ...a, ...saved } : a)) } : d));
      toast.success('Details saved.'); changed(); closeEdit(editing.id);
    } catch (e) { setEditErrors(fromServer(e, 'description')); }
    finally { setBusy(null); }
  };

  // Removing asks first. Keep takes the place Remove had, at every width, and takes focus: a second click or tap, or a
  // stray Enter, keeps the file. (Both buttons are one width and their group stays at the row's right edge.)
  const askRemove = (fileId: string) => { setEditing(null); setRemoving(fileId); focusOn(() => root.current?.querySelector<HTMLElement>('[data-keep]')); };
  const keep = (fileId: string) => { setRemoving(null); focusOn(() => root.current?.querySelector<HTMLElement>(`[data-remove="${CSS.escape(fileId)}"]`)); };
  const remove = async (f: AttachmentRow) => {
    if (working) return;
    setBusy(f.id);
    try {
      await api.deleteAttachment(table, id, f.id);
      toast.success(`Removed ${f.original_name}.`);
      setRemoving(null);
      qc.setQueryData<AttachmentsResponse>(['attachments', table, id], (d) => (d ? { ...d, attachments: d.attachments.filter((a) => a.id !== f.id) } : d));
      changed();
      focusHome();
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(null); }
  };

  return {
    on, evidence, me, root, addButton, quickInput, busy, draft, setDraft, errors, setErrors, editing, setEditing, editErrors, removing, files, error, refetch, isPending,
    rows, allowed, limit, withheld, full, adding, noun, working, quickAdd, openForm, closeForm, submit, startEdit, closeEdit, saveEdit, askRemove, keep, remove,
  };
}
