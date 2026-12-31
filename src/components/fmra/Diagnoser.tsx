import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, CheckCircle2, CircleHelp, Eye, FlaskConical, RotateCcw, Stethoscope } from 'lucide-react';
import { diagnose, sourceExamples, ERROR_OPTIONS, METHOD_LIST, NORMAL_LIST, type BalanceInput, type ErrorKind, type MethodKey, type NormalKey } from '../../../shared/fmra';
import { parseMoney, centsToInput } from '../../../shared/money';
import { PROCEDURES } from '../../../shared/procedures';
import { Button, Field, Input, NumberInput, Select, Switch } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { can, useIdentity } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';
import * as api from '@/lib/api';
import { cn, scrollMotion } from '@/lib/utils';
import LifecycleBars from './LifecycleBars';
import DiagnosisView from './DiagnosisView';

type Phase = 'commitment' | 'obligation' | 'delivered' | 'paid';
const PHASES: Array<{ key: Phase; label: string; hint: string }> = [
  { key: 'commitment', label: 'Commitment', hint: 'Requisition' },
  { key: 'obligation', label: 'Obligation', hint: 'Award' },
  { key: 'delivered', label: 'Delivered', hint: 'Receipt / accrual' },
  { key: 'paid', label: 'Paid', hint: 'Disbursement' },
];
const FIELD_OF: Record<Phase, string> = { commitment: 'commitment_amount', obligation: 'obligation_amount', delivered: 'delivered_amount', paid: 'paid_amount' };
const LIFECYCLE_PROCEDURES = new Set(['ocmt_research', 'udou_research', 'dou_research', 'oto_research']);

interface State { method: MethodKey | ''; values: Record<Phase, string>; shown: Record<Phase, boolean>; age: string; error: string }
const EMPTY: State = { method: '', values: { commitment: '', obligation: '', delivered: '', paid: '' }, shown: { commitment: true, obligation: true, delivered: true, paid: true }, age: '', error: '' };

/** The document a reading would open: its number, and the unit whose queue it goes to. */
interface Target { reference: string; unit: string }
const NEW_TARGET: Target = { reference: '', unit: 'private' };

/** What a reading names: an open condition, figures out of order (a later phase ahead of an earlier one), or nothing open. */
type Read = NormalKey | 'none' | 'abnormal';
const hash = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7);
const PRACTICE_KEY = 'vantage.diagnose.practice';
const TALLY_KEY = 'vantage.diagnose.tally';
const readStore = <T,>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; } };
const writeStore = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };

