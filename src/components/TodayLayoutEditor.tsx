import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, RotateCcw, Save } from 'lucide-react';
import { Button, Panel, Switch } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { HistoryDisclosure, LastChanged, type HistorySource } from '@/components/SettingHistory';
import { useFocusHandoff } from '@/lib/focusHandoff';
import { keys } from '@/lib/queries';
import { cn } from '@/lib/utils';
import * as api from '@/lib/api';
import { TODAY_PANELS, TODAY_PANEL_IDS, TODAY_ZONES, movePanel, sameLayout, zoneOf, type TodayLayout, type TodayPanelId } from '../../shared/todayLayout';
import type { SettingChange } from '../../shared/settings';

const panelOf = (id: TodayPanelId) => TODAY_PANELS.find((p) => p.id === id)!;

/**
 * Today's panels, each shown or hidden and moved up or down within its part of the page (ADR-0080). It changes only the
 * layout it is given; where the change is kept is its page's business. Focus stays with a panel as it moves,
 * and its new place is said.
 */
export function TodayLayoutEditor({ layout, onChange, disabled }: { layout: TodayLayout; onChange: (layout: TodayLayout) => void; disabled?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  const [moved, setMoved] = useState<TodayPanelId | null>(null);
  const order = layout.order.join(',');
  useEffect(() => {
    const want = refocus.current;
    if (!want || !root.current) return;
    refocus.current = null;
    (root.current.querySelector<HTMLButtonElement>(`[data-move="${want}"]:not(:disabled)`)
      ?? root.current.querySelector<HTMLButtonElement>(`[data-move^="${want.split(':')[0]}:"]:not(:disabled)`))?.focus();
  }, [order]);
  const toggle = (id: TodayPanelId, on: boolean) => {
    const hidden = new Set(layout.hidden);
    if (on) hidden.delete(id); else hidden.add(id);
    onChange({ ...layout, hidden: TODAY_PANEL_IDS.filter((p) => hidden.has(p)) });
  };
  const move = (id: TodayPanelId, by: -1 | 1) => { refocus.current = `${id}:${by < 0 ? 'up' : 'down'}`; setMoved(id); onChange(movePanel(layout, id, by)); };
  /** Where a panel is among those listed with it, hidden ones too. */
  const placeOf = (id: TodayPanelId) => {
    const beside = layout.order.filter((other) => zoneOf(other) === zoneOf(id));
    return `${panelOf(id).label}, ${beside.indexOf(id) + 1} of ${beside.length}`;
  };
  return (
    <div ref={root} className="space-y-4">
      <p className="text-xs text-ink-3">What needs you always leads the page. The welcome message and Getting started are put away from their own cards.</p>
      {TODAY_ZONES.map((zone) => {
        const ids = layout.order.filter((id) => zoneOf(id) === zone.id);
        return (
          <section key={zone.id} aria-labelledby={`today-zone-${zone.id}`}>
            <h3 id={`today-zone-${zone.id}`} className="mb-1 text-xs font-semibold text-ink-2">{zone.label}</h3>
            <ul className="divide-y divide-line" aria-label={zone.label}>
              {ids.map((id, i) => {
                const panel = panelOf(id);
                return (
                  <li key={id} className="flex items-center gap-2" data-panel={id}>
                    <div className="min-w-0 flex-1">
                      <Switch checked={!layout.hidden.includes(id)} disabled={disabled} label={panel.label} description={panel.hint} onChange={(on) => toggle(id, on)} />
                    </div>
                    {ids.length > 1 && (
                      <span className="flex shrink-0 gap-1">
                        <Button size="sm" variant="ghost" data-move={`${id}:up`} aria-label={`Move ${panel.label} up`} disabled={disabled || i === 0} onClick={() => move(id, -1)}><ArrowUp className="h-4 w-4" aria-hidden /></Button>
                        <Button size="sm" variant="ghost" data-move={`${id}:down`} aria-label={`Move ${panel.label} down`} disabled={disabled || i === ids.length - 1} onClick={() => move(id, 1)}><ArrowDown className="h-4 w-4" aria-hidden /></Button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <p role="status" className="sr-only">{moved && placeOf(moved)}</p>
    </div>
  );
}

/** Where a console keeps a layout of Today: the service's, or one Unit Instance's. */
export interface TodayLayoutSource {
  /** The layout chosen here, or null where it follows what is above it. */
  saved: TodayLayout | null;
  /** What applies while it follows, and whose that is. */
  follow: { layout: TodayLayout; whose: string };
  save: (layout: TodayLayout | null) => Promise<unknown>;
  history: HistorySource;
  latest: SettingChange | null | undefined;
  editable: boolean;
  onChanged?: () => void;
  subtitle: string;
}

/** A console's Dashboard layout page: the layout its people see where they have not arranged their own, saved whole or followed. */
export function TodayLayoutPanel({ source }: { source: TodayLayoutSource }) {
  const toast = useToast(); const qc = useQueryClient();
  // The arrangement being made here, or null while the page shows what is kept.
  const [edited, setEdited] = useState<TodayLayout | null>(null);
  const [busy, setBusy] = useState<'save' | 'follow' | null>(null);
  const kept = source.saved ?? source.follow.layout;
  const draft = edited ?? kept;
  const changed = !sameLayout(draft, kept);
  // Save layout stays in reach with nothing left to save, so the press that saved leaves the keyboard on it. Undo changes
  // and Follow go away with what they did, and hand the focus to it.
  const nothingToSave = !changed && source.saved !== null;
  const actions = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  useFocusHandoff(actions, () => saveButton.current);
  // A layout put back from the history takes the place of the one on the page, which would otherwise be left over as a
  // change to save, and saving it would take the restore back.
  const { restore } = source.history;
  const history: HistorySource = { ...source.history, restore: restore && { ...restore, onRestored: () => { setEdited(null); restore.onRestored?.(); } } };
  const keep = async (layout: TodayLayout | null, said: string) => {
    setBusy(layout ? 'save' : 'follow');
    try {
      await withSudo(() => source.save(layout));
      if (!layout) setEdited(source.follow.layout);
      toast.success(said);
      void qc.invalidateQueries({ queryKey: keys.me });
      source.onChanged?.();
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(null); }
  };
  return (
    <Panel title="Today’s layout" subtitle={source.subtitle} className="max-w-3xl">
      <p className="mb-3 text-sm text-ink-2">{source.saved ? 'This layout is chosen here.' : `This follows ${source.follow.whose} layout until you save one here.`} A person who arranges their own Today keeps theirs.</p>
      <TodayLayoutEditor layout={draft} onChange={setEdited} disabled={!source.editable || busy !== null} />
      {source.editable && (
        <div ref={actions} className="mt-4 flex flex-wrap gap-2">
          <Button ref={saveButton} variant="primary" size="sm" loading={busy === 'save'} aria-disabled={nothingToSave || busy !== null || undefined} className={cn(nothingToSave && 'cursor-default opacity-45')}
            onClick={() => { if (!nothingToSave && !busy) void keep(draft, 'Today’s layout saved.'); }}><Save className="h-4 w-4" aria-hidden />Save layout</Button>
          {source.saved && <Button size="sm" loading={busy === 'follow'} disabled={busy !== null} onClick={() => void keep(null, `Today follows ${source.follow.whose} layout again.`)}><RotateCcw className="h-4 w-4" aria-hidden />Follow {source.follow.whose} layout</Button>}
          {changed && <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setEdited(null)}>Undo changes</Button>}
        </div>
      )}
      <LastChanged change={source.latest} className="mt-3 text-xs text-ink-3" />
      <HistoryDisclosure subject="Today’s layout" {...history} />
    </Panel>
  );
}
