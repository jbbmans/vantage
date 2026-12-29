import type { AssignmentTarget } from '@/components/PersonnelRecord';
import { fullName } from '@/lib/utils';
import { formatDate } from '../../../shared/metrics';
import type { AssignmentPresent, PersonnelPersonRef } from '../../../shared/types';

type Billet = AssignmentTarget['billets'][number];

/** A field someone else changed while the form was open: what the record says now, and what the form had. */
export interface MovedField { field: string; now: string; entered: string }

/** A billet of the unit's list told apart from another with its title, by its code and where it belongs. */
export const billetPlace = (b: Billet, unitLabel?: string) => `${b.title}${b.code ? ` (${b.code})` : ''} · ${b.unit_id ? `only ${unitLabel}` : 'every unit'}`;

/** What the fields a change sets said when this person saw them, so the server can tell a change made since (ADR-0017 §5). */
export function seenBefore(base: AssignmentTarget, payload: Record<string, unknown>) {
  const { billet, billet_id, assignment_start, assignment_end } = base.assignment;
  const all = { assignment_start, assignment_end, supervisor_id: base.supervisor?.id ?? null, checked_in_on: base.checked_in_on };
  return { ...('billet' in payload || 'billet_id' in payload ? { billet, billet_id } : {}), ...Object.fromEntries(Object.entries(all).filter(([f]) => f in payload)) };
}

/** Each field a refusal names, with both choices in words. Two billets with one title are told apart. */
export function movedFields(base: AssignmentTarget, now: AssignmentPresent, entered: { billet: string; listed?: Billet; start: string; end: string; supervisor: PersonnelPersonRef | null; checkedIn: string }): MovedField[] {
  const rows: MovedField[] = [];
  const add = (field: string, is: string, was: string) => rows.push({ field, now: is || 'nothing', entered: was || 'nothing' });
  const day = (d?: string | null) => (d ? formatDate(d) : '');
  if (now.billet !== undefined) {
    const theirs = now.billet || '';
    const mine = entered.billet.trim();
    const alike = theirs.trim().toLowerCase() === mine.toLowerCase();
    const said = (b: Billet | undefined, title: string) => (!alike ? title : b ? billetPlace(b, base.unitLabel) : `${title} · not on the list`);
    add('Billet', said(base.billets.find((b) => b.id === now.billet_id), theirs), said(entered.listed, mine));
  }
  if (now.assignment_start !== undefined) add('Assignment start', day(now.assignment_start), day(entered.start));
  if (now.assignment_end !== undefined) add('Assignment end', day(now.assignment_end), day(entered.end));
  if (now.supervisor !== undefined) add('Supervisor', fullName(now.supervisor), fullName(entered.supervisor));
  if (now.checked_in_on !== undefined) add('Checked in', day(now.checked_in_on), day(entered.checkedIn));
  return rows;
}

/** The assignment as it was seen, with what a refusal says it is now in place of what moved. */
export function withPresent(base: AssignmentTarget, now: AssignmentPresent): AssignmentTarget {
  const { supervisor, checked_in_on, ...assignment } = now;
  return {
    ...base, assignment: { ...base.assignment, ...assignment },
    ...(supervisor !== undefined ? { supervisor } : {}), ...(checked_in_on !== undefined ? { checked_in_on } : {}),
  };
}
