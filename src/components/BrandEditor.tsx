import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { Button, Panel, Segmented, Skeleton } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { HistoryDisclosure, LastChanged, type HistorySource } from '@/components/SettingHistory';
import { PaletteChoice } from '@/components/PaletteChoice';
import { keys } from '@/lib/queries';
import * as api from '@/lib/api';
import { ACCENTS } from '../../shared/constants';
import {
  DENSITIES, DENSITY_LABELS, MARK_MAX_BYTES, MARK_MAX_SIDE, MARK_MIN_SIDE, TEXT_SIZES, TEXT_SIZE_LABELS,
  type Brand, type BrandChoices, type BrandSetting,
} from '../../shared/branding';
import type { SettingChange } from '../../shared/settings';

/** Where a console's Branding page reads and keeps a brand (ADR-0078): the service's, or one Unit Instance's. */
export interface BrandSource {
  queryKey: readonly unknown[];
  load: () => Promise<{ brand: Brand }>;
  choose: (patch: Partial<BrandChoices>) => Promise<unknown>;
  upload: (file: File) => Promise<{ brand: Brand }>;
  remove: () => Promise<{ brand: Brand }>;
  markUrl: (version: string) => string;
  history: (setting: BrandSetting | 'mark') => HistorySource;
  latest: Partial<Record<string, SettingChange | null>>;
  /** What following gives here, and whose choice that is. */
  follow: { choices: { accent: string; density: keyof typeof DENSITY_LABELS; textSize: keyof typeof TEXT_SIZE_LABELS }; whose: string };
  /** Where the mark shows, for the page to say. */
  markWhere: string;
  /** What people see where there is no mark, for the page and for the question before one is removed. */
  noMark: { now: string; removed: string };
  editable: boolean;
  onChanged?: () => void;
}

const FOLLOW = 'follow';
const accentLabel = (id: string) => ACCENTS.find((a) => a.id === id)?.label ?? id;

/**
 * A console's Branding page: a palette from the twelve checked for contrast, a density and a text size, each one
 * Vantage offers or Follow, and a mark uploaded as a PNG. No colour, font, CSS or markup of anyone's own, ever.
 */
