import { timeframeDraft, type TimeframeDraft } from '@/components/Timeframe';
import type { CourseDraft } from '@/components/Course';
import { todayIso } from '@/lib/utils';

export interface TrainingDraft extends TimeframeDraft, CourseDraft { id?: string; version?: number; title: string; date: string; type: string; hours: number | string; provider: string; status: string; notes: string; visibility: 'private' | 'unit'; unit_id: string | null }
export interface AwardDraft { id?: string; version?: number; name: string; period_start: string; date: string; type: string; status: string; recommending_official: string; approving_authority: string; citation: string; notes: string; submitted_at: string; approved_at: string; presented_at: string; visibility: 'private' | 'unit'; unit_id: string | null }

export const emptyTraining = (v: 'private' | 'unit', unit: string | null): TrainingDraft => ({ title: '', ...timeframeDraft({ date: todayIso() }), type: 'course', hours: '', provider: '', status: 'completed', notes: '', course_code: '', ceus: '', visibility: v, unit_id: unit });
export const emptyAward = (v: 'private' | 'unit', unit: string | null): AwardDraft => ({ name: '', period_start: '', date: todayIso(), type: 'personal_award', status: 'planned', recommending_official: '', approving_authority: '', citation: '', notes: '', submitted_at: '', approved_at: '', presented_at: '', visibility: v, unit_id: unit });
/** A stored award as its form edits it: a column that holds nothing is an empty field. */
export const toAwardDraft = (row: object): AwardDraft => {
  const a = row as { [K in keyof AwardDraft]: AwardDraft[K] | null };
  return {
    ...a, period_start: a.period_start || '', date: a.date || '', recommending_official: a.recommending_official || '', approving_authority: a.approving_authority || '',
    citation: a.citation || '', notes: a.notes || '', submitted_at: a.submitted_at || '', approved_at: a.approved_at || '', presented_at: a.presented_at || '',
  } as AwardDraft;
};
