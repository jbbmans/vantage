import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Panel, Segmented } from '@/components/ui/primitives';
import type { Narrative } from '../../../shared/narrative';
import type { SourceEntry } from '../../../shared/writer/compose';
import type { NarrativeChoices } from '@/components/NarrativeStudio';
import { leaveOut } from '@/lib/groupings';

type Show = 'all' | 'in' | 'out';
const inText = (e: SourceEntry) => e.status === 'written' || e.status === 'summed';
/** How many entries are listed before the rest are asked for. */
const FIRST = 12;

/** Where an entry went, in words. A rule's hold is given in the rule's own sentence. */
function wentOf(e: SourceEntry): string {
  if (e.status === 'written') return e.kind === 'group' ? `In the text, in a total of ${e.of} entries` : e.kind === 'theme' ? `In the text, in a group of ${e.of} entries` : 'In the text';
  if (e.status === 'summed') return 'In the text, counted in its area’s summary';
  if (e.status === 'excluded') return e.via === e.key ? 'Left out by you' : `Left out by you, with its ${e.via?.startsWith('theme:') ? 'group' : 'total'}`;
  if (e.status === 'held') return e.reason || 'Held by a rule';
  return e.kind === 'group' ? `${e.reason}, as a total of ${e.of} entries` : e.reason || 'Did not fit';
}

/**
 * Every entry of the period and where it went (docs/product/NARRATIVE_WRITER.md, "Sources"): in a sentence, counted in
 * a summary, left (for want of room, for saying too little, or for reading like a sentence already there), left out by
 * the Marine, or held by a rule. Each can be left out, put back or kept from here, and an entry in the text shows its
 * sentence.
 */
export function SourcesPanel({ narrative, choices, setChoices, onShow }: {
  narrative: Narrative; choices: NarrativeChoices; setChoices: (c: Partial<NarrativeChoices>) => void; onShow: (sentence: string) => void;
}) {
  const [show, setShow] = useState<Show>('all');
  const [all, setAll] = useState(false);
  const entries = narrative.entries;
  const counts = { all: entries.length, in: entries.filter(inText).length, out: entries.filter((e) => !inText(e)).length };
  // By area, in the order the text has them, then the newest first.
  const order = [...narrative.areas.map((a) => a.area), ...entries.map((e) => e.area)].filter((a, i, list) => list.indexOf(a) === i);
  const listed = entries.filter((e) => show === 'all' || (show === 'in') === inText(e))
    .sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area) || String(b.date || '').localeCompare(String(a.date || '')));
  const rows = all ? listed : listed.slice(0, FIRST);
  const labelOf = (area: string) => narrative.areas.find((a) => a.area === area)?.label ?? area.toUpperCase();
  const kept = (e: SourceEntry) => choices.pin.includes(e.key) || Boolean(e.sentence && choices.pin.includes(e.sentence));
  const act = (e: SourceEntry) => {
    if (e.status === 'excluded') return { label: 'Put back', run: () => setChoices({ exclude: choices.exclude.filter((k) => k !== e.via) }) };
    if (inText(e)) return { label: 'Leave out', run: () => setChoices(leaveOut(choices, e.key, narrative.themes)) };
    return { label: e.status === 'held' ? 'Keep anyway' : 'Always keep', run: () => setChoices({ pin: [...choices.pin, e.key] }) };
  };
  return (
    <Panel title="Sources" subtitle="Every entry in the period and where it went. Leave one out, put one back, or keep one the writer left.">
      <Segmented size="sm" label="Show" value={show} onChange={(v) => { setShow(v); setAll(false); }} options={[
        { value: 'all', label: `All (${counts.all})` }, { value: 'in', label: `In the text (${counts.in})` }, { value: 'out', label: `Not in the text (${counts.out})` },
      ]} />
      {rows.length === 0 && <p className="mt-3 text-sm text-ink-3">{show === 'in' ? 'No entry is in the text yet.' : 'Every entry is in the text.'}</p>}
      <ul aria-label="Sources" className="mt-2 divide-y divide-line">
        {rows.map((e, i) => {
          const action = act(e);
          return (
            <li key={e.key} className="py-2.5 text-sm" data-status={e.status}>
              {(i === 0 || rows[i - 1].area !== e.area) && <p className="mb-1.5 text-2xs font-medium tracking-wide text-ink-3">{labelOf(e.area)}</p>}
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  {e.id ? <Link className="link" to={`/records/${e.id}`}>{e.text}</Link> : <span className="text-ink">{e.text}</span>}
                  {e.date && <span className="fig ml-2 whitespace-nowrap text-xs text-ink-3">{e.date}</span>}
                </span>
                <Button size="xs" variant="ghost" className="shrink-0" aria-label={`${action.label}: ${e.text}`} onClick={action.run}>{action.label}</Button>
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
                {e.route && <Badge>{e.route === 'pme' ? 'PME block' : 'Other block'}</Badge>}
                {e.sentence && inText(e)
                  ? <button type="button" className="link text-left" aria-label={`${wentOf(e)}. Show the sentence for ${e.text}`} onClick={() => onShow(e.sentence!)}>{wentOf(e)}</button>
                  : <span>{wentOf(e)}</span>}
                {e.status === 'left' && e.score != null && <span className="fig whitespace-nowrap text-ink-3">Score {e.score}</span>}
                {kept(e) && inText(e) && <Badge>Kept by you</Badge>}
              </p>
            </li>
          );
        })}
      </ul>
      {listed.length > FIRST && (
        <p className="mt-2"><Button size="xs" variant="ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${listed.length}`}</Button></p>
      )}
      {choices.exclude.length > 0 && (
        <p className="mt-2 flex items-center gap-2 text-xs text-ink-3">{choices.exclude.length} left out by you.<Button size="xs" variant="ghost" onClick={() => setChoices({ exclude: [] })}>Put them back</Button></p>
      )}
    </Panel>
  );
}
