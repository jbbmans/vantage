import { monitorEventLoopDelay } from 'node:perf_hooks';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Database } from 'better-sqlite3';
import { startApp, PASSWORD, type TestApp } from './helpers.ts';
import { newId } from '../../server/lib/ids.ts';
import { PROCEDURE_LIST } from '../../shared/procedures.ts';

/**
 * The performance harness: each scenario seeds an in-memory instance at a fixed scale, then times one request through
 * the real route, counting the SQL statements it runs and the longest stretch the event loop was held. Budgets are in
 * scripts/perf-budget.json; `node scripts/perf.ts` prints every figure against its budget, and perfBudgets.test.ts
 * fails when one is over. The bundle budget reads the built documents in dist/.
 */

export const ROOT = join(import.meta.dirname, '..', '..');
export const BUDGET_FILE = join(ROOT, 'scripts', 'perf-budget.json');

export interface Measurement { ms: number; statements: number; stallMs: number }
/**
 * A scenario's budget. One that scales with rows (an import) names the rows it is set for and the statements each row
 * adds, so a smaller run is held to the same ceiling at its own size.
 */
export interface ScenarioBudget { scale: string; ms?: number; statements?: number; stallMs?: number; rows?: number; statementsPerRow?: number }
export interface BundleBudget { js: number; css: number }
export interface PerfBudget { scenarios: Record<string, ScenarioBudget>; bundles: Record<string, BundleBudget> }

export const readBudget = (): PerfBudget => JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as PerfBudget;

async function countingStatements<T>(db: Database, work: () => Promise<T>): Promise<{ result: T; statements: number }> {
  const proto = Object.getPrototypeOf(db.prepare('SELECT 1')) as Record<'run' | 'get' | 'all' | 'iterate', (...args: unknown[]) => unknown>;
  const methods = ['run', 'get', 'all', 'iterate'] as const;
  const saved = methods.map((m) => proto[m]);
  let statements = 0;
  methods.forEach((m, i) => { proto[m] = function counted(this: unknown, ...args: unknown[]) { statements += 1; return saved[i].apply(this, args); }; });
  try {
    return { result: await work(), statements };
  } finally {
    methods.forEach((m, i) => { proto[m] = saved[i]; });
  }
}

/**
 * One request measured: the time it took, the statements it ran, and the longest the event loop went without a turn
 * meanwhile (what every other request waited). The request is made over HTTP to the app in this process, so the server's
 * handler and the client share one loop, as a busy server's requests do.
 */
export async function measure(app: TestApp, work: () => Promise<unknown>): Promise<Measurement> {
  const loop = monitorEventLoopDelay({ resolution: 1 });
  loop.enable();
  try {
    const started = performance.now();
    const { statements } = await countingStatements(app.ctx.db, async () => { await work(); });
    const ms = performance.now() - started;
    return { ms: round(ms), statements, stallMs: round(loop.max / 1e6) };
  } finally { loop.disable(); }
}

/**
 * The median of `runs` measurements, figure by figure, after one run that is not measured: it prepares the statements
 * and touches the session, which a slow machine's seeding could otherwise leave to the first measured run. Statements
 * are the most any run ran.
 */
