// The Career pages' lists and totals, their forms, the record a link opens, and their handlers.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { useResumeDraft } from '@/components/FormDrafts';
import { counselingDraft, type CounselingDraft } from '@/components/Counseling';
import { useEdipiGate } from '@/components/EdipiOnFile';
import { entryHref, type MovedEntry } from '@/components/MoveRecordDialog';
import { useParam } from '@/components/common';
import { failureOf } from '@/components/QueryFailure';
import { usePagedRows } from '@/components/PagedList';
import { can, keys, useDeleteRecord, useRecordListSummary, useRecordPages, useRestoreRecord, useIdentity, usePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import { formatNumber } from '../../../shared/metrics';
import { PERMISSIONS } from '../../../shared/permissions';
import type { Award, Counseling, Training } from '../../../shared/types';
import type { CareerListFilters, CareerTable } from '../../../shared/recordLists';
import { usePlace } from '@/lib/place';
import type { CareerSection } from '../Career';
import { emptyAward, emptyTraining, type AwardDraft, type TrainingDraft } from './drafts';
import { recordedByOther, rowFocus } from './common';

/** Each section's list, the record a link opens there, and the address of the section a record of a list lives on. */
const TABLE_OF: Partial<Record<CareerSection, CareerTable>> = { training: 'trainings', awards: 'awards', counseling: 'counselings' };
const KIND_OF = { trainings: 'training', awards: 'award', counselings: 'counseling' } as const;
const PATH_OF: Record<CareerTable, string> = { trainings: 'training', awards: 'awards', counselings: 'counseling' };
/** Where a link's record is looked for when the open list does not hold it: its own section first, then in this order. */
const LOOKUP: CareerTable[] = ['counselings', 'awards', 'trainings'];
/** The lists and their totals are of every record the reader may read: no filter. */
const ALL: CareerListFilters = {};

export function useCareerPage(section: CareerSection) {
  const place = usePlace();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const prefs = usePrefs();
  const tab = section;
  const [openId, setOpenId] = useParam('open');
  // Only the open section's list is read, a page at a time (ADR-0032 §1); the plan reads none. The tiles are what each
  // list adds up on the server, of every record the reader may read: the open list's comes with its first page.
  const table = TABLE_OF[tab] ?? null;
  const trainingList = useRecordPages('trainings', ALL, tab === 'training');
  const awardList = useRecordPages('awards', ALL, tab === 'awards');
  const counselingList = useRecordPages('counselings', ALL, tab === 'counseling');
  const trainingPages = usePagedRows(trainingList, rowFocus);
  const awardPages = usePagedRows(awardList, rowFocus);
  const counselingPages = usePagedRows(counselingList, rowFocus);
  const trainings = trainingPages.rows;
  const counselings = counselingPages.rows;
  const trainingSummary = useRecordListSummary('trainings', ALL, Boolean(table) && tab !== 'training');
  const awardSummary = useRecordListSummary('awards', ALL, Boolean(table) && tab !== 'awards');
  const counselingSummary = useRecordListSummary('counselings', ALL, Boolean(table) && tab !== 'counseling');
  // Each tile reads the open list's first page or its summary alone, and while the one it reads loads it keeps the other's
  // figures when a visit to another section left them, rather than going blank on every move between sections.
  const trainingTotals = tab === 'training' ? trainingPages.first?.summary ?? trainingSummary.data : trainingSummary.data ?? trainingPages.first?.summary;
  const awardTotals = tab === 'awards' ? awardPages.first?.summary ?? awardSummary.data : awardSummary.data ?? awardPages.first?.summary;
  const counselingTotals = tab === 'counseling' ? counselingPages.first?.summary ?? counselingSummary.data : counselingSummary.data ?? counselingPages.first?.summary;
  // A tile whose read failed says so rather than loading for good: the open list's failure is said by the list, and a
  // summary's under the tiles, each with a way to try again.
  const unread = (q: { isError: boolean; data?: unknown }) => q.isError && !q.data;
  const trainingFailed = unread(tab === 'training' ? trainingList : trainingSummary);
  const awardFailed = unread(tab === 'awards' ? awardList : awardSummary);
  const counselingFailed = unread(tab === 'counseling' ? counselingList : counselingSummary);
  const failedSummaries = [
    tab !== 'training' && trainingFailed ? trainingSummary : null, tab !== 'awards' && awardFailed ? awardSummary : null, tab !== 'counseling' && counselingFailed ? counselingSummary : null,
  ].filter((q) => q !== null);
  const delTraining = useDeleteRecord('trainings'); const delAward = useDeleteRecord('awards'); const delCounseling = useDeleteRecord('counselings');
  const undoTraining = useRestoreRecord('trainings'); const undoAward = useRestoreRecord('awards'); const undoCounseling = useRestoreRecord('counselings');
  const [training, setTraining] = useState<TrainingDraft | null>(null);
  const [award, setAward] = useState<AwardDraft | null>(null);
  // The counseling form: a new one, or one being edited with the counseling as the server sent it.
  const [counseling, setCounseling] = useState<{ draft: CounselingDraft; row?: Counseling } | null>(null);
  const [amending, setAmending] = useState<Counseling | null>(null);
  const [counselingPane, setCounselingPane] = useState<'record' | 'worksheet'>('record');
  const [view, setView] = useState<any>(null);
  const [confirm, setConfirm] = useState<{ store: 'trainings' | 'awards' | 'counselings'; row: any } | null>(null);
  const [moving, setMoving] = useState<{ store: 'trainings' | 'awards'; row: Training | Award } | null>(null);
  const [citationOut, setCitationOut] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  const [importing, setImporting] = useState(false);
  const me = identity?.user.id;
  const vis = prefs.defaultVisibility || 'private';
  const unit = identity?.homeUnitId || null;
  const awardRows: Award[] = awardPages.rows;
  // A training or an award of one's own saved as a draft (ADR-0030) opens on its page from ?draft=, as the form it was saved from.
  const restoreTraining = (p: Record<string, unknown>) => ({ ...emptyTraining(vis, unit), ...p }) as TrainingDraft;
  const restoreAward = (p: Record<string, unknown>) => ({ ...emptyAward(vis, unit), ...p }) as AwardDraft;
  const resumeTraining = useResumeDraft('training', (d) => setTraining(restoreTraining(d.payload)), { enabled: tab === 'training' });
  const resumeAward = useResumeDraft('award', (d) => { setCitationOut(null); setAward(restoreAward(d.payload)); }, { enabled: tab === 'awards' });
  // A notification opens the record it is about: a counseling to acknowledge, or an award or counseling somebody commented on.
  // A move opens the entry where it now lives: an award, or a course. From the open list when it holds the record,
  // otherwise read on its own, since the list holds only the pages loaded and a notice may be about one from long ago: in
  // its own section's list first, then the others, as the page has always looked for it. The list is let finish reading
  // first, so a record just saved opens from it. Each link opens its record once: closing it is not undone by a read
  // that comes in after.
  const openList = tab === 'training' ? trainingList : tab === 'awards' ? awardList : tab === 'counseling' ? counselingList : null;
  const listed = table === 'trainings' ? trainings : table === 'awards' ? awardRows : table === 'counselings' ? counselings : [];
  const loadedRow = openId ? listed.find((r) => r.id === openId) : undefined;
  const lookup = table ? [table, ...LOOKUP.filter((t) => t !== table)] : LOOKUP;
  const lookFor = Boolean(openId) && !loadedRow && (!openList || (openList.isFetched && !openList.isFetching));
  const isMissing = (q: { isError: boolean; error: unknown }) => q.isError && failureOf(q.error) === 'missing';
  const readOpen = (t: CareerTable, enabled: boolean) => ({
    queryKey: keys.record(t, openId), queryFn: () => api.getRecord(t, openId), enabled, staleTime: 60_000, refetchOnWindowFocus: false, retry: false,
  });
  const read0 = useQuery(readOpen(lookup[0], lookFor));
  const read1 = useQuery(readOpen(lookup[1], lookFor && isMissing(read0)));
  const read2 = useQuery(readOpen(lookup[2], lookFor && isMissing(read1)));
  const reads = [read0, read1, read2];
  const readAt = reads.findIndex((q) => q.data?.id === openId);
  const foundTable: CareerTable | null = loadedRow && table ? table : readAt >= 0 ? lookup[readAt] : null;
  const foundRow = loadedRow ?? (readAt >= 0 ? reads[readAt].data : undefined);
  // The read that settles it: the first that did not find the record missing, or the last.
  const settling = reads.find((q, i) => i === reads.length - 1 || !isMissing(q))!;
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!openId) { openedFor.current = null; return; }
    if (openedFor.current === openId || !foundTable || !foundRow) return;
    openedFor.current = openId;
    setView({ kind: KIND_OF[foundTable], row: foundRow });
    // A link to a record opens it on its own page: /career/counseling?open=<id>.
    if (foundTable !== table) navigate(`/career/${PATH_OF[foundTable]}?open=${encodeURIComponent(openId)}`, { replace: true });
  }, [openId, foundTable, foundRow, table, navigate]);
  const openFailed = lookFor && !foundRow && !view && settling.isError;
  // As the server decides (canEdit in server/authz/records.ts): an award a leader recorded is never its subject's to
  // change, and its recorder may change it while it is shared with the unit they hold Counsel members in.
  const canEditRow = (r: any) => {
    if (r.frozen_at) return false;
    if (recordedByOther(r)) {
      if (r.user_id === me) return false;
      if (r.recorded_by === me && r.visibility === 'unit' && can(identity, PERMISSIONS.COUNSEL, r.unit_id)) return true;
    }
    return r.user_id === me || can(identity, PERMISSIONS.MANAGE_RECORDS, r.unit_id);
  };
  // Only its owner moves an entry to another record type, and an award a leader recorded stays an award (ADR-0015).
  const canMove = (r: { user_id: string; frozen_at: string | null; recorded_by?: string | null }) => r.user_id === me && !r.frozen_at && !recordedByOther(r);
  // After a move, or an undo, the entry lives somewhere else: open it there.
  const goTo = (entry: MovedEntry) => { setView(null); navigate(entryHref(entry.table, entry.id)); };
  const startMove = (store: 'trainings' | 'awards', row: Training | Award) => { setView(null); if (openId) setOpenId(''); setMoving({ store, row }); };
  // The counseling open in the dialog, as the list now holds it, or as its own read does when the list does not: a step
  // taken in the dialog shows there at once.
  const readCounseling = foundTable === 'counselings' && foundRow?.id === view?.row?.id ? foundRow as Counseling : undefined;
  const shownCounseling: Counseling | null = view?.kind === 'counseling' ? (counselings.find((c) => c.id === view.row.id) ?? readCounseling ?? view.row) : null;
  // A worksheet prints one's own EDIPI: missing from one's profile, it is asked for first (ADR-0033).
  const edipiGate = useEdipiGate();
  const editCounseling = (c: Counseling) => setCounseling({ draft: counselingDraft(c), row: c });
  const awaitingMe = counselingTotals?.awaiting_ack ?? 0;
  const myDrafts = counselingTotals?.own_drafts ?? 0;
  // Continuing education units, where a training says them (ADR-0029): counted beside the hours, never into them.
  const ceus = trainingTotals?.ceus ?? 0;
  const entries = (n: number) => `${formatNumber(n)} ${n === 1 ? 'entry' : 'entries'}`;

  return {
    place, toast, identity, tab, setOpenId, trainingList, awardList, counselingList, trainingPages, awardPages, counselingPages, trainings, counselings,
    trainingTotals, awardTotals, counselingTotals, trainingFailed, awardFailed, counselingFailed, failedSummaries, delTraining, delAward, delCounseling, undoTraining,
    undoAward, undoCounseling, training, setTraining, award, setAward, counseling, setCounseling, amending, setAmending, counselingPane, setCounselingPane, view,
    setView, confirm, setConfirm, moving, setMoving, citationOut, setCitationOut, importing, setImporting, me, vis, unit, awardRows, restoreTraining, restoreAward,
    resumeTraining, resumeAward, settling, openFailed, canEditRow, canMove, goTo, startMove, shownCounseling, edipiGate, editCounseling, awaitingMe, myDrafts, ceus,
    entries,
  };
}