export default function Diagnoser() {
  const [s, setS] = useState<State>(EMPTY);
  const [example, setExample] = useState<string | null>(null);
  const examples = useMemo(() => sourceExamples(), []);
  const [practice, setPractice] = useState(() => readStore(PRACTICE_KEY, false));
  const [guess, setGuess] = useState<Read[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [tally, setTally] = useState(() => readStore(TALLY_KEY, { read: 0, matched: 0 }));
  // Kept here, not in the form it is typed in: that form goes while a figure is being corrected.
  const [target, setTarget] = useState<Target>(NEW_TARGET);
  const verdictRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setGuess([]); setRevealed(false); }, [s]);
  // The button that asked goes with the reading, so focus moves to the answer. One scroll brings it into view, not two.
  useEffect(() => {
    if (!revealed) return;
    verdictRef.current?.focus({ preventScroll: true });
    verdictRef.current?.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
  }, [revealed]);
  // In practice the examples are unnamed and shuffled, so choosing one does not give its answer away.
  const shown = useMemo(() => (practice ? [...examples].sort((a, b) => hash(a.id) - hash(b.id)) : examples), [examples, practice]);

  // Null is a figure the report did not show. One that cannot be read is refused instead, or it would pass for not shown.
  const input = useMemo<BalanceInput & { refused: Partial<Record<Phase, string>> }>(() => {
    const refused: Partial<Record<Phase, string>> = {};
    const cents = (p: Phase) => {
      if (!s.shown[p]) return null;
      const raw = s.values[p].trim();
      if (!raw) return null;
      const r = parseMoney(raw);
      if (!r.ok) { refused[p] = r.error; return null; }
      return r.cents;
    };
    const [kind, key] = s.error ? s.error.split(':') : [null, null];
    return {
      method: s.method || null,
      commitment: cents('commitment'), obligation: cents('obligation'), delivered: cents('delivered'), paid: cents('paid'),
      ageDays: s.age.trim() ? Number(s.age) : null,
      error: kind && key ? { kind: kind as ErrorKind, key } : null,
      refused,
    };
  }, [s]);
  const result = useMemo(() => diagnose(input), [input]);
  const toCorrect = PHASES.filter((p) => input.refused[p.key]).map((p) => p.label);
  const anyEntered = PHASES.some((p) => s.values[p.key].trim() || !s.shown[p.key]) || Boolean(s.error);
  const truth = useMemo<Read[]>(() => {
    if (!result.ok) return [];
    // As the reading shows it: each open condition, and the figures out of order when they are. Nothing open only where
    // the reading says so. An error label alone, or figures all zero, compare nothing: there is then no read to ask for.
    const open: Read[] = [...new Set(result.findings.map((f) => f.condition))];
    if (result.anomalies.length) open.push('abnormal');
    return open.length ? open : result.complete ? ['none'] : [];
  }, [result]);
  const matched = revealed && guess.length === truth.length && guess.every((g) => truth.includes(g));
  const reveal = () => {
    const ok = guess.length === truth.length && guess.every((g) => truth.includes(g));
    const next = { read: tally.read + 1, matched: tally.matched + (ok ? 1 : 0) };
    setTally(next); writeStore(TALLY_KEY, next); setRevealed(true);
  };
  const hidden = practice && !revealed && truth.length > 0;

  const load = (id: string) => {
    const ex = examples.find((e) => e.id === id);
    if (!ex) return;
    const fig = (v: number | null | undefined) => (v == null ? '' : centsToInput(v));
    setS({
      ...EMPTY,
      method: (ex.input.method || '') as MethodKey | '',
      values: { commitment: fig(ex.input.commitment), obligation: fig(ex.input.obligation), delivered: fig(ex.input.delivered), paid: fig(ex.input.paid) },
      shown: { commitment: ex.input.commitment != null, obligation: ex.input.obligation != null, delivered: ex.input.delivered != null, paid: ex.input.paid != null },
    });
    setExample(ex.explanation);
  };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <section className="card self-start p-5" aria-label="The figures" data-tutorial="diagnoser-figures">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-[-0.015em] text-ink"><Stethoscope className="h-4 w-4 text-accent" aria-hidden />Diagnose a balance</h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-3">Enter one document’s figures as the report shows them. Same document, line and scope for all four.</p>
          </div>
          <Button size="icon-sm" variant="ghost" aria-label="Clear" onClick={() => { setS(EMPTY); setExample(null); setTarget(NEW_TARGET); }}><RotateCcw className="h-3.5 w-3.5" /></Button>
        </div>

        <div className="mt-5 space-y-4">
          <Field label="Purchase method" hint="Decides which evidence proves each phase">
            <Select value={s.method} onValueChange={(v) => setS((p) => ({ ...p, method: v === 'none' ? '' : v as MethodKey }))} placeholder="Not known" options={[{ value: 'none', label: 'Not known' }, ...METHOD_LIST.map((m) => ({ value: m.key, label: m.name }))]} />
          </Field>
          <div className="well space-y-3 p-3.5">
            {PHASES.map((p) => (
              <Field key={p.key} label={p.label} hint={p.hint} error={input.refused[p.key]}>
                {/* Beside the box and not beside the whole field, so a refusal under the box leaves the two level. */}
                <div className="flex items-center gap-2">
                  <NumberInput className="min-w-0 flex-1" value={s.shown[p.key] ? s.values[p.key] : ''} disabled={!s.shown[p.key]} placeholder={s.shown[p.key] ? '0.00' : 'Not shown'}
                    onChange={(e) => { const v = e.target.value; setS((prev) => ({ ...prev, values: { ...prev.values, [p.key]: v } })); setExample(null); }} />
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-ink-3" title="The report shows a dash: no amount, which is not the same as zero.">
                    <input type="checkbox" checked={!s.shown[p.key]} onChange={(e) => { const hide = e.target.checked; setS((prev) => ({ ...prev, shown: { ...prev.shown, [p.key]: !hide } })); setExample(null); }} />
                    <span>Not shown<span className="sr-only"> ({p.label})</span></span>
                  </label>
                </div>
              </Field>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_7rem]">
            <Field label="Exact report error" hint="If you have one">
              <Select value={s.error} onValueChange={(v) => setS((p) => ({ ...p, error: v === 'none' ? '' : v }))} placeholder="None"
                options={[{ value: 'none', label: 'None' }, ...ERROR_OPTIONS.flatMap((g) => g.options.map((o) => ({ value: `${g.kind}:${o.key}`, label: `${g.report}: ${o.label}` })))]} />
            </Field>
            <Field label="Age (days)"><NumberInput value={s.age} onChange={(e) => setS((p) => ({ ...p, age: e.target.value.replace(/[^\d]/g, '') }))} placeholder="Optional" /></Field>
          </div>
          <Switch checked={practice} onChange={(v) => { setPractice(v); writeStore(PRACTICE_KEY, v); setRevealed(false); setGuess([]); }}
            label="Read it yourself first" description={tally.read ? `You have read ${tally.read} ${tally.read === 1 ? 'balance' : 'balances'} on this device and matched the reference on ${tally.matched}.` : 'Name the open condition before Vantage shows its reading. It is how the pattern sticks.'} />
        </div>

        <div className="mt-5 border-t border-line pt-4">
          <p className="eyebrow mb-2 flex items-center gap-1.5"><FlaskConical className="h-3 w-3" aria-hidden />The reference’s eight examples</p>
          <div className="flex flex-wrap gap-1.5">
            {shown.map((ex, i) => (
              <button key={ex.id} type="button" onClick={() => load(ex.id)} className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink-2 ring-1 ring-inset ring-line transition-colors hover:bg-surface-3 hover:text-ink">
                {practice ? `Example ${i + 1}` : `${ex.condition.toUpperCase()} ${ex.pattern}`}
              </button>
            ))}
          </div>
          {example && !hidden && <p className="mt-2 text-xs text-ink-3">Classroom example, not a live balance: {example}</p>}
        </div>
      </section>

      <section className="card min-w-0 p-5 sm:p-6" aria-live="polite" aria-label="The reading">
        {!anyEntered || !result.ok || toCorrect.length > 0 ? (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center">
            <LifecycleBars decorative figures={{ commitment: 100_000, obligation: 75_000, delivered: 40_000, paid: 25_000 }} className="w-full max-w-sm" />
            <p className="mt-6 text-lg font-semibold tracking-[-0.015em] text-ink">What is the balance telling you?</p>
            <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-3">{toCorrect.length ? `Correct ${listOf(toCorrect)} to see the reading.` : anyEntered && !result.ok ? result.error : 'Enter the figures, or load one of the reference’s examples. The reading follows the order the FMRAC teaches: condition and evidence first, then the supported next action.'}</p>
          </div>
        ) : (
          <>
            <LifecycleBars figures={{ commitment: input.commitment ?? null, obligation: input.obligation ?? null, delivered: input.delivered ?? null, paid: input.paid ?? null }} travel={s.method === 'tdy'} quiz={hidden} />
            {hidden ? <YourRead guess={guess} setGuess={setGuess} onReveal={reveal} /> : (
              <>
                {practice && truth.length > 0 && <div ref={verdictRef} tabIndex={-1} className="scroll-mt-24 rounded-xl"><Verdict matched={matched} guess={guess} truth={truth} /></div>}
                <div className="mt-6"><DiagnosisView d={result} /></div>
                {result.procedure && <OpenCase procedure={result.procedure} input={input} method={s.method} target={target} setTarget={setTarget} />}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}

const listOf = (labels: string[]) => (labels.length < 2 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`);
const readLabel = (r: Read) => (r === 'none' ? 'nothing open' : r === 'abnormal' ? 'an abnormal pattern' : NORMAL_LIST.find((c) => c.key === r)?.abbr || r);

function YourRead({ guess, setGuess, onReveal }: { guess: Read[]; setGuess: (g: Read[]) => void; onReveal: () => void }) {
  const toggle = (r: Read) => setGuess(r === 'none' ? (guess.includes('none') ? [] : ['none']) : guess.includes(r) ? guess.filter((g) => g !== r) : [...guess.filter((g) => g !== 'none'), r]);
  return (
    <div className="mt-6 animate-fade-in rounded-2xl bg-surface-2/70 p-5 ring-1 ring-inset ring-line">
      <p className="flex items-center gap-2 text-md font-semibold text-ink"><CircleHelp className="h-4 w-4 text-accent" aria-hidden />Your read first</p>
      <p className="mt-1 text-sm leading-relaxed text-ink-2">Which conditions are open on this document? Pick every one that applies, then compare with the reference.</p>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Your read">
        {[...NORMAL_LIST.map((c) => ({ key: c.key as Read, label: c.abbr, title: c.name })), { key: 'abnormal' as Read, label: 'Abnormal pattern', title: 'A later phase is ahead of an earlier one' }, { key: 'none' as Read, label: 'Nothing open', title: 'The figures close' }].map((o) => (
          <button key={o.key} type="button" title={o.title} aria-pressed={guess.includes(o.key)} onClick={() => toggle(o.key)}
            className={cn('rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset transition-colors', guess.includes(o.key) ? 'bg-accent text-accent-ink ring-accent' : 'bg-surface text-ink-2 ring-line hover:bg-surface-3 hover:text-ink')}>{o.label}</button>
        ))}
      </div>
      <Button className="mt-4" variant="primary" disabled={!guess.length} onClick={onReveal}><Eye className="h-4 w-4" />Show the reference’s reading</Button>
    </div>
  );
}

function Verdict({ matched, guess, truth }: { matched: boolean; guess: Read[]; truth: Read[] }) {
  if (!guess.length) return null;
  return (
    <div role="status" className={cn('mt-6 flex items-start gap-2.5 rounded-xl p-3.5 text-sm ring-1 ring-inset', matched ? 'bg-good/10 text-ink ring-good/30' : 'bg-warn/10 text-ink ring-warn/30')}>
      <CheckCircle2 className={cn('mt-0.5 h-4 w-4 shrink-0', matched ? 'text-good' : 'text-warn')} aria-hidden />
      <span>{matched
        ? <>Your read matches the reference: <strong>{truth.map(readLabel).join(' and ')}</strong>.</>
        : <>You read <strong>{guess.map(readLabel).join(' and ')}</strong>; the reference reads <strong>{truth.map(readLabel).join(' and ')}</strong>. The arithmetic below shows where the difference sits.</>}</span>
    </div>
  );
}

function OpenCase({ procedure, input, method, target, setTarget }: { procedure: string; input: BalanceInput; method: MethodKey | ''; target: Target; setTarget: (t: Target) => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const { reference, unit } = target;
  const [busy, setBusy] = useState(false);
  const def = PROCEDURES[procedure];
  if (!def) return null;
  const lifecycle = LIFECYCLE_PROCEDURES.has(procedure);
  const open = async () => {
    setBusy(true);
    try {
      let item;
      try {
        const title = `${def.short}: ${reference.trim()}`;
        item = await api.createWorkItem({ title, reference: reference.trim(), visibility: unit === 'private' ? 'private' : 'unit', unit_id: unit === 'private' ? null : unit });
      } catch (e) { toast.error(api.errorText(e)); return; }
      // The document exists from here on. A later step that fails still opens it, since pressing again would make a second.
      const rest = lifecycle ? 'its procedure and figures were' : 'its procedure was';
      let failed = `The document is open, but you have not claimed it, and ${rest} not recorded.`;
      try {
        await api.claimWorkItem(item.id, item.version);
        failed = `The document is open and in your hands, but ${rest} not recorded.`;
        await api.applyProcedure(item.id, procedure);
        if (lifecycle) {
          const toRecord: Array<{ key: string; name: string; entry: Record<string, unknown> }> = PHASES.map((p) => {
            const cents = input[p.key];
            return { key: p.key, name: p.label, entry: { field: FIELD_OF[p.key], ...(cents == null ? { not_shown: true } : { amount: centsToInput(cents) }) } };
          });
          if (method) toRecord.unshift({ key: 'm', name: 'Purchase method', entry: { field: 'purchase_method', value_text: method } });
          for (const [i, o] of toRecord.entries()) {
            failed = `The document is open and in your hands, but these were not recorded: ${listOf(toRecord.slice(i).map((x) => x.name))}.`;
            await api.recordEntry(item.id, { kind: 'observation', ...o.entry, step: 'observe_balances', system: 'OAS' }, `diag-${item.id}-${o.key}`);
          }
        }
        toast.success(lifecycle ? 'The document is open and in your hands, with the figures recorded as you read them.' : 'The document is open and in your hands, with its steps ready.');
      } catch (e) { toast.error(`${failed} ${api.errorText(e)}`); }
      navigate(`/work/items/${item.id}`);
    } finally { setBusy(false); }
  };
  // A unit's queue only where the person may post work to it (the server's rule); Private to me always.
  const units = (identity?.memberships || []).filter((m) => can(identity, PERMISSIONS.CREATE_SHARED_WORK, m.unit_id));
  return (
    <div className="mt-6 rounded-2xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line">
      <p className="text-sm font-semibold text-ink">Work it as a document</p>
      <p className="mt-0.5 text-xs text-ink-3">Opens a document under <span className="font-medium text-ink-2">{def.title}</span>, with {lifecycle ? 'these figures recorded as read from OAS' : 'its steps ready'}, in your hands. The procedure keeps the order; you decide.</p>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
        <Field label="Document number"><Input maxLength={200} value={reference} onChange={(e) => setTarget({ ...target, reference: e.target.value })} placeholder="e.g. M67854-26-RC-00112" /></Field>
        <Field label="Where it goes">
          <Select value={unit} onValueChange={(v) => setTarget({ ...target, unit: v })} options={[{ value: 'private', label: 'Private to me' }, ...units.map((m) => ({ value: m.unit_id, label: m.unit_short || m.unit_name }))]} />
        </Field>
        <Button variant="primary" loading={busy} disabled={!reference.trim()} onClick={open} className={cn('rounded-full pr-1.5')} data-tutorial="diagnoser-open-case">
          Open the document<span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15"><ArrowUpRight className="h-3.5 w-3.5" /></span>
        </Button>
      </div>
    </div>
  );
}