export async function measureMedian(app: TestApp, runs: number, work: () => Promise<unknown>): Promise<Measurement> {
  await work();
  const all: Measurement[] = [];
  for (let i = 0; i < runs; i += 1) all.push(await measure(app, work));
  const mid = (pick: (m: Measurement) => number) => { const s = all.map(pick).sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  return { ms: mid((m) => m.ms), statements: Math.max(...all.map((m) => m.statements)), stallMs: mid((m) => m.stallMs) };
}

const round = (n: number) => Math.round(n * 10) / 10;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  if (r.status !== status) throw new Error(`expected ${status}, got ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}

const dayBefore = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** `count` people seated in `unitId`, every fourth an NCO, the rest Marines: the roster a candidate list walks. */
function seatPeople(db: Database, unitId: string, count: number, prefix: string): string[] {
  const at = new Date().toISOString();
  const user = db.prepare(`INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, created_at, updated_at) VALUES (?, ?, 'x', ?, ?, 'Cpl', ?, ?)`);
  const seat = db.prepare('INSERT INTO unit_members (unit_id, user_id, billet, is_primary, joined_at) VALUES (?, ?, NULL, 1, ?)');
  const role = db.prepare('INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, NULL, ?)');
  const ids: string[] = [];
  db.transaction(() => {
    for (let i = 0; i < count; i += 1) {
      const id = newId();
      ids.push(id);
      user.run(id, `${prefix}${i}`, `First${i}`, `Last${i}`, at, at);
      seat.run(unitId, id, at);
      role.run(id, `${unitId}:${i % 4 === 0 ? 'nco' : 'marine'}`, unitId, at);
    }
  })();
  return ids;
}

export interface Scenario {
  name: string;
  /** What a person waits on, in a line. */
  what: string;
  /** The rows it makes, for a scenario whose budget scales with them. */
  rows?: number;
  run: (opts: { runs: number }) => Promise<Measurement>;
}

/** Work held by the operator in G8, a unit of 300 people: who it can be handed to. */
const handoffCandidates: Scenario = {
  name: 'handoff-candidates',
  what: 'Hand off one case in a unit of 300 people',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      seatPeople(app.ctx.db, 'G8', 300, 'handoff');
      const item = await ok(app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8', title: 'Reconcile the travel claim', reference: 'PERF-1' } }), 201);
      return await measureMedian(app, runs, () => ok(app.call('GET', `/api/work/items/${item.id}/handoff-candidates`, { token: op.token })));
    } finally { await app.close(); }
  },
};

/** A battalion in one unit: the roster the Personnel page opens, every member in one answer (the page shows 100 at a time). */
const battalionRoster: Scenario = {
  name: 'battalion-roster',
  what: 'Open the roster of a unit of 1,200 Marines',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      seatPeople(app.ctx.db, 'G8', 1200, 'bn');
      return await measureMedian(app, runs, () => ok(app.call('GET', '/api/org/units/G8/overview?roster=1', { token: op.token })));
    } finally { await app.close(); }
  },
};

/** The same unit, a full bulk selection: who all of it can be handed to. */
const bulkHandoffCandidates: Scenario = {
  name: 'bulk-handoff-candidates',
  what: 'Hand off 100 selected cases in a unit of 300 people',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      seatPeople(app.ctx.db, 'G8', 300, 'bulk');
      const ids: string[] = [];
      for (let i = 0; i < 100; i += 1) ids.push((await ok(app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8', title: `Reconcile claim ${i}`, reference: `PERF-B${i}` } }), 201)).id);
      return await measureMedian(app, runs, () => ok(app.call('POST', '/api/work/bulk/candidates', { token: op.token, body: { ids } })));
    } finally { await app.close(); }
  },
};

/**
 * A leader's goal list: 60 goals over different windows, a third of them measured across the unit, over 3,000 of their
 * own entries and 6,000 shared in the unit.
 */
const goalList: Scenario = {
  name: 'goal-list',
  what: 'Open Goals with 60 goals over 3,000 own and 6,000 unit entries',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      const people = seatPeople(app.ctx.db, 'G8', 20, 'goal');
      const at = new Date().toISOString();
      const entry = app.ctx.db.prepare(`INSERT INTO activities (id, user_id, unit_id, date, title, category, eval_area, quantity, unit_label, dollar_amount, dollar_type, status, visibility, created_at, updated_at, version)
                                       VALUES (?, ?, 'G8', ?, ?, ?, 'Leadership', ?, 'ULOs', ?, 'obligated', 'completed', ?, ?, ?, 1)`);
      app.ctx.db.transaction(() => {
        for (let i = 0; i < 3000; i += 1) entry.run(newId(), op.id, dayBefore(i % 700), `Cleared obligations ${i}`, i % 2 ? 'Fiscal & Financial' : 'Readiness', (i % 9) + 1, (i * 37) % 5000, i % 3 ? 'unit' : 'private', at, at);
        for (let i = 0; i < 6000; i += 1) entry.run(newId(), people[i % people.length], dayBefore(i % 700), `Shared work ${i}`, 'Fiscal & Financial', (i % 5) + 1, (i * 13) % 4000, 'unit', at, at);
      })();
      for (let i = 0; i < 60; i += 1) {
        const span = 30 + (i % 6) * 60;
        const unitWide = i % 3 === 0;
        await ok(app.call('POST', '/api/records/goals', {
          token: op.token,
          body: {
            title: `Goal ${i}`, status: 'active', period_start: dayBefore(span), period_end: dayBefore(-30),
            metric_id: i % 2 ? 'quantity:ulo' : 'money:obligated', direction: 'increase', baseline_value: 0, target_value: 1000, aggregation: 'sum',
            unit_label: 'ULOs', visibility: unitWide ? 'unit' : 'private', ...(unitWide ? { unit_id: 'G8', measure_scope: 'unit' } : {}),
          },
        }), 201);
      }
      return await measureMedian(app, runs, () => ok(app.call('GET', '/api/records/goals', { token: op.token })));
    } finally { await app.close(); }
  },
};

/** A unit's figures at All time over 50,000 shared entries, as the team dashboard asks for them. */
const unitMetrics: Scenario = {
  name: 'unit-metrics',
  what: 'Unit figures at All time over 50,000 shared entries',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      sharedEntries(app.ctx.db, seatPeople(app.ctx.db, 'G8', 100, 'metric'), 50_000);
      return await measureMedian(app, runs, () => ok(app.call('GET', '/api/metrics?unit_id=G8&period=all', { token: op.token })));
    } finally { await app.close(); }
  },
};

/** `count` shared entries in G8 by `people`, over four years, as a unit's figures and its export read them. */
function sharedEntries(db: Database, people: string[], count: number) {
  const at = new Date().toISOString();
  const categories = ['Fiscal & Financial', 'Training & Education', 'Readiness', 'Administration'];
  const areas = ['MOS / Mission Accomplishment', 'Leadership', 'Individual Character'];
  const entry = db.prepare(`INSERT INTO activities (id, user_id, unit_id, date, title, category, eval_area, quantity, unit_label, dollar_amount, dollar_type, status, visibility, created_at, updated_at, version)
                            VALUES (?, ?, 'G8', ?, ?, ?, ?, ?, ?, ?, ?, 'completed', 'unit', ?, ?, 1)`);
  db.transaction(() => {
    for (let i = 0; i < count; i += 1) {
      entry.run(newId(), people[i % people.length], dayBefore((i * 7) % 1460), `Reconciled obligations ${i}`, categories[i % 4], areas[i % 3],
        (i % 50) + 1, ['ULOs', 'documents', 'claims'][i % 3], ((i * 137) % 100_000) / 10, ['obligated', 'reviewed', 'saved'][i % 3], at, at);
    }
  })();
  db.exec('ANALYZE');
}

/**
 * A unit's shared records as one file, every date, over 50,000 shared entries (about 30 MB): read in batches into a spool
 * and streamed from disk. The longest the loop is held is the snapshot of one table's ids.
 */
const unitExport: Scenario = {
  name: 'unit-export',
  what: 'A unit export of every date over 50,000 shared entries',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      sharedEntries(app.ctx.db, seatPeople(app.ctx.db, 'G8', 100, 'export'), 50_000);
      return await measureMedian(app, runs, async () => {
        const file = await app.call('GET', '/api/org/units/G8/export', { token: op.token, binary: true });
        if (file.status !== 200 || file.buffer!.length !== Number(file.headers.get('content-length'))) throw new Error(`expected the whole file, got ${file.status} with ${file.buffer!.length} bytes`);
      });
    } finally { await app.close(); }
  },
};

/**
 * `count` open documents shared with G8, as imports leave them: from ten sheets with a column mapping each, most of them
 * held by one of `people` and most under a procedure, due over four months, with two entries each.
 */
function sharedDocuments(db: Database, ownerId: string, people: string[], count: number) {
  const at = new Date().toISOString();
  const file = db.prepare("INSERT INTO source_files (id, user_id, unit_id, filename, content_type, kind, byte_size, sha256, content, created_at) VALUES (?, ?, 'G8', ?, 'text/csv', 'delimited', 1, ?, x'00', ?)");
  const job = db.prepare("INSERT INTO import_jobs (id, source_file_id, user_id, unit_id, sheet_name, mapping, status, created_at, updated_at) VALUES (?, ?, ?, 'G8', 'Sheet1', ?, 'completed', ?, ?)");
  const mapping = JSON.stringify({ Document: 'reference', Obligated: 'obligation', Delivered: 'delivered', Paid: 'paid' });
  const sheets = Array.from({ length: 10 }, (_, i) => {
    const ids = { file: newId(), job: newId() };
    file.run(ids.file, ownerId, `open-documents-${i}.csv`, `perf-${i}`, at);
    job.run(ids.job, ids.file, ownerId, mapping, at, at);
    return ids;
  });
  const stages = [['open', 'not_started'], ['in_progress', 'researching'], ['waiting', 'waiting'], ['waiting', 'blocked']];
  const document = db.prepare(`INSERT INTO work_items (id, unit_id, owner_id, visibility, source_file_id, import_job_id, natural_key, row_hash, source_row, title, reference, due_date, amount, state, stage, procedure_key, data, claimed_by, claimed_at, created_at, updated_at)
                               VALUES (?, 'G8', ?, 'unit', ?, ?, ?, 'x', ?, 'Reconcile the travel claim', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const event = db.prepare("INSERT INTO work_events (id, work_item_id, unit_id, actor_id, kind, body, occurred_at, created_at) VALUES (?, ?, 'G8', ?, ?, ?, ?, ?)");
  db.transaction(() => {
    for (let i = 0; i < count; i += 1) {
      const id = newId();
      const sheet = sheets[i % sheets.length];
      const [state, stage] = stages[i % stages.length];
      const holder = i % 5 ? people[i % people.length] : null;
      const cells = { Document: `PERF-Q${i}`, Obligated: String((i * 137) % 9000), Delivered: String((i * 91) % 9000), Paid: '0' };
      document.run(id, ownerId, sheet.file, sheet.job, cells.Document, i, cells.Document, dayBefore(((i * 37) % 120) - 60), (i * 137) % 9000, state, stage,
        i % 6 ? PROCEDURE_LIST[i % PROCEDURE_LIST.length].key : null, JSON.stringify(cells), holder, holder && at, at, at);
      const actor = people[(i * 7) % people.length];
      const when = `${dayBefore(1 + (i % 25))}T15:00:00.000Z`;
      event.run(newId(), id, actor, 'observation', JSON.stringify({ field: 'umt_amount', cents: i * 100, display: `$${i}` }), when, when);
      event.run(newId(), id, actor, 'verification', JSON.stringify({ check: 'condition_cleared', result: i % 3 ? 'verified' : 'not_verified', reference: 'Report line' }), when, when);
    }
  })();
  db.exec('ANALYZE');
}

/** What a leader's Today and Workload read: the unit's open work, and each Marine's share of it by name. */
const teamWorkload: Scenario = {
  name: 'team-workload',
  what: 'Workload of a unit of 300 people over 5,000 open documents',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      sharedDocuments(app.ctx.db, op.id, seatPeople(app.ctx.db, 'G8', 300, 'load'), 5000);
      return await measureMedian(app, runs, async () => {
        const w = await ok(app.call('GET', '/api/work/workload?unit_id=G8', { token: op.token }));
        const sum = (key: string) => (w.members as Array<Record<string, number>>).reduce((n, m) => n + m[key], 0);
        const read = [w.section.open, w.members.length, sum('assigned'), sum('research_actions'), sum('verification_actions')].join(', ');
        if (read !== '5000, 301, 4000, 5000, 5000') throw new Error(`the workload answered ${read}`);
      });
    } finally { await app.close(); }
  },
};

