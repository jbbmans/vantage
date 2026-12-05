// The JEPES figures a Marine enters, by pillar, with the bonuses that apply.
import { type ReactNode } from 'react';
import { Field, Select, NumberInput, Switch } from '@/components/ui/primitives';
import { fitnessClass } from '../../../shared/jepes';
import { MARK_NAMES } from '../../../shared/jepesEstimate';
import { RIFLE_QUALS, MCMAP_BELTS, DEGREES, PME_STATUS } from '../../../shared/constants';
import { humanize } from '@/lib/utils';
import { INSTRUCTOR_BELTS } from './common';
import type { useReadinessPage } from './useReadinessPage';

type Props = Pick<ReturnType<typeof useReadinessPage>, 'form' | 'set' | 'bonuses' | 'est'>;

export function JepesFigures({ form, set, bonuses, est }: Props) {
  const num = (k: string, label: string, hint?: string, placeholder?: string) => (
    <Field key={k} label={label} hint={hint}><NumberInput value={form[k] || ''} onChange={(e) => set(k)(e.target.value)} placeholder={placeholder} /></Field>
  );
  const flag = (k: string, label: string, description?: string) => (
    <Switch key={k} checked={form[k] === '1'} onChange={(v) => set(k)(v ? '1' : '0')} label={label} description={description} />
  );
  const group = (legend: string, children: ReactNode) => (
    <fieldset className="min-w-0">
      <legend className="eyebrow mb-2">{legend}</legend>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{children}</div>
    </fieldset>
  );
  return (
    <div className="space-y-4">
      {group('Warfighting', <>
        {num('rifle_score', 'Rifle score', '0 to 350, as MOL lists it', 'Not entered')}
        <Field label="Rifle qualification"><Select value={form.rifle_qual || ''} onValueChange={set('rifle_qual')} options={RIFLE_QUALS.map((r) => ({ value: r, label: r }))} placeholder="Not entered" /></Field>
        <Field label="MCMAP belt"><Select value={form.mcmap_belt || ''} onValueChange={set('mcmap_belt')} options={MCMAP_BELTS.map((r) => ({ value: r, label: r }))} placeholder="Not entered" /></Field>
        {INSTRUCTOR_BELTS.has(form.mcmap_belt) && <div className="col-span-2 sm:col-span-3">{flag('mcmap_instructor', `Certified Martial Arts Instructor at ${form.mcmap_belt} belt`)}</div>}
      </>)}
      {group('Physical Toughness', <>
        {num('pft_score', 'PFT', fitnessClass(form.pft_score) || undefined, '0-300')}
        {num('cft_score', 'CFT', fitnessClass(form.cft_score) || undefined, '0-300')}
      </>)}
      {group('Mental Agility', <>
        {num('ceus', 'MarineNet CEUs', 'Since your date of rank')}
        <Field label="Degree"><Select value={form.degree || ''} onValueChange={set('degree')} options={DEGREES.map((r) => ({ value: r, label: humanize(r) }))} placeholder="None" /></Field>
        {num('associate_degrees', 'Associate degrees')}
        {num('courses_in_service', 'Off-duty courses in service', 'Before your date of rank')}
        {num('courses_in_grade', 'Off-duty courses in grade', 'Since your date of rank')}
        {num('mos_qual_points', 'MOS qualification points', 'From the MOL table, 0 to 100')}
        {num('college_credits', 'College credits')}
        <Field label="PME for grade"><Select value={form.pme_complete || ''} onValueChange={set('pme_complete')} options={PME_STATUS.map((r) => ({ value: r, label: humanize(r) }))} placeholder="Not entered" /></Field>
      </>)}
      {group('Command Input', <>
        {num('cmd_mos', MARK_NAMES.cmd_mos, '0.0 to 5.0')}
        {num('cmd_leadership', MARK_NAMES.cmd_leadership, '0.0 to 5.0')}
        {num('cmd_character', MARK_NAMES.cmd_character, '0.0 to 5.0')}
      </>)}
      <fieldset className="min-w-0">
        <legend className="eyebrow mb-2">Bonus</legend>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">{bonuses.filter((b) => b.key !== 'bonus_reserve_affiliation' || est.grade !== 'lcpl').map((b) => flag(b.key, b.label, b.key === 'bonus_reserve_affiliation' ? `${b.points} points, for an eligible Corporal` : `${b.points} points`))}</div>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">{num('recruiting_referrals', 'Recruiting referrals who enlisted', '20 points each')}</div>
      </fieldset>
    </div>
  );
}
