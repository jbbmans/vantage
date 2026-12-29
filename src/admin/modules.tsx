import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react';
import { Button, Panel, Skeleton } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { ModuleEditor, type ModuleSource } from '@/components/ModuleEditor';
import { HistoryDisclosure, LastChanged, type HistorySource } from '@/components/SettingHistory';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { keys } from '@/lib/queries';
import * as api from '@/lib/api';
import { useAdmin } from './useAdmin';
import { usePlatformCan } from './people';
import { platformHistory, usePlatformLatest } from './sections';
import { MENU_GROUPS, MENU_GROUP_IDS, MODULE_IDS, type MenuGroupId } from '../../shared/modules';
import type { SettingChange } from '../../shared/settings';

const SETTINGS = ['modulesOff', 'menuOrder'] as const;

/**
 * The service's modules and menu (ADR-0079): the modules left out for every Unit Instance that follows the service, and
 * the order of the menu's groups for everyone. Each is a setting with a history, like any other.
 */
export function Modules() {
  const { data, isPending, error, refetch } = useAdmin('overview', api.platformOverview);
  const latest = usePlatformLatest(SETTINGS);
  const can = usePlatformCan();
  if (isPending) return <Skeleton className="h-64" />;
  if (!data?.runtime) return <Failed error={error} retry={() => refetch()} />;
  const editable = can('platform.settings');
  const changed = () => { void refetch(); void latest.refetch(); };
  const source: ModuleSource = {
    choices: Object.fromEntries((data.runtime.modulesOff ?? []).map((id) => [id, false])),
    save: (choices) => api.platformRuntime({ modulesOff: MODULE_IDS.filter((id) => choices[id] === false) }),
    history: platformHistory({ setting: 'modulesOff' }, can),
    latest: latest.data?.latest?.modulesOff,
    follow: null,
    editable,
    onChanged: changed,
    reach: 'every Unit Instance that follows the service',
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <ModuleEditor source={source} subtitle="For every Unit Instance that has not chosen its own. Its Unit Managers may turn each on or off for their own people." />
      <MenuOrder order={data.runtime.menuOrder ?? null} editable={editable} history={platformHistory({ setting: 'menuOrder' }, can)} latest={latest.data?.latest?.menuOrder} onChanged={changed} />
    </div>
  );
}

const groupLabel = (id: MenuGroupId) => MENU_GROUPS.find((g) => g.id === id)?.label ?? id;

/** The order of the menu's groups, moved one place at a time, or put back to Vantage's. Help and Settings stay at the foot. */
function MenuOrder({ order, editable, history, latest, onChanged }: {
  order: MenuGroupId[] | null; editable: boolean; history: HistorySource; latest: SettingChange | null | undefined; onChanged: () => void;
}) {
  const toast = useToast(); const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  // The control to give focus back to once the moved group is drawn in its new place.
  const refocus = useRef<string | null>(null);
  const current: MenuGroupId[] = order ?? [...MENU_GROUP_IDS];
  const shown = current.join(',');
  useEffect(() => {
    const want = refocus.current;
    if (!want || !list.current) return;
    refocus.current = null;
    const target = list.current.querySelector<HTMLButtonElement>(`[data-move="${want}"]:not(:disabled)`)
      ?? list.current.querySelector<HTMLButtonElement>(`[data-move^="${want.split(':')[0]}:"]:not(:disabled)`);
    target?.focus();
  }, [shown]);
  const save = async (next: MenuGroupId[] | null, said: string, focus: string) => {
    setBusy(true);
    try {
      await withSudo(() => api.platformRuntime({ menuOrder: next }));
      refocus.current = focus;
      toast.success(said);
      void qc.invalidateQueries({ queryKey: keys.me });
      onChanged();
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };
  const move = (at: number, by: -1 | 1) => {
    const next = [...current];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    void save(next, `${groupLabel(current[at])} moved ${by < 0 ? 'up' : 'down'}.`, `${current[at]}:${by < 0 ? 'up' : 'down'}`);
  };
  return (
    <Panel title="Menu order" subtitle="The order of the menu’s groups, for everyone. Help and Settings stay at the foot.">
      <ol ref={list} className="divide-y divide-line" aria-label="Menu order">
        {current.map((id, i) => (
          <li key={id} className="flex items-center justify-between gap-3 py-2">
            <span className="text-sm text-ink"><span className="fig mr-2 inline-block w-4 text-right text-ink-3">{i + 1}</span>{groupLabel(id)}</span>
            {editable && (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" data-move={`${id}:up`} aria-label={`Move ${groupLabel(id)} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" aria-hidden /></Button>
                <Button size="sm" variant="ghost" data-move={`${id}:down`} aria-label={`Move ${groupLabel(id)} down`} disabled={busy || i === current.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" aria-hidden /></Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {editable && (
        <Button size="sm" className="mt-3" disabled={busy || !order} onClick={() => void save(null, 'Vantage’s order is back.', `${MENU_GROUP_IDS[0]}:down`)}>
          <RotateCcw className="h-4 w-4" aria-hidden />Put back Vantage’s order
        </Button>
      )}
      <LastChanged change={latest} className="mt-2 text-xs text-ink-3" />
      <HistoryDisclosure subject="Menu order" {...history} />
    </Panel>
  );
}