/** The queue as it opens: 200 rows of 5,000, soonest due first, each with its holder, its sheet and its reading. */
const queuePage: Scenario = {
  name: 'queue-page',
  what: 'Open the queue on 200 of 5,000 shared documents',
  async run({ runs }) {
    const app = await startApp();
    try {
      const op = await app.setupOperator();
      sharedDocuments(app.ctx.db, op.id, seatPeople(app.ctx.db, 'G8', 100, 'queue'), 5000);
      const soonest = (app.ctx.db.prepare('SELECT MIN(due_date) AS due FROM work_items').get() as { due: string }).due;
      return await measureMedian(app, runs, async () => {
        const page = await ok(app.call('GET', '/api/work/items?active=1&sort=due_date&direction=asc&limit=200&offset=0', { token: op.token }));
        const items = page.items as Array<{ due_date: string; holder_name: string | null; diagnosis: unknown }>;
        if (page.total !== 5000 || items.length !== 200) throw new Error(`the queue answered ${items.length} of ${page.total}`);
        if (items[0].due_date !== soonest || items.some((row, i) => i > 0 && row.due_date < items[i - 1].due_date)) throw new Error('the queue is not soonest due first');
        if (!items.some((row) => row.holder_name) || !items.every((row) => row.diagnosis)) throw new Error('the rows came without their holders or their readings');
      });
    } finally { await app.close(); }
  },
};

