import { Button, Panel } from '@/components/ui/primitives';
import type { Narrative } from '../../../shared/narrative';
import type { ThemeOffer } from '../../../shared/writer/compose';
import { BY_HAND } from '../../../shared/writer/themes';
import type { NarrativeChoices } from '@/components/NarrativeStudio';
import { idsOf, regroup, type Regroup } from '@/lib/groupings';

type SetChoices = (c: Partial<NarrativeChoices>) => void;
interface Row { key: string; id: string; text: string; from: ThemeOffer | null }

/** Statements to choose one from, closed until asked for: each in full, with one button. */
function StatementPicker({ summary, note, rows, verb, onPick }: { summary: string; note?: string; rows: Row[]; verb: string; onPick: (row: Row) => void }) {
  return (
    <details className="mt-2 rounded-lg border border-line px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-ink">{summary}</summary>
      {note && <p className="mt-2 text-ink-3">{note}</p>}
      <ul className="mt-2 space-y-1.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start justify-between gap-3">
            <span className="min-w-0 text-ink-2">{r.text}{r.from && <span className="text-ink-3"> (in another group)</span>}</span>
            <Button size="xs" variant="ghost" aria-label={`${verb}: ${r.text}`} onClick={() => onPick(r)}>{verb}</Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * On a sentence's card: write it and another statement of its area as one. The group this makes is changed, or put
 * back apart, under Groups. Shown for a statement a group can take (a total, or an entry that opens with what was done).
 */
export function GroupWith({ sentenceKey, narrative, choices, setChoices, onDone }: { sentenceKey: string; narrative: Narrative; choices: NarrativeChoices; setChoices: SetChoices; onDone: () => void }) {
  const mine = narrative.groupable.find((g) => g.key === sentenceKey);
  const others = mine ? narrative.groupable.filter((g) => g.area === mine.area && g.key !== mine.key) : [];
  if (!mine || !others.length) return null;
  return (
    <StatementPicker summary="Group with another statement" verb="Group" rows={others.map((g) => ({ ...g, from: null }))}
      note="The two are written as one statement, the earlier work first. Add to the group, or put it back apart, under Groups."
      onPick={(row) => { setChoices(regroup(choices, [{ covers: [], ids: [mine.id, row.id] }])); onDone(); }} />
  );
}

/**
 * Themes (docs/product/REDESIGN_PLAN.md, part 3): different work that served one result, said as one statement. The
 * groups the Marine keeps come first, each with what it stands in place of and what it leaves out; a statement is
 * taken out of one or added to it here. Then what the record offers. Nothing is grouped until the Marine says so.
 */
export function ThemesPanel({ narrative, choices, setChoices }: { narrative: Narrative; choices: NarrativeChoices; setChoices: SetChoices }) {
  const kept = narrative.themes.filter((t) => t.accepted);
  const change = (changes: Regroup[]) => setChoices(regroup(choices, changes));
  const labelOf = (area: string) => narrative.areas.find((a) => a.area === area)?.label ?? area;
  // What a group can take: the statements of its area in no group, then those in another group, which they would leave.
  const addable = (t: ThemeOffer): Row[] => [
    ...narrative.groupable.filter((g) => g.area === t.area).map((g) => ({ ...g, from: null })),
    ...kept.filter((u) => u.key !== t.key && u.area === t.area).flatMap((u) => u.parts.map((p) => ({ ...p, from: u }))),
  ];
  const add = (t: ThemeOffer, row: Row) => change([
    ...(row.from ? [{ covers: row.from.covers, key: row.from.key, ids: idsOf(row.from.spec).filter((id) => id !== row.id) }] : []),
    { covers: t.covers, key: t.key, ids: [...idsOf(t.spec), row.id] },
  ]);
  return (
    <Panel title="Groups" subtitle="Different work that served one result can be one statement. Nothing is grouped until you say so, and what a group leaves out is named with it.">
      <ul aria-label="Groups" className="divide-y divide-line">
        {narrative.themes.map((t) => {
          const rows = t.accepted ? addable(t) : [];
          return (
            <li key={t.spec} className="py-3 text-sm" data-group={t.accepted ? 'kept' : 'offered'}>
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs font-medium text-ink-3">{t.reason}{t.accepted && t.reason !== BY_HAND ? ', grouped by you' : ''} · {labelOf(t.area)}</p>
                {t.accepted
                  ? <Button size="xs" variant="ghost" onClick={() => change([{ covers: t.covers, key: t.key, ids: [] }])}>Ungroup</Button>
                  : <Button size="xs" onClick={() => change([{ covers: t.covers, ids: idsOf(t.spec) }])}>Group them</Button>}
              </div>
              <p className="mt-1.5 text-ink">{t.text}</p>
              <p className="mt-2 text-xs text-ink-3">{t.accepted ? 'In place of:' : 'It would stand in place of:'}</p>
              <ul className="mt-1 space-y-1">
                {t.parts.map((p) => (
                  <li key={p.key} className="flex items-start justify-between gap-3 text-xs text-ink-2">
                    <span className="min-w-0">{p.text}</span>
                    {t.accepted && t.parts.length > 2 && (
                      <Button size="xs" variant="ghost" aria-label={`Take out: ${p.text}`} onClick={() => change([{ covers: t.covers, key: t.key, ids: idsOf(t.spec).filter((id) => id !== p.id) }])}>Take out</Button>
                    )}
                  </li>
                ))}
              </ul>
              {t.unsaid.length > 0 && <p className="mt-2 text-xs text-ink-3">{t.accepted ? 'It leaves out' : 'It would leave out'}: {t.unsaid.map((u) => `“${u}”`).join(', ')}.</p>}
              {rows.length > 0 && <StatementPicker summary="Add a statement" verb="Add" rows={rows} onPick={(row) => add(t, row)} />}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
