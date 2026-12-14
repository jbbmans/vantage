import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Panel, Segmented } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { HistoryDisclosure, LastChanged, type HistorySource } from '@/components/SettingHistory';
import { keys } from '@/lib/queries';
import * as api from '@/lib/api';
import { MODULES, type ModuleChoices, type ModuleId } from '../../shared/modules';
import type { SettingChange } from '../../shared/settings';

/** Where a console's Modules page keeps its choices (ADR-0079): the service's, or one Unit Instance's. */
export interface ModuleSource {
  /** The choices made here: false leaves a module out, true offers it, and a module not named follows. */
  choices: ModuleChoices;
  save: (choices: ModuleChoices) => Promise<unknown>;
  history: HistorySource;
  latest: SettingChange | null | undefined;
  /** What a module left alone follows, and whose choice that is; null for the service, where a module is on until it is turned off. */
  follow: { off: readonly ModuleId[]; whose: string } | null;
  editable: boolean;
  onChanged?: () => void;
}

const FOLLOW = 'follow';
type Choice = typeof FOLLOW | 'on' | 'off';

/**
 * A console's module switches: each module on or off, or for a Unit Instance, left to follow the service. A change is
 * in force at once and kept in the setting history. A switch decides what is offered, never who may read what.
 */
export function ModuleEditor({ source, subtitle, className }: { source: ModuleSource; subtitle: string; className?: string }) {
  const toast = useToast(); const qc = useQueryClient();
  const [busy, setBusy] = useState<ModuleId | null>(null);
  const { choices, follow, editable } = source;
  const choose = async (id: ModuleId, label: string, value: Choice) => {
    const next: ModuleChoices = { ...choices };
    if (value === FOLLOW) delete next[id];
    else next[id] = value === 'on';
    setBusy(id);
    try {
      await withSudo(() => source.save(next));
      toast.success(`${label} saved.`);
      void qc.invalidateQueries({ queryKey: keys.me });
      source.onChanged?.();
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(null); }
  };
  return (
    <Panel title="Modules" subtitle={subtitle} className={className}>
      <ul className="divide-y divide-line" aria-label="Modules">
        {MODULES.map((m) => {
          const choice = choices[m.id];
          const value: Choice = choice === undefined ? (follow ? FOLLOW : 'on') : choice ? 'on' : 'off';
          const options: Array<{ value: Choice; label: string }> = [
            ...(follow ? [{ value: FOLLOW as Choice, label: `Follow (${follow.off.includes(m.id) ? 'Off' : 'On'})` }] : []),
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' },
          ];
          return (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3" data-module={m.id}>
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm font-medium text-ink">{m.label}</p>
                <p className="text-xs text-ink-3">{m.hint}</p>
              </div>
              <Segmented label={m.label} value={value} options={options} disabled={!editable || busy !== null} onChange={(v) => void choose(m.id, m.label, v)} />
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-ink-3">
        A module that is off leaves the menu, search, the shortcuts and Today, and its pages say it is not offered. Nothing in it
        is deleted: what was recorded stays on each record and in exports, and is back when the module is on again.
        {follow ? ` Follow uses what ${follow.whose} chose, and changes when it does.` : ' A Unit Instance may choose its own.'}
      </p>
      <LastChanged change={source.latest} className="mt-2 text-xs text-ink-3" />
      <HistoryDisclosure subject="Modules" {...source.history} />
    </Panel>
  );
}
