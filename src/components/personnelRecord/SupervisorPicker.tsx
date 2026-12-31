import { useMemo } from 'react';
import { Button, Field, Input } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { PersonPicker, type PersonSearch, type PickedPerson } from '@/components/PersonPicker';
import { fullName } from '@/lib/utils';
import type { PersonnelPersonRef } from '../../../shared/types';
import type { Speaker } from '../../../shared/workflowMessages';

/** Said when a form is sent with a name typed and nobody chosen: saved so, it would leave the Marine answering to nobody. */
export const NAME_NOT_CHOSEN = 'Choose a name from the list, or clear what you typed. A name that is only typed is not saved.';

/**
 * A Marine named by a search of the Unit Instance, for a supervisor. Only another active member the reader can see. The
 * search is the shared picker, so a screen reader hears how many match and that typing more finds the rest.
 */
export function SupervisorPicker({ unitId, exceptId, value, onChange, onType, label = 'Supervisor', error }: {
  unitId: string; exceptId?: string; value: PersonnelPersonRef | null; onChange: (p: PersonnelPersonRef | null) => void;
  /** What stands typed with nobody chosen: an empty field clears the supervisor, a name left unchosen does not (NAME_NOT_CHOSEN). */
  onType?: (text: string) => void; label?: string; error?: string | null;
}) {
  const search = useMemo<PersonSearch>(() => ({
    key: ['supervisor-candidates', unitId, exceptId ?? null],
    load: async (q) => {
      const r = await api.supervisorCandidates(unitId, q, exceptId);
      return { people: r.results.map(({ unit, ...p }): Candidate => ({ id: p.id, username: '', name: fullName(p), rank: p.rank_abbr, detail: unit ?? undefined, person: p })), more: r.more };
    },
    minLength: 2,
    none: 'Nobody in this command by that name.',
  }), [unitId, exceptId]);
  if (value) {
    return (
      <div>
        <Field label={label} error={error}><Input value={fullName(value)} readOnly /></Field>
        <Button size="xs" variant="ghost" className="mt-1" onClick={() => onChange(null)}>Clear the supervisor</Button>
      </div>
    );
  }
  return <PersonPicker search={search} label={label} hint="Type two letters of their name." placeholder="Name" error={error} onType={onType} onChoose={(p) => onChange(isCandidate(p) ? p.person : null)} />;
}

/**
 * A name the supervisor search offers, carrying the reference the form saves rather than the picker's own row. The
 * reference travels in the row itself, so a search answered again from the query cache, after the dialog was closed and
 * opened, still says who each name is.
 */
type Candidate = PickedPerson & { person: PersonnelPersonRef };
const isCandidate = (p: Speaker): p is Candidate => 'person' in p;
