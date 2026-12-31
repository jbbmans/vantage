import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { BookmarkPlus, Play } from 'lucide-react';
import { Button, Field, Input, Panel, Segmented, Select, Switch } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import type { DownloadChoice } from '@/components/DownloadMenu';
import { PageShell } from '@/components/common';
import { PartFailed } from '@/components/Failed';
import DateRangePicker from '@/components/DateRangePicker';
import { can, useIdentity, useMetrics, useTeam } from '@/lib/queries';
import { usePlace } from '@/lib/place';
import { cn, formatRange, humanize } from '@/lib/utils';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import { readFailed } from '@/lib/loadState';
import { PERMISSIONS } from '../../shared/permissions';
import { EVAL_AREAS, TRAINING_TYPES } from '../../shared/constants';
import { PROCEDURE_LIST } from '../../shared/procedures';
import { PERIOD_OPTIONS } from '../../shared/metrics';
import { CUSTOM_PERIOD, rangeProblems } from '../../shared/dateRange';
import {
  CASE_STATES, CUSTOM_DATASETS, PERSONNEL_STATUSES, REPORT_FILE_LABELS, REPORT_SPECS, TRAINING_STATUSES, allTables, isReportType, primaryTable,
  type ReportDocument, type ReportFileFormat, type ReportSpec, type ReportSubject, type ReportType,
} from '../../shared/reportCatalog';
import { ReportNav } from './reportLibrary/ReportNav';
import { ReportResult } from './reportLibrary/ReportResult';

type Params = Record<string, string>;

const SUBJECT_LABEL: Record<ReportSubject, string> = { self: 'You', member: 'A Marine', unit: 'A unit' };
const count = (n: number) => n.toLocaleString('en-US');
const cutLine = (t: { title: string; rows: unknown[]; total: number }) => `${t.title}: the first ${count(t.rows.length)} of ${count(t.total)} rows`;

/** What a file holds, and where the report's row limit cut a table it carries, so a partial file is never taken for whole. */
function fileHint(doc: ReportDocument, fmt: ReportFileFormat): string {
  const [, hint] = REPORT_FILE_LABELS[fmt];
  const main = primaryTable(doc);
  if (fmt === 'csv') return main && main.total > main.rows.length ? `${hint}. ${cutLine(main)}` : hint;
  if (fmt === 'xlsx') {
    const cut = allTables(doc).filter((t) => t.total > t.rows.length);
    return cut.length ? `${hint}. ${cut.map(cutLine).join('; ')}` : hint;
  }
  return hint;
}

/** The query a report runs with: its type, whom it is about, and only the filters it takes. */
function cleanParams(form: Params, spec: ReportSpec): Params {
  const out: Params = { type: spec.key, subject: form.subject };
  if (form.subject === 'member' && form.user_id) out.user_id = form.user_id;
  // A unit's report names its unit; a Marine's keeps the unit it was asked about, whose shared records it reads.
  if ((form.subject === 'unit' || form.subject === 'member') && form.unit_id) out.unit_id = form.unit_id;
  const keys = spec.filters.flatMap((f) => (f === 'sort' ? ['sort', 'direction'] : [f]));
  for (const k of keys) if (form[k]) out[k] = form[k];
  // Custom dates go as chosen, for the server to check. A window carried from the Unit dashboard (from and to) stands in
  // for the period until a period is chosen.
  if (spec.filters.includes('period') && (form.period === CUSTOM_PERIOD || windowIn(form))) {
    if (form.from) out.from = form.from;
    if (form.to) out.to = form.to;
  }
  return out;
}

/** Days a link carried in place of a period (ADR-0038), when they make a range. */
const windowIn = (form: Params) => form.period !== CUSTOM_PERIOD && Boolean(form.from || form.to) && !rangeProblems(form.from, form.to, { required: true });
/** Why days a link carried were not used, when they do not make a range. */
const linkProblem = (form: Params) => (form.period !== CUSTOM_PERIOD && (form.from || form.to) ? rangeProblems(form.from, form.to, { required: true }) : null);