/**
 * Clear queue over `rows` shared documents, most of them held by someone else: one transaction, so the loop is held for
 * the whole of it. The database is in memory, so what a disk adds is not in the figure.
 */
export function clearQueue(rows: number): Scenario {
  return {
    name: 'clear-queue',
    what: `Clear a queue of ${rows.toLocaleString('en-US')} documents`,
    rows,
    async run() {
      const app = await startApp();
      try {
        const op = await app.setupOperator();
        sharedDocuments(app.ctx.db, op.id, seatPeople(app.ctx.db, 'G8', 100, 'clear'), rows);
        let gone = 0;
        // One read first, so the session's own statements are not in the figure whatever the seeding took.
        await ok(app.call('GET', '/api/work/items?limit=1', { token: op.token }));
        // Measured once: a second run would find the queue empty.
        const result = await measure(app, async () => { gone = (await ok(app.call('POST', '/api/work/items/delete', { token: op.token, body: { all: true } }))).deleted.length; });
        const left = (await ok(app.call('GET', '/api/work/items?limit=1', { token: op.token }))).total;
        const audited = (app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'work_deleted'").get() as { n: number }).n;
        if (gone !== rows || left !== 0 || audited !== rows) throw new Error(`of ${rows} documents ${gone} went, ${left} are left and ${audited} are in the audit trail`);
        return result;
      } finally { await app.close(); }
    },
  };
}

/**
 * An import of a sheet of `rows` new documents, each put under the procedure its figures show, with its four figures on
 * the case: the most an import writes for one row. The upload is not measured, only the import: every row is read,
 * checked and written in one request, so the loop is held for the whole of it. The database is in memory, so what a disk
 * adds is not in the figure.
 */
export function sheetImport(rows: number): Scenario {
  return {
    name: 'sheet-import',
    what: `Import a sheet of ${rows.toLocaleString('en-US')} documents with a procedure and four figures each`,
    rows,
    async run() {
      const app = await startApp();
      try {
        const op = await app.setupOperator();
        // Committed and not obligated, obligated and not delivered, delivered and not paid: three procedures, chosen by the row.
        const figures = ['900.00,0.00,0.00,0.00', '900.00,900.00,0.00,0.00', '900.00,900.00,900.00,0.00'];
        const sheet = ['Document,Description,Due,Committed,Obligated,Delivered,Paid',
          ...Array.from({ length: rows }, (_, i) => `PERF-S${i},Reconcile the travel claim,${dayBefore(((i * 37) % 120) - 60)},${figures[i % figures.length]}`)].join('\n');
        const source = await ok(app.call('POST', '/api/work/sources', { token: op.token, raw: Buffer.from(sheet), headers: { 'content-type': 'text/csv', 'x-filename': 'open-documents.csv', 'x-unit-id': 'G8' } }), 201);
        const plan = {
          source_file_id: source.id, sheet_name: 'open-documents.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', procedure: 'auto',
          mapping: { Document: 'reference', Description: 'title', Due: 'due_date', Committed: 'commitment', Obligated: 'obligation', Delivered: 'delivered', Paid: 'paid' },
        };
        // One read first, so the session's own statements are not in the figure whatever the upload took.
        await ok(app.call('GET', '/api/work/items?limit=1', { token: op.token }));
        let inserted = 0;
        // Measured once: a second run would find every row unchanged.
        const result = await measure(app, async () => { inserted = (await ok(app.call('POST', '/api/work/imports', { token: op.token, body: plan }), 201)).inserted_rows; });
        const queued = (await ok(app.call('GET', '/api/work/items?limit=1', { token: op.token }))).total;
        const entries = (kind: string) => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM work_events WHERE kind = ?').get(kind) as { n: number }).n;
        const made = [inserted, queued, entries('created'), entries('procedure_applied'), entries('observation')].join(', ');
        if (made !== [rows, rows, rows, rows, rows * 4].join(', ')) throw new Error(`of ${rows} rows the import left ${made} (inserted, queued, created, under a procedure, figures)`);
        return result;
      } finally { await app.close(); }
    },
  };
}

const ITERATIONS = 600_000;

/**
 * A Unit Manager's account import at the production hash cost (600,000 PBKDF2 iterations, about a tenth of a second a
 * password): the longest the event loop is held while the accounts are made.
 */
export function accountImport(rows: number): Scenario {
  return {
    name: 'account-import',
    what: `Import ${rows} accounts at 600,000 PBKDF2 iterations`,
    rows,
    async run() {
      const app = await startApp({ VANTAGE_PBKDF2_ITERATIONS: String(ITERATIONS) });
      try {
        const op = await app.setupOperator();
        const roster = ['Rank,First Name,Last Name,L2 Command,Fire Team,Username,Email,Temporary Password,Role,Billet',
          ...Array.from({ length: rows }, (_, i) => `Cpl,Avery${i},Stone${i},Perf Command,Team ${i % 5},perf.import${i},,QuartzHarborLane${i}!,Marine,`)].join('\n');
        const result = await measure(app, () => ok(app.call('POST', '/api/orgs/G8/accounts/import?apply=1', { token: op.token, raw: Buffer.from(roster), headers: { 'content-type': 'text/csv', 'x-vantage-filename': 'roster.csv' } })));
        const made = (app.ctx.db.prepare("SELECT COUNT(*) AS n FROM users WHERE username LIKE 'perf.import%'").get() as { n: number }).n;
        if (made !== rows) throw new Error(`the import made ${made} accounts of ${rows}`);
        return result;
      } finally { await app.close(); }
    },
  };
}

/** One new account at the production hash cost: the longest the event loop is held while its password is hashed. */
const passwordChange: Scenario = {
  name: 'password-change',
  what: 'Change a password at 600,000 PBKDF2 iterations',
  async run({ runs }) {
    const app = await startApp({ VANTAGE_PBKDF2_ITERATIONS: String(ITERATIONS) });
    try {
      const op = await app.setupOperator();
      const all: Measurement[] = [];
      let current = PASSWORD;
      for (let i = 0; i < runs; i += 1) {
        const next = `${PASSWORD}-${i}`;
        all.push(await measure(app, () => ok(app.call('POST', '/api/me/password', { token: op.token, body: { current_password: current, new_password: next } }))));
        current = next;
      }
      const mid = (pick: (m: Measurement) => number) => all.map(pick).sort((a, b) => a - b)[Math.floor(all.length / 2)];
      return { ms: mid((m) => m.ms), statements: Math.max(...all.map((m) => m.statements)), stallMs: mid((m) => m.stallMs) };
    } finally { await app.close(); }
  },
};

/** The sheet is the largest an import reads: 20,000 rows with its heading row among them. */
export const SCENARIOS: Scenario[] = [handoffCandidates, bulkHandoffCandidates, battalionRoster, goalList, unitMetrics, unitExport, teamWorkload, queuePage, clearQueue(20_000), sheetImport(19_999), accountImport(500), passwordChange];

/** A scenario's budget at the size it runs: a budget set for some rows moves its statements by the statements a row adds. */
export function limitFor(budget: PerfBudget, scenario: Scenario): ScenarioBudget | undefined {
  const limit = budget.scenarios[scenario.name];
  if (!limit || scenario.rows === undefined || limit.rows === undefined || limit.rows === scenario.rows || limit.statements === undefined) return limit;
  if (limit.statementsPerRow === undefined) throw new Error(`${scenario.name} runs ${scenario.rows} rows; its budget is set for ${limit.rows} and names no statements a row`);
  return { ...limit, statements: limit.statements - limit.statementsPerRow * (limit.rows - scenario.rows) };
}

/** What each document loads before it draws: its entry script, the chunks it preloads and its stylesheets, gzipped. */
export function firstLoad(document: string): { js: number; css: number; files: string[] } {
  const dist = join(ROOT, 'dist');
  const html = readFileSync(join(dist, `${document}.html`), 'utf8');
  const files = [...new Set([...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]))];
  if (!files.some((f) => f.endsWith('.js')) || !files.some((f) => f.endsWith('.css'))) throw new Error(`${document}.html names no script or no stylesheet the budget can read`);
  let js = 0, css = 0;
  for (const file of files) {
    const size = gzipSync(readFileSync(join(dist, file)), { level: 9 }).length;
    if (file.endsWith('.css')) css += size; else js += size;
  }
  return { js, css, files };
}

export const BUNDLE_DOCUMENTS = ['index', 'public', 'console', 'admin'] as const;
export const built = () => BUNDLE_DOCUMENTS.every((d) => existsSync(join(ROOT, 'dist', `${d}.html`))) && existsSync(join(ROOT, 'dist', 'assets')) && readdirSync(join(ROOT, 'dist', 'assets')).length > 0;