export function BrandEditor({ source }: { source: BrandSource }) {
  const { data, isPending, error, refetch } = useQuery({ queryKey: [...source.queryKey], queryFn: source.load });
  const toast = useToast(); const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  if (isPending) return <Skeleton className="h-64" />;
  if (!data) return <Failed error={error} retry={() => refetch()} />;
  const { brand } = data;
  const { follow, editable } = source;
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  const after = () => { void refetch(); void qc.invalidateQueries({ queryKey: keys.me }); source.onChanged?.(); };
  const choose = async (patch: Partial<BrandChoices>, label: string) => {
    setBusy(label);
    try { await withSudo(() => source.choose(patch)); toast.success(`${label} saved.`); after(); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(null); }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    // The server checks it again; these are the quick refusals, before a file is sent at all.
    if (file.type && file.type !== 'image/png') { setProblem('A mark is a PNG file. Save it as PNG and choose it again.'); return; }
    if (file.size > MARK_MAX_BYTES) { setProblem(`A mark is ${MARK_MAX_BYTES / 1024} KB at most.`); return; }
    setBusy('Mark');
    try { await withSudo(() => source.upload(file)); toast.success('Mark saved.'); after(); }
    catch (e) { setProblem(api.errorText(e)); }
    finally { setBusy(null); if (picker.current) picker.current.value = ''; }
  };
  const remove = async () => {
    setBusy('Remove');
    try { await withSudo(() => source.remove()); toast.success('Mark removed.'); setRemoving(false); after(); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(null); }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Palette" subtitle={`Each is tuned for light and dark and checked for contrast. Follow uses ${follow.whose}. A person’s own choice in Settings, Appearance, comes first.`} className="lg:col-span-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" role="group" aria-label="Palette">
          <PaletteChoice accent={follow.choices.accent} theme={theme} on={!brand.accent} label={`Follow ${follow.whose}`} hint={`${accentLabel(follow.choices.accent)} now`}
            onChoose={() => void choose({ accent: null }, 'Palette')} disabled={!editable || busy !== null} />
          {ACCENTS.map((a) => (
            <PaletteChoice key={a.id} accent={a.id} theme={theme} on={brand.accent === a.id} label={a.label} hint={a.hint}
              onChoose={() => void choose({ accent: a.id }, 'Palette')} disabled={!editable || busy !== null} />
          ))}
        </div>
        <LastChanged change={source.latest.accent} className="mt-2 text-xs text-ink-3" />
        <HistoryDisclosure subject="Palette" {...source.history('accent')} />
      </Panel>
      <Panel title="Density and text size" subtitle="For everyone who has not chosen their own.">
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-semibold text-ink-2">Density</p>
            <Segmented label="Density" value={brand.density ?? FOLLOW} immediate disabled={!editable} saving={busy !== null} onChange={(v) => void choose({ density: v === FOLLOW ? null : v as BrandChoices['density'] }, 'Density')}
              options={[{ value: FOLLOW, label: `Follow (${DENSITY_LABELS[follow.choices.density]})` }, ...DENSITIES.map((d) => ({ value: d, label: DENSITY_LABELS[d] }))]} />
            <LastChanged change={source.latest.density} className="mt-1 text-xs text-ink-3" />
            <HistoryDisclosure subject="Density" {...source.history('density')} />
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold text-ink-2">Text size</p>
            <Segmented label="Text size" value={brand.textSize ?? FOLLOW} immediate disabled={!editable} saving={busy !== null} onChange={(v) => void choose({ textSize: v === FOLLOW ? null : v as BrandChoices['textSize'] }, 'Text size')}
              options={[{ value: FOLLOW, label: `Follow (${TEXT_SIZE_LABELS[follow.choices.textSize]})` }, ...TEXT_SIZES.map((t) => ({ value: t, label: TEXT_SIZE_LABELS[t] }))]} />
            <LastChanged change={source.latest.textSize} className="mt-1 text-xs text-ink-3" />
            <HistoryDisclosure subject="Text size" {...source.history('textSize')} />
          </div>
        </div>
      </Panel>
      <Panel title="Mark" subtitle={source.markWhere}>
        <div className="flex min-h-16 items-center">
          {brand.mark
            ? <img src={source.markUrl(brand.mark)} alt="The mark in use" className="h-16 w-auto max-w-[12rem] rounded-md border border-line bg-surface object-contain p-1" />
            : <p className="text-sm text-ink-3">{source.noMark.now}</p>}
        </div>
        {editable && (
          <div className="mt-3 flex flex-wrap gap-2">
            <input ref={picker} type="file" accept="image/png" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void upload(e.target.files?.[0])} />
            <Button size="sm" onClick={() => picker.current?.click()} loading={busy === 'Mark'} disabled={busy !== null}><ImageUp className="h-4 w-4" />{brand.mark ? 'Replace the mark' : 'Upload a mark'}</Button>
            {brand.mark && <Button size="sm" variant="ghost" onClick={() => setRemoving(true)} disabled={busy !== null}><Trash2 className="h-4 w-4" />Remove</Button>}
          </div>
        )}
        <p className="mt-2 text-xs text-ink-3">A PNG, {MARK_MIN_SIDE} to {MARK_MAX_SIDE} pixels on each side and at most four times as wide as it is tall, up to {MARK_MAX_BYTES / 1024} KB. It is checked and scanned, and shown only as an image.</p>
        {problem && <p role="alert" className="mt-2 text-sm text-bad">{problem}</p>}
        <LastChanged change={source.latest.mark} className="mt-2 text-xs text-ink-3" />
        <HistoryDisclosure subject="Mark" {...source.history('mark')} />
        <ConfirmDialog open={removing} onOpenChange={setRemoving} title="Remove the mark?" confirmLabel="Remove" loading={busy === 'Remove'} onConfirm={() => void remove()}
          body={source.noMark.removed} />
      </Panel>
    </div>
  );
}