// The dashboard's windows are the last N days, so a saved report keeps the rolling period that matches, never the dates
// of the day it was saved. The 180-day window matches none, so it is saved only once a period is chosen. Custom dates
// were chosen as dates, so they are saved as they are.
const ROLLING: Record<number, string> = { 30: 'last30', 90: 'last90', 365: 'last12', 366: 'last12' };
function savable(params: Params): Params | null {
  if (params.period === CUSTOM_PERIOD || !params.from || !params.to) return params;
  const { from, to, ...rest } = params;
  const period = ROLLING[Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1];
  return period ? { ...rest, period } : null;
}

/**
 * Every report Vantage prints and files, in one place (ADR-0020): choose one, whom it is about and its filters, see
 * it, print it on a page laid out for paper, or take it as a PDF, a spreadsheet, a workbook or JSON. Whether you may
 * see it, and which files you may take, is the server's to say; what it says is shown with the report.
 */
export default function ReportLibrary() {
  const place = usePlace();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const metrics = useMetrics();
  const team = useTeam(Boolean(identity?.canLead));
  const [search, setSearch] = useSearchParams();
  const initialType = isReportType(search.get('type')) ? (search.get('type') as ReportType) : 'individual';
  const [form, setForm] = useState<Params>(() => Object.fromEntries(search.entries()));
  const [type, setType] = useState<ReportType>(initialType);
  const spec = REPORT_SPECS[type];
  const [ran, setRan] = useState<Params | null>(() => (search.get('type') ? cleanParams(withDefaults(Object.fromEntries(search.entries()), REPORT_SPECS[initialType], null), REPORT_SPECS[initialType]) : null));
  const [saving, setSaving] = useState(false);

  const units = useMemo(() => (identity?.views || []).filter((v) => v.level === 'full' || can(identity, PERMISSIONS.MANAGE_MEMBERS, v.id)), [identity]);
  const marines = useMemo(() => (team.data?.roster || []).filter((p) => p.canOpen && p.id !== identity?.user.id)
    .map((p) => ({ value: p.id, label: [p.rank_abbr, `${p.last_name}, ${p.first_name}`].filter(Boolean).join(' ') })), [team.data, identity]);
  const subjects = spec.subjects.filter((s) => (s === 'member' ? marines.length > 0 : s === 'unit' ? units.length > 0 : true));
  const startUnit = units.find((u) => u.id === identity?.defaultViewId)?.id ?? units[0]?.id ?? null;
  const chosen = withDefaults(form, spec, startUnit);
  // Whom it is about falls back to someone this person may choose: a link may name a Marine before the roster has loaded.
  const f = subjects.includes(chosen.subject as ReportSubject) || !subjects.length ? chosen : { ...chosen, subject: subjects[0] };
  const set = (k: string, v: string) => setForm((p) => ({ ...p, [k]: v }));
  const dataset = CUSTOM_DATASETS[f.dataset] || CUSTOM_DATASETS.activities;
  const columns = (f.columns || dataset.defaults.join(',')).split(',').filter((c) => dataset.columns.some((x) => x.key === c));

  const run = useQuery({
    queryKey: ['report-center', 'run', ran], queryFn: () => api.runReport(ran!), enabled: Boolean(ran),
    // Reading a Marine's or a unit's report is audited, so it is read when asked for, not again on every focus. Nothing
    // is kept once another is run, so running one again, or opening a saved one, reads it afresh.
    staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, retry: false,
  });
  const definitions = useQuery({ queryKey: ['report-center', 'definitions'], queryFn: api.reportDefinitions });
  // The comparison is run on a kind of error report and two of its reports: names and days only, read for the unit chosen.
  const comparing = spec.filters.includes('error_type') && f.subject === 'unit' && Boolean(f.unit_id);
  const choices = useQuery({ queryKey: ['error-reports', 'choices', f.unit_id], queryFn: () => api.errorReportChoices(f.unit_id), enabled: comparing, staleTime: 60_000, retry: false });
  const errorType = choices.data?.types.find((t) => t.id === f.error_type);
  const laterAt = errorType && f.snapshot ? errorType.reports.findIndex((r) => r.id === f.snapshot) : 0;

  const go = (params: Params) => {
    setSearch(params, { replace: true });
    if (JSON.stringify(params) === JSON.stringify(ran)) run.refetch(); else setRan(params);
  };
  const choose = (next: ReportType) => { setType(next); setForm((p) => ({ subject: REPORT_SPECS[next].subjects.includes(p.subject as ReportSubject) ? p.subject : '', user_id: p.user_id || '', unit_id: p.unit_id || '' })); };
  const open = (d: api.ReportDefinitionRow) => {
    if (!isReportType(d.type)) return;
    const s = REPORT_SPECS[d.type];
    const next = withDefaults({ ...d.params }, s, startUnit);
    setType(d.type); setForm(next); go(cleanParams(next, s));
  };
  const remove = async (d: api.ReportDefinitionRow) => {
    try { await api.deleteReportDefinition(d.id); toast.success(`Deleted ${d.name}.`); qc.invalidateQueries({ queryKey: ['report-center', 'definitions'] }); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const params = cleanParams(f, spec);
  const rangeBad = spec.filters.includes('period') && f.period === CUSTOM_PERIOD ? rangeProblems(f.from, f.to, { required: true }) : null;
  const saveParams = rangeBad ? null : savable(params);
  const doc = run.data;
  const files: DownloadChoice[] = (doc?.files || []).map((fmt) => ({ label: REPORT_FILE_LABELS[fmt][0], hint: fileHint(doc!, fmt), url: api.reportFileUrl(ran!, fmt), fallback: `vantage-report.${fmt}` }));
  // A choice the server refused is named on the field it is about, as well as above the report.
  const invalid = run.error instanceof api.ApiError && run.error.status === 400 ? run.error : null;
  const fe = invalid?.fieldErrors || {};
  const print = () => { window.open(`/reports/print?${new URLSearchParams({ ...ran!, autoprint: '1' })}`, '_blank', 'noopener'); };

  return (
    <PageShell eyebrow={place.group} title="Report library" lede="Every report Vantage prints: yours, a Marine’s you lead, or a unit’s.">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[17rem_1fr]">
        <ReportNav type={type} choose={choose} definitions={definitions} open={open} remove={remove} />

        <div className="min-w-0 space-y-4">
          <Panel title={spec.title} subtitle={spec.question}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {subjects.length > 1 ? (
                <div className="sm:col-span-2 xl:col-span-3">
                  <p className="mb-1.5 text-base font-medium text-ink">About</p>
                  <Segmented label="Whom the report is about" value={f.subject as ReportSubject} onChange={(v) => setForm((p) => ({
                    ...p, subject: v, ...(v === 'member' ? { unit_id: '' } : {}),
                    // Records that belong to a unit are not offered for anyone else, so the choice goes back to the first.
                    ...(v !== 'unit' && CUSTOM_DATASETS[p.dataset]?.unitOnly ? { dataset: '', columns: '', group: '', sort: '' } : {}),
                  }))} options={subjects.map((s) => ({ value: s, label: SUBJECT_LABEL[s] }))} />
                </div>
              ) : null}
              {spec.subjects.includes('member') && readFailed(team) && <PartFailed className="sm:col-span-2 xl:col-span-3" error={team.error} what="Your Marines" so="a report about one of them is not offered" retry={() => void team.refetch()} />}
              {f.subject === 'member' ? <Field label="Marine" error={fe.user_id}><Select value={f.user_id} onValueChange={(v) => setForm((p) => ({ ...p, user_id: v, unit_id: '' }))} options={marines} placeholder="Choose a Marine" /></Field> : null}
              {f.subject === 'unit' ? <Field label="Unit" hint="With the units beneath it" error={fe.unit_id}><Select value={f.unit_id} onValueChange={(v) => setForm((p) => ({ ...p, unit_id: v, error_type: '', snapshot: '', against: '' }))} options={units.map((u) => ({ value: u.id, label: `${' '.repeat(Math.min(u.depth, 4))}${u.short_name || u.name}` }))} placeholder="Choose a unit" /></Field> : null}
              {spec.filters.includes('period') ? (
                <Field label="Period" error={fe.period} hint={windowIn(f) ? `${formatRange(f.from, f.to)}, the dates in this page's link. Choose a period to replace them.` : undefined}>
                  <DateRangePicker everyEdit stacked value={f.period === CUSTOM_PERIOD || windowIn(f) ? { period: CUSTOM_PERIOD, from: f.from, to: f.to } : { period: f.period }}
                    errors={{ from: fe.from, to: fe.to }} ignored={linkProblem(f)} onChange={(next) => setForm((p) => ({ ...p, period: next.period, from: next.from ?? '', to: next.to ?? '' }))} />
                </Field>
              ) : null}
              {spec.filters.includes('track') ? <Field label="Evaluation"><Select value={f.track || 'auto'} onValueChange={(v) => set('track', v === 'auto' ? '' : v)} options={[{ value: 'auto', label: 'By rank' }, { value: 'jepes', label: 'JEPES' }, { value: 'fitrep', label: 'FITREP' }]} /></Field> : null}
              {spec.filters.includes('category') ? <Field label="Category"><Select value={f.category} onValueChange={(v) => set('category', v)} options={[{ value: '', label: 'Every category' }, ...metrics.categories.map((c) => ({ value: c.name, label: c.name }))]} /></Field> : null}
              {spec.filters.includes('area') ? <Field label="Area"><Select value={f.area} onValueChange={(v) => set('area', v)} options={[{ value: '', label: 'Every area' }, ...EVAL_AREAS.map((a) => ({ value: a, label: a }))]} /></Field> : null}
              {spec.filters.includes('kind') ? <Field label="Type"><Select value={f.kind} onValueChange={(v) => set('kind', v)} options={[{ value: '', label: 'Every type' }, ...TRAINING_TYPES.map((t) => ({ value: t, label: t === 'pme' ? 'PME' : humanize(t) }))]} /></Field> : null}
              {spec.filters.includes('status') ? <Field label={type === 'personnel' ? 'Who' : 'Standing'}><Select value={f.status || 'all'} onValueChange={(v) => set('status', v === 'all' ? '' : v)} options={[...(type === 'personnel' ? PERSONNEL_STATUSES : TRAINING_STATUSES)]} /></Field> : null}
              {spec.filters.includes('as_of') ? <Field label="Standing on" hint="Today when blank" error={fe.as_of}><Input type="date" value={f.as_of} onChange={(e) => set('as_of', e.target.value)} /></Field> : null}
              {spec.filters.includes('procedure') ? <Field label="Procedure"><Select value={f.procedure} onValueChange={(v) => set('procedure', v)} options={[{ value: '', label: 'Every procedure' }, ...PROCEDURE_LIST.map((p) => ({ value: p.key, label: p.short })), { value: 'none', label: 'No procedure' }]} /></Field> : null}
              {spec.filters.includes('state') ? <Field label="Documents"><Select value={f.state || 'open'} onValueChange={(v) => set('state', v)} options={[...CASE_STATES]} /></Field> : null}
              {spec.filters.includes('overdue') ? <div className="self-end"><Switch checked={f.overdue === '1'} onChange={(v) => set('overdue', v ? '1' : '')} label="Only overdue documents" /></div> : null}
              {comparing ? (
                <>
                  {readFailed(choices) && <PartFailed className="sm:col-span-2 xl:col-span-3" error={choices.error} what="The error reports" retry={() => void choices.refetch()} />}
                  <Field label="Error report" hint={choices.data && !choices.data.types.length ? 'This unit has filed no error report yet.' : undefined}>
                    <Select value={f.error_type} onValueChange={(v) => setForm((p) => ({ ...p, error_type: v, snapshot: '', against: '' }))} placeholder="Every series, in brief"
                      options={[{ value: '', label: 'Every series, in brief' }, ...(choices.data?.types || []).map((t) => ({ value: t.id, label: `${t.code} · ${t.name}` }))]} />
                  </Field>
                  {errorType ? (
                    <>
                      <Field label="Report"><Select value={f.snapshot} onValueChange={(v) => setForm((p) => ({ ...p, snapshot: v, against: '' }))} options={[{ value: '', label: 'The latest' }, ...errorType.reports.map((r) => ({ value: r.id, label: r.as_of }))]} /></Field>
                      <Field label="Compared with"><Select value={f.against} onValueChange={(v) => set('against', v)} options={[{ value: '', label: 'The one before' }, ...errorType.reports.slice(Math.max(0, laterAt) + 1).map((r) => ({ value: r.id, label: r.as_of }))]} /></Field>
                    </>
                  ) : null}
                </>
              ) : null}
              {spec.filters.includes('dataset') ? (
                <Field label="Records" error={fe.dataset}>
                  <Select value={dataset.key} onValueChange={(v) => setForm((p) => ({ ...p, dataset: v, columns: '', group: '', sort: '' }))}
                    options={Object.values(CUSTOM_DATASETS).filter((d) => !d.unitOnly || f.subject === 'unit').map((d) => ({ value: d.key, label: d.label }))} />
                </Field>
              ) : null}
              {spec.filters.includes('group') ? <Field label="Group by"><Select value={f.group} onValueChange={(v) => set('group', v)} options={[{ value: '', label: 'No grouping' }, ...dataset.groups.map((g) => ({ value: g, label: dataset.columns.find((c) => c.key === g)?.label || humanize(g) }))]} /></Field> : null}
              {spec.filters.includes('sort') ? (
                <Field label="Order by">
                  <div className="flex gap-2">
                    <Select className="min-w-0 flex-1" value={f.sort || dataset.sorts[0]} onValueChange={(v) => set('sort', v)} options={dataset.sorts.map((s) => ({ value: s, label: dataset.columns.find((c) => c.key === s)?.label || humanize(s) }))} />
                    <Segmented size="sm" label="Direction" value={(f.direction || 'desc') as 'asc' | 'desc'} onChange={(v) => set('direction', v)} options={[{ value: 'asc', label: 'Up', ariaLabel: 'Up, ascending' }, { value: 'desc', label: 'Down', ariaLabel: 'Down, descending' }]} />
                  </div>
                </Field>
              ) : null}
            </div>
            {spec.filters.includes('columns') ? (
              <fieldset className="mt-3">
                <legend className="mb-1.5 text-base font-medium text-ink">Columns</legend>
                <div className="flex flex-wrap gap-1.5">
                  {dataset.columns.filter((c) => c.key !== 'owner' || f.subject === 'unit').map((c) => {
                    const on = columns.includes(c.key);
                    return <button key={c.key} type="button" aria-pressed={on} onClick={() => set('columns', (on ? columns.filter((x) => x !== c.key) : [...columns, c.key]).join(','))}
                      className={cn('rounded-full border px-2.5 py-1 text-xs', on ? 'border-accent bg-accent-soft/60 text-ink' : 'border-line text-ink-2 hover:bg-surface-2')}>{c.label}</button>;
                  })}
                </div>
              </fieldset>
            ) : null}
            {!subjects.length ? <p className="mt-3 text-sm text-ink-2" role="note">This report is about a unit, and you have none whose shared records you may view. Your own reports are under Your record.</p> : null}
            <p className="mt-3 text-xs text-ink-3">{spec.needs}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => go(params)} loading={run.isFetching} data-tutorial="run-report" disabled={!subjects.length || Boolean(rangeBad) || (f.subject === 'member' && !f.user_id) || (f.subject === 'unit' && !f.unit_id)}><Play className="h-4 w-4" aria-hidden />Run report</Button>
              <Button onClick={() => setSaving(true)} disabled={!saveParams}><BookmarkPlus className="h-4 w-4" aria-hidden />Save these choices</Button>
            </div>
            {!saveParams && !rangeBad ? <p className="mt-2 text-xs text-ink-3" role="note">To save these choices, choose a period: a saved report keeps a period, not the dates in the link.</p> : null}
          </Panel>

          <ReportResult ran={ran} run={run} invalid={invalid} doc={doc} files={files} print={print} />
        </div>
      </div>
      <SaveDialog open={saving && Boolean(saveParams)} onOpenChange={setSaving} type={type} params={saveParams || params} units={units.filter((u) => can(identity, PERMISSIONS.VIEW_RECORDS, u.id) && identity?.unitIds.includes(u.id))} defaultUnit={f.subject === 'unit' ? f.unit_id : ''}
        onSaved={() => qc.invalidateQueries({ queryKey: ['report-center', 'definitions'] })} />
    </PageShell>
  );
}

/** A report's choices with what it starts on where they are not set: whom it is about, its period, its records. */
function withDefaults(form: Params, spec: ReportSpec, firstUnit: string | null): Params {
  const subject = spec.subjects.includes(form.subject as ReportSubject) ? form.subject : form.user_id && spec.subjects.includes('member') ? 'member' : spec.subjects.includes('self') ? 'self' : 'unit';
  return {
    ...form, subject,
    user_id: form.user_id || '', unit_id: form.unit_id || (subject === 'unit' ? firstUnit || '' : ''),
    period: form.period || spec.period || '', dataset: form.dataset || (spec.key === 'custom' ? 'activities' : ''),
  };
}

/** What the save box holds before anything is entered: no name, and shared with nobody. */
const UNNAMED = { name: '', share: false };

function SaveDialog({ open, onOpenChange, type, params, units, defaultUnit, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; type: ReportType; params: Params; units: Array<{ id: string; name: string; short_name: string | null }>; defaultUnit: string; onSaved: () => void }) {
  const toast = useToast();
  const [asked, setAsked] = useState(UNNAMED);
  const { name, share } = asked;
  const [unit, setUnit] = useState('');
  const [during, busy] = usePending(open);
  const [error, setError] = useState<string | null>(null);
  const target = unit || (units.some((u) => u.id === defaultUnit) ? defaultUnit : units[0]?.id || '');
  const save = () => during(async (here) => {
    setError(null);
    try {
      const { type: _type, ...rest } = params;
      await api.saveReportDefinition({ name, type, params: rest, visibility: share ? 'unit' : 'private', unit_id: share ? target : null });
      toast.success(`Saved ${name.trim()}.`); onSaved();
      if (here()) onOpenChange(false);
      // Closed meanwhile and opened again, the box keeps what was entered since.
      setAsked((now) => (now === asked ? UNNAMED : now));
    } catch (e) { if (here()) setError(api.fieldText(e, 'name')); else toast.error(api.errorText(e)); }
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title="Save these choices" description="The report, whom it is about and its filters, under a name. The records are read fresh each time it runs."
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name" error={error}><Input value={name} maxLength={80} onChange={(e) => setAsked({ name: e.target.value, share })} placeholder={[REPORT_SPECS[type].title, params.period === CUSTOM_PERIOD && params.from && params.to ? formatRange(params.from, params.to) : PERIOD_OPTIONS.find((p) => p.value === params.period)?.label].filter(Boolean).join(', ')} /></Field>
        {units.length ? <Switch checked={share} onChange={(v) => setAsked({ name, share: v })} label="Share with a unit" description="Its members see the choices and run it with their own authority. A shared report names no Marine." /> : null}
        {share ? <Field label="Unit"><Select value={target} onValueChange={setUnit} options={units.map((u) => ({ value: u.id, label: u.short_name || u.name }))} /></Field> : null}
      </div>
    </Dialog>
  );
}
