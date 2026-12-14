import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, ArrowUpRight, CalendarClock, ChartNoAxesColumn, CheckCheck, ChevronLeft, ChevronRight,
  CircleAlert, FileSpreadsheet, Inbox, ListChecks, RefreshCw, Search, UserRound, UserRoundPlus, X,
} from 'lucide-react';
import { useWorkItem, type Identity, type UnitView } from '@/lib/queries';
import { listWorkItems, claimWorkItem, errorText } from '@/lib/api';
import { STAGE_LABEL, type Stage } from '../../../shared/caseModel';
import { DESK_FILTERS, type DeskFilter, type WorkItemListEntry } from '../../../shared/api/work';
import { useToast } from '@/components/ui/toast';
import './financeDesk.css';

const filterInfo = {
  open: ['All open', Inbox], mine: ['Assigned to me', UserRound], overdue: ['Past due', CalendarClock],
  review: ['To verify', CheckCheck], blocked: ['Blocked', CircleAlert], waiting: ['Waiting', ListChecks],
  unassigned: ['Unassigned', UserRoundPlus],
} as const;

const cash = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const date = (d: string | null) => d ? new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z')) : 'No date';
const ref = (r: WorkItemListEntry) => r.reference || r.natural_key;
const owner = (r: WorkItemListEntry) => r.claimed_by ? [r.holder_rank, r.holder_name].filter(Boolean).join(' ') || 'Assigned' : 'Unassigned';
const dollars = (r: WorkItemListEntry) => r.amount == null ? 'No amount' : cash.format(r.amount);
const perPage = 8;
const stage = (r: WorkItemListEntry) => STAGE_LABEL[r.stage as Stage] ?? r.state.replaceAll('_', ' ');
const reason = (r: WorkItemListEntry, day: string) => {
  if (r.source_changed_at) return 'Review the updated source before relying on earlier figures.';
  if (r.stage === 'blocked') return r.blocked_reason || 'Resolve the blocker or identify who can remove it.';
  if (r.stage === 'verification_required') return 'Check the recorded outcome and supporting evidence.';
  if (r.stage === 'waiting') return 'Follow up on ' + (r.waiting_category?.replaceAll('_', ' ') || 'the pending response') + '.';
  if (!r.claimed_by) return 'Assign an owner before work begins.';
  if (r.due_date && r.due_date < day) return 'Past due. Review the next action with the owner.';
  return 'Continue from the last recorded step.';
};

interface DeskState { filter: DeskFilter; selected?: string; page: number; search: string; sort: string; brief: boolean }
const empty = { page: 0, search: '', sort: 'due_date', brief: false };

