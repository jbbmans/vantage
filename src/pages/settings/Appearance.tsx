import { Sun, Moon, Monitor } from 'lucide-react';
import { PaletteChoice } from '@/components/PaletteChoice';
import { Field, Select, Panel, Switch, Segmented } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { useIdentity, usePrefs, useSavePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import { ACCENTS, VISIBILITIES } from '../../../shared/constants';
import { DENSITIES, DENSITY_LABELS, TEXT_SIZES, TEXT_SIZE_LABELS, effectiveBrand, type BrandSetting } from '../../../shared/branding';
import { resolveTheme, type ThemeMode } from '@/lib/theme';
import { shortcutsOn } from '@/lib/keyboard';

const FOLLOW = 'follow';

export function Appearance() {
  const toast = useToast();
  const prefs = usePrefs(); const save = useSavePrefs({ onRefused: (e) => toast.error(api.errorText(e)) });
  const { data: identity } = useIdentity();
  const theme = prefs.theme || 'light';
  const resolved = resolveTheme(theme as ThemeMode);
  // What following gives: the person's Unit Instance's choice, else the service's, else Vantage's own (ADR-0078).
  const follow = effectiveBrand(null, identity?.unitDefaults?.brand, identity?.instance?.brand);
  // Whose choice that is, asked of each setting: a Unit Instance that chose one of them did not choose the others.
  const whose = (setting: BrandSetting) => (identity?.unitDefaults?.brand?.[setting] ? 'your Unit Instance' : 'Vantage');
  const followed = whose('density') === whose('textSize') ? `${whose('density')} chose` : `${whose('density')} chose for density and what ${whose('textSize')} chose for text size`;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Theme" className="lg:col-span-2">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-5">
          <div className="max-w-full"><p className="mb-2 text-xs font-semibold text-ink-2">Mode</p><Segmented label="Theme" value={theme} onChange={(v) => save.mutate({ theme: v })} options={[{ value: 'light', label: <span className="flex items-center gap-1.5"><Sun className="h-4 w-4" />Light</span> }, { value: 'dark', label: <span className="flex items-center gap-1.5"><Moon className="h-4 w-4" />Dark</span> }, { value: 'system', label: <span className="flex items-center gap-1.5"><Monitor className="h-4 w-4" />System</span> }]} /></div>
          <div className="max-w-full"><p className="mb-2 text-xs font-semibold text-ink-2">Density</p><Segmented label="Density" value={prefs.density ?? FOLLOW} immediate onChange={(v) => save.mutate({ density: v === FOLLOW ? null : v })} options={[{ value: FOLLOW, label: `Follow (${DENSITY_LABELS[follow.density]})` }, ...DENSITIES.map((d) => ({ value: d, label: DENSITY_LABELS[d] }))]} /></div>
          <div className="max-w-full"><p className="mb-2 text-xs font-semibold text-ink-2">Text size</p><Segmented label="Text size" value={prefs.textSize ?? FOLLOW} immediate onChange={(v) => save.mutate({ textSize: v === FOLLOW ? null : v })} options={[{ value: FOLLOW, label: `Follow (${TEXT_SIZE_LABELS[follow.textSize]})` }, ...TEXT_SIZES.map((t) => ({ value: t, label: TEXT_SIZE_LABELS[t] }))]} /></div>
        </div>
        <p className="mt-3 text-xs text-ink-3">Follow uses what {followed}, and changes when they do.</p>
      </Panel>
      <Panel title="Color" subtitle="A palette for the whole app: the page, cards, navigation, tabs and buttons, tuned for light and dark." className="lg:col-span-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <PaletteChoice accent={follow.accent} theme={resolved} on={!prefs.accent} label={`Follow ${whose('accent')}`} hint={`${ACCENTS.find((a) => a.id === follow.accent)?.label ?? 'Cobalt'} now`} onChoose={() => save.mutate({ accent: null })} />
          {ACCENTS.map((a) => (
            <PaletteChoice key={a.id} accent={a.id} theme={resolved} on={prefs.accent === a.id} label={a.label} hint={a.hint} onChoose={() => save.mutate({ accent: a.id })} />
          ))}
        </div>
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
          description="Single keys: N logs an activity, / searches, ? lists the keys, G then a letter opens a page, and in the work queue's rows J, K, Space, Enter and C move, select, open and claim. None acts in a text field. Off, what is left is ⌘K or Ctrl+K, for search, and ⌘Z or Ctrl+Z, for Undo." />
      </Panel>
    </div>
  );
}
