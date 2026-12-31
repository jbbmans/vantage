import { useId } from 'react';
import { Badge } from '@/components/ui/primitives';
import type { Sentence } from '../../../shared/writer/compose';
import { reworded, type VersionId } from '../../../shared/writer/versions';
import type { NarrativeChoices } from '@/components/NarrativeStudio';
import { cn } from '@/lib/utils';

const OPTION = 'flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs';

/**
 * On a sentence's card: its versions, side by side on a wide screen and one under another on a phone. Each says the
 * same work and figures, in full or compact, with what was done first or what came of it first
 * (shared/writer/versions.ts). Choosing one writes the statement in those words and keeps it in the text; "Writer's
 * choice" gives it back. A summary and the case histories have one form and show nothing here.
 */
export function Versions({ sentence, choices, setChoices }: { sentence: Sentence; choices: NarrativeChoices; setChoices: (c: Partial<NarrativeChoices>) => void }) {
  const name = useId();
  if (sentence.kind === 'summary' || sentence.kind === 'casework') return null;
  const versions = sentence.versions;
  if (!versions) return <p className="mt-3 text-xs text-ink-3">This statement has one version.</p>;
  const worded = Boolean(sentence.worded);
  const choose = (id: VersionId | null) => setChoices({ wording: reworded(choices.wording, sentence.key, id) });
  // What the writer does with the statement under the Density that is set. Set to Full, a statement the Marine keeps
  // may still go compact to fit.
  const writers = choices.density === 'compact' ? 'Compact, as Density is set.'
    : choices.density === 'full' && !sentence.pinned ? 'Full, as Density is set.'
      : 'Full, or compact when that is what fits.';
  return (
    <fieldset className="mt-3 min-w-0" data-versions>
      <legend className="text-xs font-medium text-ink">Versions</legend>
      <p className="mt-1 text-xs text-ink-3">The same work and figures, {versions.length} ways. Choose one and the statement stays in the text in those words.</p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {/* On its own row, so the versions under it pair up: full beside compact, the outcome-first pair beneath. */}
        <label className={cn(OPTION, 'sm:col-span-2', worded ? 'border-line' : 'border-accent')}>
          <input type="radio" name={name} className="mt-0.5 shrink-0" checked={!worded} onChange={() => choose(null)} />
          <span className="min-w-0">
            <span className="block font-medium text-ink">Writer’s choice</span>
            <span className="mt-1 block text-ink-2">{writers} The statement stays while it earns its place.</span>
          </span>
        </label>
        {versions.map((v) => (
          <label key={v.id} className={cn(OPTION, worded && v.current ? 'border-accent' : 'border-line')}>
            <input type="radio" name={name} className="mt-0.5 shrink-0" checked={worded && v.current} onChange={() => choose(v.id)} />
            <span className="min-w-0">
              {/* One line of words, so the option is named "Full, 72 characters …" to a screen reader as it reads on the screen. */}
              <span className="block">
                <span className="font-medium text-ink">{v.label}</span>, <span className="fig text-ink-3">{v.text.length} characters</span>
                {v.current && !worded && <>{' '}<Badge>In the text now</Badge></>}
              </span>
              <span className="mt-1 block break-words text-ink-2">{v.text}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