export function FinanceDesk({ identity, view }: { identity: Identity; view: UnitView }) {
  const lead = identity.demo ? identity.demo.workspace?.persona === 'leader' : view.level === 'full';
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const initial: DeskState = { ...empty, filter: lead ? 'review' : 'mine' };
  const state: DeskState = location.state?.deskScope === view.id ? location.state.desk : initial;
  const { page, sort, filter, search, selected, brief } = state;
  const [input, setInput] = useState(search);
  // Keep the query and selection on this history entry. No financial identifiers in the URL.
  const set = (patch: Partial<DeskState>) => navigate(location.pathname + location.search, {
    replace: true, state: { deskScope: view.id, desk: { ...state, selected: undefined, page: 0, ...patch } },
  });
  const params = { desk: filter, unit_id: view.id, sort, direction: sort === 'due_date' ? 'asc' : 'desc',
    limit: perPage, offset: page * perPage, q: search || undefined };
  const result = useQuery({ queryKey: ['work-items', params, identity.user.id],
    queryFn: ({ signal }) => listWorkItems(params, { signal }), staleTime: 0, refetchInterval: 60000 });
  const data = result.data;
  const summary = data?.desk;
  const rows = data?.items ?? [];
  const row = rows.find((r) => r.id === selected) ?? rows[0];
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['work-items'] }); };
  const find = (q: string) => { setInput(q); set({ search: q.trim(), filter: 'open', brief: false }); };
  const choose = (f: DeskFilter) => set({ filter: f, brief: false });
  const order: DeskFilter[] = lead ? ['open', 'review', 'overdue', 'blocked', 'unassigned', 'waiting', 'mine'] : [...DESK_FILTERS];
  const demo = identity.demo;
  return <div className="page finance-desk">
    <header className="fd-header">
      <div><div className="fd-kicker">{view.short_name || view.name} <span> / </span> {lead ? 'Section lead' : 'Analyst'}</div>
        <h1>{brief ? 'Section brief' : 'Financial cases'}</h1></div>
      <div className="fd-actions">
        <Link to="/?view=personal">Personal view</Link>
        <button type="button" className="fd-btn" onClick={() => set({ brief: !brief, selected, page })}><ChartNoAxesColumn size={16} />{brief ? 'Back to cases' : 'Section brief'}</button>
        <Link to="/work/queue?import=1" className="fd-btn fd-primary"><FileSpreadsheet size={16} />Import</Link>
      </div>
    </header>
    {demo && !brief && <div className="fd-scenario">
      <div><strong>Try a two-way match</strong><span>{demo.flagship.reference} · Review the award, invoices and funding balance.</span></div>
      <button type="button" onClick={() => find(demo.flagship.reference)}>Find sample case <ArrowRight size={15} /></button>
    </div>}
    {result.isError && <div role="alert" className="fd-notice">Latest queue unavailable. {data ? 'Showing the last successful refresh.' : errorText(result.error)} <button type="button" onClick={refresh}>Retry</button></div>}
    <div className="fd-scope">
      <span>{view.name} · Shared open cases only{search && <> · Matching “{search}” <button type="button" onClick={() => find('')}>Clear search</button></>}</span>
      <button type="button" onClick={refresh} disabled={result.isFetching} aria-label="Refresh cases"><RefreshCw size={13} />{result.isFetching ? 'Refreshing' : 'Updated ' + new Date(result.dataUpdatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</button>
    </div>
    <div className="fd-metrics" role="group" aria-label="Filter cases">
      {order.map((key) => {
        const [label, Icon] = filterInfo[key];
        return <button type="button" key={key} aria-pressed={filter === key && !brief} onClick={() => choose(key)}>
          <span><Icon size={15} />{label}</span><strong>{summary?.counts[key]?.toLocaleString() ?? '–'}</strong>
        </button>;
      })}
    </div>
    {brief && summary ? <section className="fd-card fd-brief">
      <h2>{view.short_name || view.name} · {summary.day}</h2>
      <p>{summary.counts.open} shared cases are open. {summary.counts.overdue} are overdue, {summary.counts.blocked} are blocked and {summary.counts.review} await verification.</p>
      <p>These groups can overlap. Select any bar to review its cases. Changes in a source file alone do not verify outcomes.</p>
      {(['overdue', 'blocked', 'review', 'waiting', 'unassigned'] as const).map((key) =>
        <button type="button" key={key} onClick={() => choose(key)}><span>{filterInfo[key][0]}</span>
          <progress value={summary.counts[key]} max={summary.counts.open || 1} /><b>{summary.counts[key]}</b></button>)}
      <div className="fd-actions"><Link to="/work/error-reports" className="fd-btn">Compare reports</Link><Link to="/reports" className="fd-btn fd-primary">Open Report Studio <ArrowUpRight size={15} /></Link></div>
    </section> : <div className="fd-columns">
      <section className="fd-card fd-list" aria-label="Case results">
        <div className="fd-tools">
          <form onSubmit={(e) => { e.preventDefault(); find(input); }}>
            <button type="submit" aria-label="Search all open cases"><Search size={17} /></button>
            <input type="search" value={input} maxLength={200} aria-label="Reference or title" placeholder="Find a reference or title" onChange={(e) => setInput(e.target.value)} />
            {(input || search) && <button type="button" aria-label="Clear search" onClick={() => find('')}><X size={15} /></button>}
          </form>
          <select aria-label="Sort cases" value={sort} onChange={(e) => set({ sort: e.target.value })}>
            <option value="due_date">Earliest due</option><option value="amount">Highest amount</option><option value="updated_at">Last updated</option>
          </select>
        </div>
        <div className="fd-labels"><span>Case / owner</span><span>Stage</span><span>Due</span><span>Amount</span></div>
        {result.isPending && <p role="status" className="fd-notice">Loading shared cases…</p>}
        {data && !rows.length && <div className="fd-notice"><h2>{page ? 'This page is now empty' : 'No cases match this view'}</h2><button type="button" onClick={() => find('')}>Show all open cases</button></div>}
        {rows.map((r) =>
          <button type="button" key={r.id} className="fd-row" aria-pressed={row?.id === r.id} onClick={() => {
            set({ selected: r.id, page });
            if (window.matchMedia('(max-width: 1150px)').matches)
              requestAnimationFrame(() => document.querySelector<HTMLElement>('.fd-inspector')?.focus());
          }}>
            <span><b>{ref(r)}</b><small>{owner(r)}</small></span>
            <span><i data-stage={r.stage}>{stage(r)}</i></span>
            <span className={r.due_date && summary && r.due_date < summary.day ? 'fd-late' : ''}>{date(r.due_date)}</span>
            <span>{dollars(r)}</span>
          </button>)}
        {data && <footer className="fd-pages"><span aria-live="polite">{data.total ? (page * perPage + 1) + '–' + (page * perPage + rows.length) + ' of ' + data.total : '0'} · {filterInfo[filter][0]}</span>
          <button type="button" aria-label="Previous page" disabled={!page} onClick={() => set({ page: page - 1 })}><ChevronLeft size={16} /></button>
          <button type="button" aria-label="Next page" disabled={(page + 1) * perPage >= data.total} onClick={() => set({ page: page + 1 })}><ChevronRight size={16} /></button>
        </footer>}
      </section>
      {row && summary && <Inspector key={row.id} row={row} day={summary.day} refresh={refresh} />}
    </div>}
    <div className="fd-bottom"><span>Dates follow your Vantage calendar. Filters can overlap.</span><Link to="/work/queue">Full queue <ArrowRight size={14} /></Link></div>
  </div>;
}

function Inspector({ row, day, refresh }: { row: WorkItemListEntry; day: string; refresh: () => void }) {
  const detail = useWorkItem(row.id);
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const c = detail.data?.case;
  const next = c?.procedure?.steps.find((s) => s.key === c.progress?.next);
  const resolution = c?.resolution;
  const stale = detail.data && detail.data.item.version !== row.version;
  async function claim() {
    setBusy(true);
    try {
      await claimWorkItem(row.id, row.version);
      toast.success('Assigned to you. Open the case to begin.');
      await qc.invalidateQueries();
    } catch (e) { toast.error(errorText(e)); refresh(); void detail.refetch(); }
    finally { setBusy(false); }
  }
  return <aside tabIndex={-1} className="fd-card fd-inspector" aria-label="Case details">
    <header><div className="fd-kicker">Selected case</div><h2>{ref(row)}</h2>
      <p>{row.diagnosis?.headline || row.title}</p></header>
    <div className="fd-body">
      <div className="fd-open">
        {!row.claimed_by && c?.permissions.claim && !stale && <button className="fd-btn" type="button" disabled={busy} onClick={claim}>{busy ? 'Claiming…' : 'Claim'}</button>}
        <Link to={'/work/items/' + row.id} state={{ fromDesk: true }} className="fd-btn fd-primary">Open case <ArrowRight size={16} /></Link>
      </div>
      <div className="fd-pair"><div><small>Amount</small><b>{dollars(row)}</b></div><div><small>Due</small><b>{row.due_date || 'No date'}</b></div></div>
      <div><h3>Next action</h3><strong>{next?.title || stage(row)}</strong><p>{reason(row, day)}</p></div>
      {detail.isPending && <p role="status">Checking evidence…</p>}
      {detail.isError && <p role="alert">Case details unavailable. <button type="button" onClick={() => detail.refetch()}>Retry</button></p>}
      {stale && <button type="button" onClick={() => { refresh(); void detail.refetch(); }}>Case changed. Refresh before acting.</button>}
      {resolution && !stale && <div><h3>Closure evidence</h3>
        <p>{resolution.met.ok ? 'Required outcome verified.' : 'Evidence still needed'}</p>
        <ul>{!resolution.met.check && resolution.checks.length > 0 && <li>{resolution.checks.map((m) => m.label).join(' or ')}</li>}{resolution.met.missing.map((m) => <li key={m.check}>{m.label}</li>)}</ul>
        {resolution.second_person.required && <small>{resolution.second_person.you_verified ? 'Another reviewer must close this case.' : 'Independent review required.'}</small>}
      </div>}
    </div>
  </aside>;
}
