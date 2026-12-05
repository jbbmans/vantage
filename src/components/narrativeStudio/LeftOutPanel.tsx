import { Pin } from 'lucide-react';
import { Button, Panel } from '@/components/ui/primitives';
import type { Narrative } from '../../../shared/narrative';
import type { NarrativeChoices } from '@/components/NarrativeStudio';

export function LeftOutPanel({ narrative, choices, setChoices }: { narrative: Narrative; choices: NarrativeChoices; setChoices: (c: Partial<NarrativeChoices>) => void }) {
  return (
    <Panel title="Left out" subtitle="Considered, but did not fit or was left out. Keep one and the writer makes room.">
      <ul className="divide-y divide-line">
        {narrative.left.slice(0, 8).map((s) => (
          <li key={s.key} className="flex items-start gap-3 py-2.5 text-sm">
            <span className="fig mt-0.5 w-8 shrink-0 text-xs text-ink-3">{s.score}</span>
            <span className="min-w-0 flex-1 text-ink-2">{s.text}</span>
            <Button size="xs" variant="ghost" onClick={() => setChoices({ pin: [...choices.pin, s.key], exclude: choices.exclude.filter((k) => k !== s.key) })}><Pin className="h-3.5 w-3.5" />Keep</Button>
          </li>
        ))}
      </ul>
      {narrative.held.length > 0 && (
        <ul className="mt-2 divide-y divide-line border-t border-line">
          {narrative.held.map((h) => (
            <li key={h.key} className="flex items-start gap-3 py-2.5 text-sm">
              <span className="mt-0.5 w-12 shrink-0 text-2xs font-medium text-ink-3">{h.route === 'pme' ? 'PME block' : h.route === 'other' ? 'Other block' : 'Held'}</span>
              <span className="min-w-0 flex-1"><span className="block text-ink-2">{h.text}</span><span className="block text-2xs text-ink-3">{h.reason}</span></span>
              <Button size="xs" variant="ghost" onClick={() => setChoices({ pin: [...choices.pin, h.key] })}><Pin className="h-3.5 w-3.5" />Keep</Button>
            </li>
          ))}
        </ul>
      )}
      {choices.exclude.length > 0 && (
        <p className="mt-2 flex items-center gap-2 text-xs text-ink-3">{choices.exclude.length} left out by you.<Button size="xs" variant="ghost" onClick={() => setChoices({ exclude: [] })}>Put them back</Button></p>
      )}
    </Panel>
  );
}
