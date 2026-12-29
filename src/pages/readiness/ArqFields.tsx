import { Field, Input, NumberInput, Select } from '@/components/ui/primitives';
import { RIFLE_QUALS } from '../../../shared/constants';
import { rifleClassFor } from '../../../shared/jepesEstimate';

type Props = { form: Record<string, string>; errors: Record<string, string>; set: (key: string) => (value: string) => void };

/** A whole number in range as typed, or null while blank or out of range, so a half-typed figure gives no class. */
const figure = (value: string | undefined, max: number) => {
  const v = (value ?? '').trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
};

/**
 * The rifle as the Annual Rifle Qualification scores it: the destroys and the drill types passed. The class follows from
 * the two (MCO 3574.2M), so with both entered it is shown, not asked; a Marine who knows only the class picks it instead.
 */
export function ArqFields({ form, errors, set }: Props) {
  const rifleClass = rifleClassFor(figure(form.rifle_destroys, 50), figure(form.rifle_drills, 3));
  return (
    <>
      <Field label="Rifle destroys" hint="ARQ, 0 to 50" error={errors.rifle_destroys}><NumberInput value={form.rifle_destroys || ''} onChange={(e) => set('rifle_destroys')(e.target.value)} placeholder="Not entered" /></Field>
      <Field label="Drill types passed" hint="ARQ, 0 to 3" error={errors.rifle_drills}><NumberInput value={form.rifle_drills || ''} onChange={(e) => set('rifle_drills')(e.target.value)} placeholder="Not entered" /></Field>
      {rifleClass
        ? <Field label="Rifle qualification" hint="From your destroys and drill types"><Input readOnly value={rifleClass} /></Field>
        : <Field label="Rifle qualification" hint="Or pick it if you know only your class" error={errors.rifle_qual}><Select value={form.rifle_qual || ''} onValueChange={set('rifle_qual')} options={RIFLE_QUALS.map((r) => ({ value: r, label: r }))} placeholder="Not entered" /></Field>}
    </>
  );
}
