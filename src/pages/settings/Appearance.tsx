import { Sun, Moon, Monitor, Check } from 'lucide-react';
import { Field, Select, Panel, Switch, Segmented } from '@/components/ui/primitives';
import { usePrefs, useSavePrefs } from '@/lib/queries';
import { ACCENTS, DEFAULT_ACCENT, VISIBILITIES } from '../../../shared/constants';
import { cn } from '@/lib/utils';
import { resolveTheme, type ThemeMode } from '@/lib/theme';
import { shortcutsOn } from '@/lib/keyboard';

export function Appearance() {
  const prefs = usePrefs(); const save = useSavePrefs();
  const theme = prefs.theme || 'light';
  const resolved = resolveTheme(theme as ThemeMode);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Theme" className="lg:col-span-2">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-5">
          <div><p className="mb-2 text-xs font-semibold text-ink-2">Mode</p><Segmented label="Theme" value={theme} onChange={(v) => save.mutate({ theme: v })} options={[{ value: 'light', label: <span className="flex items-center gap-1.5"><Sun className="h-4 w-4" />Light</span> }, { value: 'dark', label: <span className="flex items-center gap-1.5"><Moon className="h-4 w-4" />Dark</span> }, { value: 'system', label: <span className="flex items-center gap-1.5"><Monitor className="h-4 w-4" />System</span> }]} /></div>
          <div><p className="mb-2 text-xs font-semibold text-ink-2">Density</p><Segmented label="Density" value={prefs.density || 'comfortable'} onChange={(v) => save.mutate({ density: v })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /></div>
        </div>
      </Panel>
      <Panel title="Color" subtitle="A palette for the whole app: the page, cards, navigation, tabs and buttons, tuned for light and dark." className="lg:col-span-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{ACCENTS.map((a) => {
          const on = (prefs.accent || DEFAULT_ACCENT) === a.id;
          return (
            <button key={a.id} type="button" aria-pressed={on} onClick={() => save.mutate({ accent: a.id })}
              className={cn('flex items-center gap-3 rounded-lg border p-2 pr-3 text-left transition-colors', on ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong')}>
              <span data-accent={a.id} data-theme={resolved} className="flex h-11 w-16 shrink-0 overflow-hidden rounded-md ring-1 ring-inset ring-black/10" aria-hidden>
                <span className="relative w-4 bg-rail"><span className="absolute left-0 top-3 h-2.5 w-[3px] rounded-r-sm bg-marker shadow-[0_0_6px_rgb(var(--marker)/.8)]" /></span>
                <span className="flex flex-1 items-center justify-center bg-canvas">
                  <span className="flex h-6 w-8 items-center justify-center rounded bg-surface shadow-card"><span className="h-1.5 w-4 rounded-full bg-accent" /></span>
                </span>
              </span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{a.label}</span><span className="block text-xs text-ink-3">{a.hint}</span></span>
              {on && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
            </button>
          );
        })}</div>
      </Panel>
      <Panel title="Defaults" className="lg:col-span-2">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="New entries are"><Select value={prefs.defaultVisibility || 'private'} onValueChange={(v) => save.mutate({ defaultVisibility: v as never })} options={VISIBILITIES.map((v) => ({ value: v, label: v === 'private' ? 'Only me' : 'Shared with my unit' }))} /></Field>
          <div className="pt-5"><Switch checked={Boolean(prefs.quickLogExpanded)} onChange={(v) => save.mutate({ quickLogExpanded: v })} label="Show every field in Quick Log" description="Organization, system, notes, and visibility open by default." /></div>
        </div>
      </Panel>
      {/* The line under a page's title that offers its tutorials (ADR-0034). Every tutorial stays in Help and in search. */}
      <Panel title="Tutorials" className="lg:col-span-2">
        <Switch checked={prefs.tutorialPrompts !== false} onChange={(v) => save.mutate({ tutorialPrompts: v })} label="Offer a page’s tutorial under its title"
          description="A line under the title of a page names the tutorials for what is done there. Off, every tutorial is still in Help → Field guide and in search (⌘K)." />
      </Panel>
      {/* Single printable keys can be turned off (WCAG 2.1.4): a stray key, or a word said to speech input, acts on none of them. */}
      <Panel title="Keyboard" className="lg:col-span-2">
        <Switch checked={shortcutsOn(prefs)} onChange={(v) => save.mutate({ shortcuts: v })} label="Keyboard shortcuts"
          description="Single keys: N logs an activity, / searches, ? lists the keys, G then a letter opens a page, and in the work queue's rows J, K, Space, Enter and C move, select, open and claim. None acts in a text field. Off, only ⌘K or Ctrl+K is left, for search." />
      </Panel>
    </div>
  );
}
