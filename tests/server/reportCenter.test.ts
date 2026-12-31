import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { startApp, enroll, pdfLayout, today, PASSWORD, type TestApp } from './helpers.ts';
import { orgOfUnit } from '../../server/authz/scope.ts';
import { zonedDateOf } from '../../server/lib/clock.ts';
import { addMonths, standing } from '../../server/services/reportCenter.ts';
import { renderReportDocumentPdf } from '../../server/lib/pdfReport.ts';
import { readWorkbook } from '../../server/lib/workbook.ts';
import { parseCsvText } from '../../shared/csv.ts';
import { REPORT_FORMAT, REPORT_TYPES, REPORT_SPECS, chartBars, chartHeadline, labelledColumn, primaryTable, type ReportDocument } from '../../shared/reportCatalog.ts';
import { PROCEDURE_LIST } from '../../shared/procedures.ts';

/**
 * The report center (ADR-0020): every report, whom it may be about, what may leave as a file, and what each
 * read, print and file leaves in the audit trail. One document is drawn into every format, so a PDF, a CSV, a workbook
 * and the JSON say what the screen says.
 */

let app: TestApp;
let op: { token: string; id: string };
/** G8's people: an NCO reads shared records; a Fire Team Leader also opens member records; an SNCO also exports. */
let nco: { token: string; id: string };
let ftl: { token: string; id: string };
let snco: { token: string; id: string };
/** A Marine of G8's Fiscal team, and a leader of another Unit Instance. */
let marine: { token: string; id: string };
let g1lead: { token: string; id: string };

const get = (token: string, path: string) => app.call('GET', path, { token });
const file = (token: string, path: string) => app.call('GET', path, { token, binary: true });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;
const run = (token: string, params: Record<string, string>) => get(token, `/api/report-center/run?${new URLSearchParams(params)}`);
const exportUrl = (params: Record<string, string>) => `/api/report-center/export?${new URLSearchParams(params)}`;
/** Whether a PDF's pages draw this text: PDFKit writes a line as hex in its compressed content streams, split where it kerns. */
const pdfDraws = (pdf: Buffer, text: string) => {
  const hex = Buffer.from(text, 'latin1').toString('hex');
  const raw = pdf.toString('latin1');
  for (let at = raw.indexOf('stream\n'); at !== -1; at = raw.indexOf('stream\n', at)) {
    const end = raw.indexOf('endstream', at);
    try { if (inflateSync(pdf.subarray(at + 7, end)).toString('latin1').replace(/>\s*-?[\d.]+\s*</g, '').toLowerCase().includes(hex)) return true; } catch { /* not a compressed stream */ }
    at = end + 9;
  }
  return false;
};
const dayAfter = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const tableOf = (doc: ReportDocument, id: string) => doc.sections.flatMap((s) => s.tables).find((t) => t.id === id);
const auditSince = (seq: number) => app.ctx.db.prepare('SELECT action, actor_id, subject_id, unit_id, entity_id, detail FROM audit_log WHERE seq > ? ORDER BY seq').all(seq) as Array<{ action: string; actor_id: string; subject_id: string | null; unit_id: string | null; entity_id: string | null; detail: string }>;
const lastSeq = () => (app.ctx.db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log').get() as { n: number }).n;

const caseIds: string[] = [];

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  assert.equal((await post(op.token, '/api/org/units', { name: 'G8 Fiscal', short_name: 'FISCAL', code: 'fiscal', parent_id: 'G8' })).status, 201);
  nco = await app.register('nco'); await enroll(app, op.token, 'G8', nco.id, 'nco'); nco.token = await login('nco');
  ftl = await app.register('ftl'); await enroll(app, op.token, 'G8', ftl.id, 'fire-team-leader'); ftl.token = await login('ftl');
  snco = await app.register('snco'); await enroll(app, op.token, 'G8', snco.id, 'snco'); snco.token = await login('snco');
  marine = await app.register('rifleman'); await enroll(app, op.token, 'FISCAL', marine.id); marine.token = await login('rifleman');
  g1lead = await app.register('g1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('g1lead');

  const day = today();
  const made = async (token: string, path: string, body: unknown) => {
    const res = await post(token, path, body);
    assert.equal(res.status, 201, `${path}: ${JSON.stringify(res.body)}`);
    return res.body.id as string;
  };
  await made(marine.token, '/api/records/activities', { title: 'Reconciled 12 ULOs', date: dayAfter(day, -10), category: 'Fiscal & Financial', quantity: 12, unit_label: 'ULOs', dollar_amount: 1200, result: 'Closed out FY25 obligations', visibility: 'unit', unit_id: 'FISCAL' });
  await made(marine.token, '/api/records/activities', { title: 'Taught the GTCC brief', date: dayAfter(day, -5), category: 'Leadership', visibility: 'unit', unit_id: 'FISCAL' });
  await made(marine.token, '/api/records/activities', { title: 'Private note to self', date: dayAfter(day, -3), category: 'Leadership', visibility: 'private' });
  // Training: one requirement met a year and a month ago (past due on a 12-month cycle), one met recently, one never.
  await made(marine.token, '/api/records/trainings', { title: 'Cyber Awareness Challenge', date: addMonths(day, -13), status: 'completed', hours: 2, type: 'training', visibility: 'unit', unit_id: 'FISCAL' });
  await made(marine.token, '/api/records/trainings', { title: 'DTS Approving Official (DTS-101)', date: dayAfter(day, -20), status: 'completed', hours: 4, type: 'course', visibility: 'unit', unit_id: 'FISCAL' });
  await made(op.token, '/api/records/tasks', { title: 'Submit the travel voucher', due_date: dayAfter(day, -2), status: 'active', visibility: 'unit', unit_id: 'FISCAL', assignee_id: marine.id });
  await made(op.token, '/api/records/awards', { name: 'Navy and Marine Corps Achievement Medal', type: 'personal_award', status: 'recommended', date: day, user_id: marine.id, visibility: 'unit', unit_id: 'FISCAL' });
  await made(op.token, '/api/records/counselings', { user_id: marine.id, date: dayAfter(day, -100), type: 'quarterly', summary: 'Words that stay on the counseling’s own page', visibility: 'unit', unit_id: 'FISCAL' });

  const org = orgOfUnit(app.ctx, 'G8')!;
  const at = new Date().toISOString();
  const requirement = app.ctx.db.prepare('INSERT INTO training_requirements (id, org_id, unit_id, title, type, course_code, interval_months, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)');
  requirement.run('req-cyber', org, null, 'Cyber Awareness Challenge', 'training', null, 12, at, at);
  requirement.run('req-dts', org, 'FISCAL', 'DTS Approving Official', 'course', 'DTS-101', 36, at, at);
  requirement.run('req-ethics', org, null, 'Annual Ethics Training', 'training', null, 12, at, at);
  app.ctx.db.prepare('INSERT INTO duty_types (id, org_id, code, name, description, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)').run('duty-od', org, 'OD', 'Officer of the Day', 'Twenty-four hours at the command post', at, at);
  app.ctx.db.prepare('INSERT INTO duty_scoring_policies (id, org_id, version, effective_from, policy, note, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?)')
    .run('policy-1', org, dayAfter(day, -30), JSON.stringify({ rules: [{ duty_type_id: 'duty-od', method: 'fixed', points: 3, bands: null }], multipliers: [{ condition: 'weekend', factor: 1.5 }], combine: 'highest' }), 'First version', op.id, at);

  // Cases: two of one procedure (one overdue and held, one unassigned), one of another, one resolved.
  const [umt, ocmt] = [PROCEDURE_LIST.find((p) => p.key === 'umt_four_stage')!, PROCEDURE_LIST.find((p) => p.key === 'ocmt_research')!];
  for (const title of ['ULO 1001', 'ULO 1002', 'OCMT 2001', 'ULO 1003']) caseIds.push(await made(op.token, '/api/work/items', { title, reference: title.replace(' ', '-'), unit_id: 'FISCAL', visibility: 'unit' }));
  const set = app.ctx.db.prepare('UPDATE work_items SET procedure_key = ?, amount = ?, due_date = ?, claimed_by = ?, created_at = ?, stage = ?, state = ?, resolved_at = ? WHERE id = ?');
  const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  set.run(umt.key, 500.5, dayAfter(day, -3), marine.id, ago(40), 'researching', 'in_progress', null, caseIds[0]);
  set.run(umt.key, 250, dayAfter(day, 20), null, ago(5), 'not_started', 'open', null, caseIds[1]);
  set.run(ocmt.key, 1000, null, marine.id, ago(100), 'waiting', 'waiting', null, caseIds[2]);
  set.run(umt.key, 75, null, marine.id, ago(20), 'resolved', 'resolved', ago(2), caseIds[3]);
});
after(async () => { await app.close(); });

test('the training standing: met, due again soon, past due, or no record shared', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(addMonths('2026-10-29', -13), '2025-09-29');
  const req = { id: 'r', title: 'Cyber Awareness Challenge', type: 'training', course_code: null, interval_months: 12, unit_id: null };
  const done = (date: string, title = 'Cyber Awareness Challenge', status = 'completed') => ({ user_id: 'u', title, status, date, end_date: null });
  assert.deepEqual(standing(req, [done('2025-09-01')], '2026-10-29'), { last: '2025-09-01', due: '2026-09-01', status: 'overdue' });
  assert.equal(standing(req, [done('2025-11-15')], '2026-10-29').status, 'due_soon', 'due again within 60 days');
  assert.equal(standing(req, [done('2026-06-01')], '2026-10-29').status, 'met');
  assert.equal(standing(req, [done('2026-06-01', 'Cyber Awareness Challenge', 'scheduled')], '2026-10-29').status, 'missing', 'a course not yet taken meets nothing');
  assert.equal(standing(req, [done('2026-11-15')], '2026-10-29').status, 'missing', 'a course after the day it stands on does not count');
  assert.equal(standing({ ...req, interval_months: null }, [done('2019-01-01')], '2026-10-29').status, 'met', 'a requirement taken once stays met');
  assert.equal(standing({ ...req, title: 'DTS Approving Official', course_code: 'DTS-101' }, [done('2026-10-01', 'dts approving official (dts-101) refresher')], '2026-10-29').status, 'met', 'its course code in the title meets it');
});

test('every report runs, and is one document with its title, subject, period, filters and handling line', async () => {
  for (const type of REPORT_TYPES) {
    const spec = REPORT_SPECS[type];
    const params: Record<string, string> = spec.subjects.includes('unit') && !spec.subjects.includes('self') ? { type, unit_id: 'G8' } : { type };
    const res = await run(op.token, params);
    assert.equal(res.status, 200, `${type}: ${JSON.stringify(res.body)}`);
    const doc = res.body as ReportDocument & { files: string[] };
    assert.equal(doc.format, REPORT_FORMAT);
    assert.equal(doc.type, type);
    assert.equal(doc.title, spec.title);
    assert.ok(doc.about, `${type} says whom it is about`);
    assert.equal(doc.marking, 'Working paper', 'the default handling line until a Vantage Administrator sets one');
    assert.ok(doc.generated.on && doc.generated.by.includes('Bolger'), `${type} says when and by whom`);
    assert.ok(doc.sections.length, `${type} has sections`);
    assert.ok(primaryTable(doc), `${type} has a table a CSV can hold`);
    assert.equal(Boolean(doc.period), Boolean(spec.period), `${type} is dated exactly when it has a period`);
    if (doc.period) assert.equal(doc.filters[0].label, 'Period');
    assert.deepEqual(doc.files, ['pdf', 'csv', 'xlsx', 'json']);
  }
});

test('every chart in every report draws a column of a table beside it, and prints with its source', async () => {
  // ADR-0028: a chart is never the only place its figures are. Each names the table in its own section that
  // holds them, and the column it draws; every bar's figure is in that column, so the chart traces to its rows.
  let charts = 0;
  let headlines = 0;
  for (const type of REPORT_TYPES) {
    for (const params of [{ type }, { type, unit_id: 'G8' }] as Array<Record<string, string>>) {
      const res = await run(op.token, params);
      if (res.status !== 200) continue;
      const doc = res.body as ReportDocument;
      for (const s of doc.sections) {
        if (!s.chart) continue;
        charts += 1;
        const source = s.tables.find((x) => x.id === s.chart!.table);
        assert.ok(source, `${type} ${s.id}: the chart's table is in its section`);
        assert.ok(source!.columns.some((c) => c.key === s.chart!.column), `${type} ${s.id}: the chart draws a column of its table`);
        const values = source!.rows.map((r) => Number(r[s.chart!.column]));
        for (const b of s.chart.bars) assert.ok(values.some((v) => Math.abs(v - b.value) < 0.005), `${type} ${s.id}: ${b.label} (${b.value}) is in the table`);
        // Headed by the sentence its own figures support, or by its name alone where they settle nothing.
        assert.equal(s.headline ?? null, chartHeadline(s.chart, doc.currency), `${type} ${s.id}: its headline is its chart's`);
        if (s.headline) headlines += 1;
      }
    }
  }
  assert.ok(charts >= 3, `charts were checked (${charts})`);
  assert.ok(headlines >= 1, `some section was headed by its figures (${headlines})`);
  // Printed: bars and columns each name their source, and a figure over time stands in columns.
  const doc = (await run(op.token, { type: 'unit', unit_id: 'G8' })).body as ReportDocument;
  const table = { id: 'src', title: 'Source figures', columns: [{ key: 'label', label: 'Month' }, { key: 'n', label: 'Entries', kind: 'number' as const }], rows: [{ label: 'Jan', n: 2 }, { label: 'Feb', n: 5 }, { label: 'Mar', n: 3 }], total: 3, empty: 'None.' };
  const bars = [{ label: 'Jan', value: 2 }, { label: 'Feb', value: 5 }, { label: 'Mar', value: 3 }];
  for (const shape of ['bars', 'columns'] as const) {
    const pdf = await renderReportDocumentPdf({ ...doc, sections: [{ id: 'c', heading: 'Charted', chart: { title: 'Entries charted', kind: 'number', bars, table: 'src', column: 'n', shape }, tables: [table] }] });
    assert.ok(pdfDraws(pdf, 'From the table Source figures, column Entries.'), `${shape}: the printed chart names the table and column it draws`);
    assert.ok(pdfDraws(pdf, 'Entries charted'), `${shape}: and its title`);
  }
  assert.equal(doc.sections.find((s) => s.id === 'weeks')?.chart?.shape, 'columns', 'the unit report draws its weeks as columns');

  // Columns over time keep their quiet weeks at zero, so the gaps show: one row per week of the period, a week apart.
  const weeks = doc.sections.find((s) => s.id === 'weeks')!.tables[0].rows.map((r) => String(r.week));
  assert.ok(weeks.length >= 13, `every week of the 90 days, though entries were shared in only two (${weeks.length})`);
  for (let i = 1; i < weeks.length; i += 1) assert.equal(Date.parse(weeks[i]) - Date.parse(weeks[i - 1]), 7 * 86_400_000, `${weeks[i - 1]} then ${weeks[i]}: no week left out`);
  // A week not yet begun is not a quiet week: a period that ends ahead (this calendar year, or custom dates that run two
  // years ahead) stops at this week, and promptly. An open end such as 9999-12-31 is no range at all (ADR-0038).
  const begun = (week: string) => Date.parse(`${week}T00:00:00Z`) <= Date.now() + 86_400_000;
  const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await run(op.token, { type: 'unit', unit_id: 'G8', from: '2026-01-01', to: '9999-12-31' })).status, 400);
  for (const params of [{ period: 'year' }, { period: 'fiscalYear' }, { period: 'custom', from: ahead(-30), to: ahead(700) }] as Array<Record<string, string>>) {
    const started = Date.now();
    const res = await run(op.token, { type: 'unit', unit_id: 'G8', ...params });
    assert.equal(res.status, 200, JSON.stringify(params));
    const rows = (res.body as ReportDocument).sections.find((s) => s.id === 'weeks')!.tables[0].rows.map((r) => String(r.week));
    assert.ok(rows.length && rows.every(begun), `${JSON.stringify(params)}: no week after this one (${rows.slice(-2).join(', ')})`);
    assert.ok(Date.now() - started < 5000, `${JSON.stringify(params)}: answered promptly`);
  }
  // A day that is not on the calendar is refused, not a server error.
  for (const to of ['2026-13-40', '2026-02-30']) assert.equal((await run(op.token, { type: 'unit', unit_id: 'G8', from: '2026-01-01', to })).status, 400, to);
  // A long series draws its latest columns, bars their first, and says how many the table holds.
  const many = Array.from({ length: 75 }, (_, i) => ({ label: `W${i + 1}`, value: i + 1 }));
  assert.deepEqual(chartBars({ bars: many, shape: 'columns' }).bars.map((b) => b.label).slice(-1), ['W75'], 'a figure over time still ends today');
  assert.equal(chartBars({ bars: many, shape: 'columns' }).left, 15);
  assert.equal(chartBars({ bars: many }).bars[0].label, 'W1');
  const longTable = { ...table, rows: many.map((b) => ({ label: b.label, n: b.value })), total: 75 };
  const long = await renderReportDocumentPdf({ ...doc, sections: [{ id: 'c', heading: 'Charted', chart: { title: 'Entries charted', kind: 'number', bars: many, table: 'src', column: 'n', shape: 'columns' }, tables: [longTable] }] });
  assert.ok(pdfDraws(long, 'The latest 60 of 75 are drawn; the table holds them all.'), 'the PDF says the chart is cut and where the rest are');
  // A section's heading is kept on the page of its chart: never left alone at the foot of the page before.
  const onOnePage = (pdf: Buffer, a: string, b: string) => {
    const [ha, hb] = [a, b].map((t) => Buffer.from(t, 'latin1').toString('hex'));
    const raw = pdf.toString('latin1');
    for (let at = raw.indexOf('stream\n'); at !== -1; at = raw.indexOf('stream\n', at)) {
      const end = raw.indexOf('endstream', at);
      try {
        const page = inflateSync(pdf.subarray(at + 7, end)).toString('latin1').replace(/>\s*-?[\d.]+\s*</g, '').toLowerCase();
        if (page.includes(ha)) return page.includes(hb);
      } catch { /* not a compressed stream */ }
      at = end + 9;
    }
    return false;
  };
  const twelve = Array.from({ length: 12 }, (_, i) => ({ label: `Requirement ${i + 1}`, value: i + 1 }));
  const twelveTable = { ...table, rows: twelve.map((b) => ({ label: b.label, n: b.value })), total: 12 };
  const stranded: number[] = [];
  for (let filler = 1; filler <= 40; filler += 1) {
    const rows = Array.from({ length: filler }, (_, i) => ({ label: `Row ${i + 1}`, n: i }));
    const pdf = await renderReportDocumentPdf({ ...doc, sections: [
      { id: 'f', heading: 'Filler', tables: [{ ...table, id: 'fill', title: 'Filler rows', rows, total: filler }] },
      { id: 'c', heading: 'Requirements charted', chart: { title: 'Marines who met each', kind: 'number', bars: twelve, table: 'src', column: 'n' }, tables: [twelveTable] },
    ] });
    if (!onOnePage(pdf, 'Requirements charted', 'Marines who met each')) stranded.push(filler);
  }
  assert.deepEqual(stranded, [], 'the heading starts on the page of its chart, whatever comes before it');
  // Labels never crowd the last column: none within half a step of it.
  for (const n of [9, 17, 22, 27, 53, 60]) {
    const shown = Array.from({ length: n }, (_, i) => i).filter((i) => labelledColumn(i, n));
    const step = Math.ceil(n / 6);
    assert.ok(shown.includes(n - 1) && shown.includes(0), `${n}: the first and last are labelled`);
    assert.ok(shown.at(-2)! <= n - 1 - step / 2, `${n}: the label before the last is at least half a step from it (${shown.join(',')})`);
  }
});

test('each report says what its records say', async () => {
  const unit = (type: string, extra: Record<string, string> = {}) => run(op.token, { type, unit_id: 'G8', ...extra }).then((r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as ReportDocument; });

  const activity = await unit('activity', { subject: 'unit' });
  const titles = tableOf(activity, 'activities')!.rows.map((r) => r.title);
  assert.ok(titles.includes('Reconciled 12 ULOs') && titles.includes('Taught the GTCC brief'));
  assert.ok(!titles.includes('Private note to self'), 'a unit report never holds a private entry');
  assert.equal(activity.summary.find((f) => f.label === 'Dollars')?.value, 1200);
  const own = (await run(marine.token, { type: 'activity' })).body as ReportDocument;
  assert.ok(tableOf(own, 'activities')!.rows.some((r) => r.title === 'Private note to self'), 'one’s own report holds one’s private entries');
  const filtered = await unit('activity', { subject: 'unit', category: 'Leadership' });
  assert.deepEqual(tableOf(filtered, 'activities')!.rows.map((r) => r.title), ['Taught the GTCC brief']);
  assert.ok(filtered.filters.some((f) => f.label === 'Category' && f.value === 'Leadership'), 'the filter is printed');

  const training = await unit('training', { subject: 'unit' });
  const byReq = Object.fromEntries(tableOf(training, 'requirements')!.rows.map((r) => [r.title, r]));
  assert.equal(byReq['Cyber Awareness Challenge'].overdue, 1);
  assert.equal(byReq['DTS Approving Official'].met, 1, 'met by its course code in the title');
  const seated = (unit: string) => (app.ctx.db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM unit_members WHERE unit_id IN (SELECT value FROM json_each(?))').get(JSON.stringify(unit === 'G8' ? ['G8', 'FISCAL'] : [unit])) as { n: number }).n;
  assert.equal(byReq['DTS Approving Official'].marines, seated('FISCAL'), 'it applies to the Fiscal team alone');
  assert.equal(byReq['Cyber Awareness Challenge'].marines, seated('G8'), 'one with no unit applies to every Marine');
  const mine = tableOf(training, 'standing')!.rows.filter((r) => String(r.marine).includes('Rifleman'));
  assert.deepEqual(Object.fromEntries(mine.map((r) => [r.requirement, r.status])), { 'Cyber Awareness Challenge': 'Past due', 'DTS Approving Official': 'Met', 'Annual Ethics Training': 'No record' });
  const pastDue = await unit('training', { subject: 'unit', status: 'overdue' });
  assert.ok(tableOf(pastDue, 'standing')!.rows.every((r) => r.status === 'Past due'));

  const leadership = await unit('leadership');
  assert.ok(tableOf(leadership, 'counseling')!.rows.some((r) => String(r.name).includes('Rifleman')), 'counseled 100 days ago is due');
  assert.equal(tableOf(leadership, 'awards')!.rows[0].name, 'Navy and Marine Corps Achievement Medal');
  assert.equal(tableOf(leadership, 'tasks')!.rows[0].title, 'Submit the travel voucher');
  assert.ok(!JSON.stringify(leadership).includes('Words that stay'), 'a counseling is dated, never quoted');

  const financial = await unit('financial');
  const fig = (label: string) => financial.summary.find((f) => f.label === label)?.value;
  assert.equal(fig('Open now'), 3);
  assert.equal(fig('Amount open'), 1750.5);
  assert.equal(fig('Overdue'), 1);
  assert.equal(fig('Unassigned'), 1);
  assert.equal(fig('Resolved in the period'), 1);
  const umt = tableOf(financial, 'procedures')!.rows.find((r) => r.procedure === 'UMT')!;
  assert.equal(umt.open, 2);
  assert.equal(umt.resolved, 1);
  const errors = await unit('errors');
  const cases = tableOf(errors, 'cases')!;
  assert.equal(cases.rows.length, 3, 'open cases by default');
  assert.deepEqual(cases.rows.filter((r) => r.overdue === 1).map((r) => r.reference), ['ULO-1001']);
  assert.ok(cases.rows.some((r) => r.holder === 'Unassigned'));
  const overdueOnly = await unit('errors', { overdue: '1' });
  assert.deepEqual(tableOf(overdueOnly, 'cases')!.rows.map((r) => r.reference), ['ULO-1001']);
  const everyCase = await unit('errors', { state: 'all', procedure: 'umt_four_stage' });
  assert.equal(tableOf(everyCase, 'cases')!.rows.length, 3);

  const duty = await unit('duty');
  assert.equal(tableOf(duty, 'types')!.rows[0].name, 'Officer of the Day');
  assert.equal(tableOf(duty, 'types')!.rows[0].points, '3');
  assert.equal(duty.summary.find((f) => f.label === 'Version in force')?.value, 1);
  const before = await unit('duty', { as_of: dayAfter(today(), -60) });
  assert.equal(before.summary.find((f) => f.label === 'Version in force')?.value, null, 'no version was in force before the first');

  const personnel = await unit('personnel');
  assert.ok(tableOf(personnel, 'roster')!.rows.length >= 5);
  const unsupervised = await unit('personnel', { status: 'unsupervised' });
  assert.equal(tableOf(unsupervised, 'roster')!.rows.length, personnel.summary.find((f) => f.label === 'No supervisor')?.value);

  const workload = await unit('workload');
  assert.equal(workload.summary.find((f) => f.label === 'Open')?.value, 3);
  assert.ok(tableOf(workload, 'members')!.rows.some((r) => String(r.name).includes('Rifleman') && r.assigned === 2));

  const custom = await unit('custom', { subject: 'unit', dataset: 'activities', columns: 'date,owner,title,dollar_amount', group: 'category', sort: 'dollar_amount', direction: 'desc' });
  assert.deepEqual(tableOf(custom, 'rows')!.columns.map((c) => c.key), ['date', 'owner', 'title', 'dollar_amount']);
  assert.equal(tableOf(custom, 'rows')!.rows[0].title, 'Reconciled 12 ULOs');
  assert.ok(tableOf(custom, 'groups')!.rows.some((g) => g.group === 'Fiscal & Financial' && g.count === 1 && g.dollar_amount === 1200));
  const work = await unit('custom', { subject: 'unit', dataset: 'work', group: 'procedure' });
  assert.equal(tableOf(work, 'rows')!.rows.length, 4);
  assert.equal((await run(marine.token, { type: 'custom', dataset: 'work' })).status, 400, 'cases belong to a unit');
});

test('who may see what: one’s own always, a Marine one leads, a unit whose records one reads', async () => {
  const status = async (token: string, params: Record<string, string>) => (await run(token, params)).status;
  // An ordinary Marine: their own record, nobody else's, no unit's.
  assert.equal(await status(marine.token, { type: 'individual' }), 200);
  assert.equal(await status(marine.token, { type: 'individual', user_id: op.id }), 403);
  assert.equal(await status(marine.token, { type: 'unit', unit_id: 'G8' }), 403);
  assert.equal(await status(marine.token, { type: 'personnel', unit_id: 'FISCAL' }), 403);
  // An NCO reads the unit's shared records but opens no member's: unit reports without figures by Marine.
  assert.equal(await status(nco.token, { type: 'individual', user_id: marine.id }), 403);
  const unit = (await run(nco.token, { type: 'unit', unit_id: 'G8' })).body as ReportDocument;
  assert.ok(!tableOf(unit, 'members'), 'no figures by Marine without opening member records');
  assert.ok(unit.notes.some((n) => n.includes('Figures by Marine are left out')));
  const leadership = (await run(nco.token, { type: 'leadership', unit_id: 'G8' })).body as ReportDocument;
  assert.ok(!tableOf(leadership, 'counseling') && !tableOf(leadership, 'readiness'));
  const training = (await run(nco.token, { type: 'training', subject: 'unit', unit_id: 'G8' })).body as ReportDocument;
  assert.ok(tableOf(training, 'requirements') && !tableOf(training, 'standing'), 'requirement totals, not each Marine');
  const workload = (await run(nco.token, { type: 'workload', unit_id: 'G8' })).body as ReportDocument;
  assert.ok(!tableOf(workload, 'members'));
  assert.equal(await status(nco.token, { type: 'custom', subject: 'unit', unit_id: 'G8', dataset: 'counselings' }), 403, 'counselings across a unit need opening member records');
  // A Fire Team Leader opens member records: the Marine's own report, with what they shared there.
  const member = await run(ftl.token, { type: 'individual', user_id: marine.id });
  assert.equal(member.status, 200, JSON.stringify(member.body));
  assert.ok(!tableOf(member.body, 'ledger')!.rows.some((r) => r.title === 'Private note to self'), 'another Marine’s report holds only what they shared');
  assert.deepEqual(member.body.files, ['pdf'], 'a PDF, but no spreadsheet or data file without the export permission');
  assert.equal(await status(g1lead.token, { type: 'unit', unit_id: 'G8' }), 403);
  assert.equal(await status(g1lead.token, { type: 'individual', user_id: marine.id }), 403);
  assert.equal(await status(g1lead.token, { type: 'activity', user_id: marine.id, unit_id: 'FISCAL' }), 403);
  // A Marine one leads, named in another Unit Instance's unit, is refused rather than answered from another.
  const cross = await run(op.token, { type: 'individual', user_id: marine.id, unit_id: 'G1' });
  assert.equal(cross.status, 403);
  assert.equal(cross.body.code, 'cross_instance');
  assert.equal(await status(op.token, { type: 'unit' }), 400);
  assert.equal(await status(op.token, { type: 'personnel', unit_id: 'G8', user_id: marine.id }), 400);
  assert.equal(await status(op.token, { type: 'unit', unit_id: 'NO-SUCH-UNIT' }), 404);
});

test('a file leaves Vantage only with the authority to take it', async () => {
  const mine = await file(marine.token, exportUrl({ type: 'activity', format: 'csv' }));
  assert.equal(mine.status, 200, 'one’s own in every format');
  // A Marine's records as a spreadsheet need the unit's export permission; their PDF needs only opening their record.
  assert.equal((await file(ftl.token, exportUrl({ type: 'individual', user_id: marine.id, format: 'pdf' }))).status, 200);
  for (const format of ['csv', 'xlsx', 'json']) assert.equal((await file(ftl.token, exportUrl({ type: 'individual', user_id: marine.id, format }))).status, 403, format);
  assert.equal((await file(snco.token, exportUrl({ type: 'individual', user_id: marine.id, format: 'csv' }))).status, 200, 'with the export permission');
  // A unit's report as any file needs the export permission there; viewing and printing do not.
  for (const format of ['pdf', 'csv']) assert.equal((await file(nco.token, exportUrl({ type: 'unit', unit_id: 'G8', format }))).status, 403, format);
  assert.equal((await run(nco.token, { type: 'unit', unit_id: 'G8', purpose: 'print' })).status, 200);
  assert.equal((await file(snco.token, exportUrl({ type: 'unit', unit_id: 'G8', format: 'xlsx' }))).status, 200);
});

test('each format is drawn from the same document', async () => {
  const params = { type: 'errors', unit_id: 'G8' };
  const doc = (await run(op.token, params)).body as ReportDocument;
  const pdf = await file(op.token, exportUrl({ ...params, format: 'pdf' }));
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition') || '', /^attachment; filename="vantage-error-report-g-8-comptroller-and-1-unit-beneath-it-\d{4}-\d{2}-\d{2}\.pdf"$/);
  assert.equal(pdf.buffer!.subarray(0, 5).toString(), '%PDF-');
  const csv = await app.call('GET', exportUrl({ ...params, format: 'csv' }), { token: op.token });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type') || '', /^text\/csv/);
  const lines = csv.text.replace(/^\uFEFF/, '').split('\r\n');
  assert.equal(lines[0], '"Working paper"', 'the handling line is the first row of the file');
  assert.equal(lines[1], tableOf(doc, 'cases')!.columns.map((c) => `"${c.label}"`).join(','), 'then the main table, its header first');
  assert.equal(lines.length - 2, tableOf(doc, 'cases')!.rows.length);
  assert.ok(lines.some((l) => l.includes('"ULO-1001"') && l.includes('"500.5"') && l.endsWith('"Yes"')), 'raw amounts, and a flag as Yes or No');
  const xlsx = await file(op.token, exportUrl({ ...params, format: 'xlsx' }));
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.buffer!.subarray(0, 2).toString(), 'PK');
  const json = await app.call('GET', exportUrl({ ...params, format: 'json' }), { token: op.token });
  assert.equal(json.body.format, REPORT_FORMAT);
  assert.deepEqual(json.body.sections, doc.sections, 'the JSON is the document the screen shows');
});

test('reads of others, every print and every file are audited; one’s own view and a refusal are not', async () => {
  let seq = lastSeq();
  await run(marine.token, { type: 'individual' });
  assert.deepEqual(auditSince(seq).map((e) => e.action), [], 'one’s own report on screen');
  seq = lastSeq();
  await run(marine.token, { type: 'individual', purpose: 'print' });
  assert.deepEqual(auditSince(seq).map((e) => e.action), ['print_report']);
  seq = lastSeq();
  await run(ftl.token, { type: 'individual', user_id: marine.id });
  const viewed = auditSince(seq);
  assert.deepEqual(viewed.map((e) => e.action), ['view_report']);
  assert.equal(viewed[0].subject_id, marine.id);
  assert.equal(viewed[0].unit_id, 'FISCAL');
  seq = lastSeq();
  await file(snco.token, exportUrl({ type: 'unit', unit_id: 'G8', format: 'csv' }));
  const filed = auditSince(seq);
  assert.deepEqual(filed.map((e) => e.action), ['export_report']);
  assert.equal(filed[0].entity_id, 'unit');
  assert.match(filed[0].detail, /^unit; CSV; .+; \d+ rows?$/);
  seq = lastSeq();
  await file(nco.token, exportUrl({ type: 'unit', unit_id: 'G8', format: 'csv' }));
  await run(marine.token, { type: 'unit', unit_id: 'G8' });
  assert.ok(auditSince(seq).every((e) => e.action === 'access_denied'), 'a refusal leaves only the refusal');
});

test('the handling line is the enterprise’s, on every page and file', async () => {
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: op.token, body: { password: PASSWORD } })).status, 200);
  assert.equal((await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { reportMarking: '' } })).status, 400, 'never blank');
  assert.equal((await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { reportMarking: 'Two\nlines' } })).status, 400, 'one line');
  assert.equal((await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { reportMarking: 'CUI//PRVCY' } })).status, 200);
  const doc = (await run(marine.token, { type: 'activity' })).body as ReportDocument;
  assert.equal(doc.marking, 'CUI//PRVCY');
  const json = await app.call('GET', exportUrl({ type: 'activity', format: 'json' }), { token: marine.token });
  assert.equal(json.body.marking, 'CUI//PRVCY');
  const pdf = await app.call('GET', exportUrl({ type: 'activity', format: 'pdf' }), { token: marine.token, binary: true });
  assert.ok(pdfDraws(pdf.buffer!, 'CUI//PRVCY'), 'on the report’s PDF');
  // register: c31-csv-no-handling-line. The CSV's first row, and the workbook's About sheet.
  const csv = await app.call('GET', exportUrl({ type: 'activity', format: 'csv' }), { token: marine.token });
  assert.equal(csv.text.replace(/^\uFEFF/, '').split('\r\n')[0], '"CUI//PRVCY"', 'the first row of the report’s CSV');
  assert.ok(!pdfDraws(pdf.buffer!, 'Working paper'));
  // The analysis PDF, which has always printed a handling line, prints this one too.
  const analysis = await app.call('GET', '/api/reports/analysis.pdf', { token: marine.token, binary: true });
  assert.equal(analysis.status, 200);
  assert.ok(pdfDraws(analysis.buffer!, 'CUI//PRVCY'), 'on the analysis PDF');
  assert.equal((await app.call('GET', '/api/me', { token: marine.token })).body.instance.reportMarking, 'CUI//PRVCY');
  app.ctx.runtime.reportMarking = 'Working paper';
});

test('a long table prints over pages with its header again on each, and nothing cut off', async () => {
  const rows = Array.from({ length: 160 }, (_, i) => ({ date: '2026-10-01', title: `Entry ${i + 1} ${'with a long outcome that wraps '.repeat(i % 3 + 1)}`, value: i * 10 }));
  const doc: ReportDocument = {
    format: REPORT_FORMAT, type: 'activity', title: 'Activity', about: 'Cpl Evan Bolger', unit: 'G-8 Comptroller',
    period: { from: '2026-07-01', to: '2026-10-29', label: 'Last 90 days' }, generated: { at: new Date().toISOString(), on: '2026-10-29', by: 'Cpl Evan Bolger' },
    filters: [{ label: 'Period', value: 'Last 90 days' }], marking: 'Working paper', currency: '$', summary: [{ label: 'Entries', value: 160, kind: 'number' }],
    sections: [{ id: 'all', heading: 'Every activity', tables: [{ id: 'all', title: 'Activities', columns: [{ key: 'date', label: 'Date', kind: 'date', width: 9 }, { key: 'title', label: 'Activity', width: 40 }, { key: 'value', label: 'Dollars', kind: 'money', width: 10 }], rows, total: 160, empty: 'None.' }] }],
    notes: ['Drawn from your own records.'], primary: 'all',
  };
  const pdf = await renderReportDocumentPdf(doc);
  const pages = Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(pdf.toString('latin1'))?.[1]);
  assert.ok(pages >= 4, `a 160-row table runs over pages (${pages})`);
  // A cell longer than a page could hold is shortened in print, and the print says so.
  const long = await renderReportDocumentPdf({ ...doc, sections: [{ ...doc.sections[0], tables: [{ ...doc.sections[0].tables[0], rows: [{ date: '2026-10-01', title: 'x'.repeat(5000), value: 1 }], total: 1 }] }] });
  assert.ok(long.length > 1000);
  assert.ok(pdfDraws(long, 'shortened here'), 'and says so');
  // So is one of few characters on more lines than a page holds: the row stays whole on one page, its columns side by side.
  const tall = await renderReportDocumentPdf({ ...doc, sections: [{ ...doc.sections[0], tables: [{ ...doc.sections[0].tables[0], rows: [{ date: '2026-10-01', title: Array(120).fill('a line').join('\n'), value: 1 }, { date: '2026-10-02', title: 'The row after', value: 2 }], total: 2 }] }] });
  const tallPages = Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(tall.toString('latin1'))?.[1]);
  assert.ok(tallPages <= 2, `a tall cell is fitted to a page, not run over ${tallPages} of them`);
  assert.ok(pdfDraws(tall, 'shortened here'));
  assert.ok(pdfDraws(tall, 'The row after'));
});

test('saved reports keep the choices, never the data; shared, they name no Marine', async () => {
  const mine = await post(ftl.token, '/api/report-center/definitions', { name: 'Rifleman, last 90 days', type: 'individual', params: { user_id: marine.id, period: 'last90', format: 'pdf', nonsense: 'x' } });
  assert.equal(mine.status, 201, JSON.stringify(mine.body));
  assert.deepEqual(mine.body.params, { user_id: marine.id, period: 'last90' }, 'only a report’s own choices are kept');
  assert.equal((await post(ftl.token, '/api/report-center/definitions', { name: 'Bad', type: 'individual', params: { period: 'forever' } })).status, 400);
  // A private one is shared with no unit and keeps none, even one that is not there.
  const unshared = await post(ftl.token, '/api/report-center/definitions', { name: 'Kept to myself', type: 'activity', visibility: 'private', unit_id: 'NO-SUCH-UNIT', params: {} });
  assert.equal(unshared.status, 201, JSON.stringify(unshared.body));
  assert.equal(unshared.body.unit_id, null);
  assert.equal((await app.call('DELETE', `/api/report-center/definitions/${unshared.body.id}`, { token: ftl.token })).status, 204);
  const shared = await post(nco.token, '/api/report-center/definitions', { name: 'Unit errors', type: 'errors', visibility: 'unit', unit_id: 'G8', params: { unit_id: 'G8', user_id: marine.id, overdue: '1' } });
  assert.equal(shared.status, 201, JSON.stringify(shared.body));
  assert.equal(shared.body.params.user_id, undefined, 'a report shared with a unit names no Marine');
  assert.equal((await post(marine.token, '/api/report-center/definitions', { name: 'Mine to share', type: 'activity', visibility: 'unit', unit_id: 'FISCAL', params: {} })).status, 403, 'shared only where one reads the unit’s records');
  const listed = (await get(snco.token, '/api/report-center/definitions')).body as Array<{ name: string; mine: boolean }>;
  assert.deepEqual(listed.map((d) => d.name), ['Unit errors'], 'a unit’s shared reports, not a colleague’s own');
  assert.equal((await app.call('DELETE', `/api/report-center/definitions/${shared.body.id}`, { token: snco.token })).status, 403);
  assert.equal((await app.call('PUT', `/api/report-center/definitions/${mine.body.id}`, { token: snco.token, body: { name: 'Mine now', type: 'individual', params: {} } })).status, 403);
  const seq = lastSeq();
  assert.equal((await app.call('DELETE', `/api/report-center/definitions/${shared.body.id}`, { token: nco.token })).status, 204);
  assert.deepEqual(auditSince(seq).map((e) => e.action), ['report_definition_deleted']);
  // Running a saved report decides again who may see it: the marine named in it is still refused to an NCO.
  assert.equal((await run(nco.token, { type: 'individual', ...mine.body.params })).status, 403);
});

test('a custom report adds up only the value types that count, as the activity report does', async () => {
  const valuer = await app.register('valuer'); valuer.token = await login('valuer');
  const day = today();
  for (const [title, amount, type] of [['Recovered a duplicate payment', 100, 'saved'], ['Reviewed the quarterly obligations', 1000, 'reviewed']] as const) {
    assert.equal((await post(valuer.token, '/api/records/activities', { title, date: dayAfter(day, -2), category: 'Fiscal & Financial', dollar_amount: amount, dollar_type: type })).status, 201);
  }
  const activity = (await run(valuer.token, { type: 'activity' })).body as ReportDocument;
  const custom = (await run(valuer.token, { type: 'custom', dataset: 'activities', group: 'category' })).body as ReportDocument;
  const value = (doc: ReportDocument, label: string) => doc.summary.find((f) => f.label === label)?.value;
  assert.equal(value(activity, 'Dollars'), 100);
  assert.equal(value(custom, 'Value, total'), 100, 'reviewed dollars are listed, never added');
  assert.equal(tableOf(custom, 'groups')!.rows[0].dollar_amount, 100);
  assert.deepEqual(tableOf(custom, 'rows')!.rows.map((r) => r.dollar_amount).sort(), [100, 1000], 'each row keeps its own amount');
  assert.ok(tableOf(custom, 'rows')!.columns.every((c) => !c.key.startsWith('__')));
});

test('the activity report’s Area takes in the entries each Marine’s own evaluation counts there, whichever name they were tagged with', async () => {
  const member = async (username: string, rank_id: string) => { const m = await app.register(username, { rank_id }); await enroll(app, op.token, 'FISCAL', m.id); return { id: m.id, token: await login(username) }; };
  const [sgt, cpl] = [await member('areasgt', 'Sgt'), await member('areacpl', 'Cpl')];
  const day = today();
  const [MOS, MISSION, INTELLECT] = ['MOS / Mission Accomplishment', 'Mission Accomplishment', 'Intellect and Wisdom'];
  for (const [who, name] of [[sgt, 'Sgt'], [cpl, 'Cpl']] as const) for (const eval_area of [MOS, MISSION, INTELLECT]) {
    assert.equal((await post(who.token, '/api/records/activities', { title: `${name}, ${eval_area}`, date: dayAfter(day, -2), category: 'Fiscal & Financial', eval_area, visibility: 'unit', unit_id: 'FISCAL' })).status, 201);
  }
  const reported = async (token: string, area: string, params: Record<string, string> = {}) =>
    tableOf((await run(token, { type: 'activity', area, ...params })).body as ReportDocument, 'activities')!.rows.map((r) => String(r.title)).sort();
  const listed = async (token: string, area: string) => ((await get(token, `/api/record/lists/activities?${new URLSearchParams({ area, owner: 'mine' })}`)).body.rows as Array<{ title: string }>).map((r) => r.title).sort();

  // A Sgt's entries from before promotion keep the JEPES name and count under the FITREP one, by either name.
  const both = [`Sgt, ${MOS}`, `Sgt, ${MISSION}`].sort();
  assert.deepEqual(await reported(sgt.token, MISSION), both);
  assert.deepEqual(await reported(sgt.token, MISSION), await listed(sgt.token, MISSION), 'as the Activities page lists them');
  assert.deepEqual(await reported(sgt.token, MOS), both, 'a report saved under the other name finds the same');
  assert.deepEqual(await reported(sgt.token, 'Leadership'), []);
  assert.deepEqual(await reported(cpl.token, MOS), await listed(cpl.token, MOS));
  // Unassigned is the entries with no area, the ones no name of their evaluation counts included.
  for (const [title, eval_area] of [['No area', null], ['Area left at Unassigned', 'Unassigned']] as const) assert.equal((await post(cpl.token, '/api/records/activities', { title, date: dayAfter(day, -2), category: 'Fiscal & Financial', eval_area })).status, 201);
  assert.deepEqual(await reported(cpl.token, 'Unassigned'), await listed(cpl.token, 'Unassigned'));
  assert.deepEqual((await reported(cpl.token, 'Unassigned')).filter((t) => t.includes('rea')), ['Area left at Unassigned', 'No area']);

  // In a unit each entry is read by the evaluation of the Marine who owns it, not the reader's.
  const unit = { subject: 'unit', unit_id: 'FISCAL' };
  const all = [...both, ...[MOS, MISSION, INTELLECT].map((a) => `Cpl, ${a}`)].sort();
  assert.deepEqual(await reported(nco.token, MISSION, unit), all);
  assert.deepEqual(await reported(nco.token, MOS, unit), all);
  assert.deepEqual(await reported(nco.token, INTELLECT, unit), [`Cpl, ${INTELLECT}`, `Sgt, ${INTELLECT}`], 'an area JEPES has no name for is only the entries tagged with it');
  app.ctx.db.prepare('DELETE FROM activities WHERE user_id IN (?, ?)').run(sgt.id, cpl.id);
});

test('a large custom report groups its records in one pass', async () => {
  const bulk = await app.register('bulk'); bulk.token = await login('bulk');
  const at = new Date().toISOString();
  const add = app.ctx.db.prepare("INSERT INTO activities (id, user_id, visibility, title, date, category, quantity, created_at, updated_at) VALUES (?, ?, 'private', ?, ?, 'Fiscal & Financial', 1, ?, ?)");
  app.ctx.db.transaction(() => { for (let i = 0; i < 30_000; i++) add.run(`bulk-${i}`, bulk.id, `Entry ${i}`, today(), at, at); })();
  const started = Date.now();
  const res = await run(bulk.token, { type: 'custom', dataset: 'activities', group: 'category', period: 'all' });
  const took = Date.now() - started;
  assert.equal(res.status, 200);
  assert.equal(tableOf(res.body as ReportDocument, 'groups')!.rows[0].count, 30_000);
  // Linear, it takes a fraction of a second; copying each group as it grows took several.
  assert.ok(took < 2_000, `30,000 records in one group took ${took} ms`);
  app.ctx.db.prepare('DELETE FROM activities WHERE user_id = ?').run(bulk.id);
});

test('a case found not to apply is closed from the day it was, in every period after', async () => {
  const at = new Date().toISOString();
  const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const created = await post(op.token, '/api/work/items', { title: 'ULO 4004', reference: 'ULO-4004', unit_id: 'FISCAL', visibility: 'unit' });
  assert.equal(created.status, 201);
  const id = created.body.id as string;
  // Closed as not applicable twenty days ago: a closure that records no resolved_at.
  app.ctx.db.prepare("UPDATE work_items SET stage = 'not_applicable', state = 'not_applicable', resolved_at = NULL, created_at = ?, updated_at = ? WHERE id = ?").run(ago(30), at, id);
  app.ctx.db.prepare("INSERT INTO work_events (id, work_item_id, unit_id, actor_id, kind, body, occurred_at, created_at) VALUES ('na-event', ?, 'FISCAL', ?, 'stage_changed', ?, ?, ?)")
    .run(id, op.id, JSON.stringify({ from: 'researching', to: 'not_applicable', reason: 'Paid in full before review' }), ago(20), ago(20));
  const day = today();
  const cases = async (from: string) => {
    const doc = (await run(nco.token, { type: 'custom', dataset: 'work', subject: 'unit', unit_id: 'FISCAL', from, to: day, columns: 'reference,age_days' })).body as ReportDocument;
    return tableOf(doc, 'rows')!.rows.find((r) => r.reference === 'ULO-4004');
  };
  assert.equal(await cases(dayAfter(day, -10)), undefined, 'closed before the period began');
  const during = await cases(dayAfter(day, -25));
  assert.ok(during, 'open on some day of the period');
  assert.equal(during!.age_days, 10, 'its age runs to the day it closed');
  app.ctx.db.prepare('UPDATE work_items SET deleted_at = ? WHERE id = ?').run(at, id);
});

test('a document that arrived closed in a sheet keeps the day it came in as its closing day, whatever changes on it later', async () => {
  const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const day = today();
  const importSheet = async (title: string) => {
    const source = await app.call('POST', '/api/work/sources', {
      token: op.token, raw: Buffer.from(`Document,Description,Status,Amount\nN0001,${title},Closed,40.00`),
      headers: { 'content-type': 'text/csv', 'x-filename': 'closed.csv', 'x-unit-id': 'FISCAL', 'x-visibility': 'unit' },
    });
    assert.equal(source.status, 201, JSON.stringify(source.body));
    const job = await post(op.token, '/api/work/imports', {
      source_file_id: source.body.id, sheet_name: 'closed.csv', header_row: 1, key_columns: ['Document'], unit_id: 'FISCAL', visibility: 'unit',
      mapping: { Document: 'reference', Description: 'title', Status: 'state', Amount: 'amount' },
    });
    assert.equal(job.status, 201, JSON.stringify(job.body));
    return job.body as { inserted_rows: number; updated_rows: number };
  };
  const listed = async (params: Record<string, string>) => {
    const doc = (await run(nco.token, { type: 'custom', dataset: 'work', subject: 'unit', unit_id: 'FISCAL', columns: 'reference,age_days', ...params })).body as ReportDocument;
    return tableOf(doc, 'rows')!.rows.find((r) => r.reference === 'N0001');
  };
  const closedThatMonth = async () => {
    // The month on the app's calendar, as the chart files it. The UTC month is already the next one on the last evening of a month.
    const month = zonedDateOf(app.ctx.config.timezone, ago(60)).slice(0, 7);
    const res = await get(op.token, `/api/org/units/FISCAL/analytics/work/drill?${new URLSearchParams({ period: 'custom', from: dayAfter(day, -90), to: day, visual: 'work_flow', key: month, series: 'closed' })}`);
    return res.status === 404 ? [] : (res.body.records as Array<{ title: string }>).map((r) => r.title);
  };
  const amountResolved = async () => ((await run(nco.token, { type: 'financial', subject: 'unit', unit_id: 'FISCAL', period: 'last30' })).body as ReportDocument).summary.find((f) => f.label === 'Amount resolved')!.value;

  assert.equal((await importSheet('Test order')).inserted_rows, 1);
  const { id } = app.ctx.db.prepare("SELECT id FROM work_items WHERE reference = 'N0001' AND deleted_at IS NULL").get() as { id: string };
  // It came in sixty days ago. The sheet is imported again today with only its title corrected.
  app.ctx.db.prepare('UPDATE work_items SET created_at = ?, updated_at = ? WHERE id = ?').run(ago(60), ago(60), id);
  assert.equal((await importSheet('Corrected test order')).updated_rows, 1);
  const resolvedBefore = await amountResolved();
  assert.equal(await listed({ from: dayAfter(day, -30), to: dayAfter(day, -10) }), undefined, 'not open in a period that began after it came in closed');
  assert.equal((await listed({ from: dayAfter(day, -70), to: day }))?.age_days, 0, 'it was never open');
  assert.deepEqual(await closedThatMonth(), ['Corrected test order']);

  // An action recorded on it from a page that asks to close it finds it closed already: neither the day nor the month's amount moves.
  const action = await post(op.token, `/api/work/items/${id}/actions`, { kind: 'worked', note: 'Filed the paper copy', resolve: true });
  assert.equal(action.status, 201, JSON.stringify(action.body));
  assert.equal(await listed({ from: dayAfter(day, -30), to: dayAfter(day, -10) }), undefined, 'still closed from the day it came in');
  assert.equal(await amountResolved(), resolvedBefore, 'nothing was resolved this month');
  const errors = (await run(nco.token, { type: 'errors', unit_id: 'FISCAL', state: 'resolved' })).body as ReportDocument;
  assert.equal(tableOf(errors, 'cases')!.rows.find((r) => r.reference === 'N0001')?.age, 0, 'and the Error report gives it no age');
  app.ctx.db.prepare('UPDATE work_items SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), id);
});

test('an imported credit, a zero and a blank amount keep their sign, their zero and their blank in the report and every file', async () => {
  // An instance of its own, so the three rows are every document there is.
  const alone = await startApp();
  try {
    const owner = await alone.setupOperator();
    const source = await alone.call('POST', '/api/work/sources', {
      token: owner.token, raw: Buffer.from(['Document,Description,Amount', 'CR-1,Credit on a contract,"(1,234.56)"', 'ZR-2,Nothing left on the line,0', 'BL-3,Amount not known yet,'].join('\n')),
      headers: { 'content-type': 'text/csv', 'x-filename': 'amounts.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' },
    });
    assert.equal(source.status, 201, JSON.stringify(source.body));
    const job = await alone.call('POST', '/api/work/imports', { token: owner.token, body: {
      source_file_id: source.body.id, sheet_name: 'amounts.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit',
      mapping: { Document: 'reference', Description: 'title', Amount: 'amount' },
    } });
    assert.equal(job.status, 201, JSON.stringify(job.body));

    const params = { type: 'custom', dataset: 'work', subject: 'unit', unit_id: 'G8', columns: 'reference,amount' };
    const shown = await alone.call('GET', `/api/report-center/run?${new URLSearchParams(params)}`, { token: owner.token });
    assert.equal(shown.status, 200, JSON.stringify(shown.body));
    const doc = shown.body as ReportDocument;
    const amounts = (rows: Array<[unknown, unknown]>) => Object.fromEntries(rows.map(([reference, amount]) => [String(reference), amount]));
    assert.deepEqual(amounts(tableOf(doc, 'rows')!.rows.map((r) => [r.reference, r.amount])), { 'CR-1': -1234.56, 'ZR-2': 0, 'BL-3': null }, 'on screen');
    const total = doc.summary.find((f) => f.label === 'Amount, total')!;
    assert.equal(total.value, -1234.56);

    const download = async (format: string) => {
      const res = await alone.call('GET', exportUrl({ ...params, format }), { token: owner.token, binary: true });
      assert.equal(res.status, 200, format);
      return res.buffer!;
    };
    // The first row is the handling line, so the table starts on the second.
    const csv = parseCsvText((await download('csv')).toString('utf8').split('\r\n').slice(1).join('\r\n'));
    assert.deepEqual(amounts(csv.rows.map((r) => [r[csv.columns[0]], r[csv.columns[1]]])), { 'CR-1': '-1234.56', 'ZR-2': '0', 'BL-3': '' }, 'in the CSV');

    const book = readWorkbook(await download('xlsx'));
    const sheet = (name: string) => book.sheets.find((x) => x.name === name)!.rows;
    assert.deepEqual(amounts(sheet(tableOf(doc, 'rows')!.title).slice(1).map((r) => [r[0], r[1] ?? ''])), { 'CR-1': '-1234.56', 'ZR-2': '0', 'BL-3': '' }, 'in the workbook');
    assert.deepEqual(sheet('About').find((r) => r[0] === total.label), [total.label, '-1234.56'], 'and its total');

    // The PDF writes the same figures as money: the total, then each document with its amount beside it.
    const drawn = pdfLayout(await download('pdf')).flatMap((p) => p.runs.map((r) => r.text));
    const after = (text: string) => drawn[drawn.indexOf(text) + 1];
    assert.equal(after(total.label.toUpperCase()), '-$1,234.56', 'the total in the PDF');
    assert.deepEqual(['CR-1', 'ZR-2', 'BL-3'].map(after), ['-$1,234.56', '$0.00', 'None'], 'in the PDF');
  } finally { await alone.close(); }
});

test('a report with more groups than its chart draws still speaks of them all in its heading', async () => {
  // An instance of its own, so the 45 Marines and their entries are every one there is.
  const alone = await startApp();
  try {
    const owner = await alone.setupOperator();
    const at = new Date().toISOString();
    const day = today();
    const person = alone.ctx.db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, created_at, updated_at) VALUES (?, ?, 'x', 'Test', ?, 'LCpl', ?, ?)");
    const member = alone.ctx.db.prepare('INSERT INTO unit_members (user_id, unit_id, is_primary, joined_at) VALUES (?, ?, 1, ?)');
    const entry = alone.ctx.db.prepare("INSERT INTO activities (id, user_id, unit_id, visibility, title, date, category, created_at, updated_at) VALUES (?, ?, ?, ?, 'Processed MIPRs', ?, 'Fiscal & Financial', ?, ?)");
    // Twelve entries for the busiest Marine and five for each of the other 44: 232 in all.
    alone.ctx.db.transaction(() => {
      for (let i = 1; i <= 45; i++) {
        const id = `many-${i}`;
        person.run(id, id, `Marine${String(i).padStart(2, '0')}`, at, at);
        member.run(id, 'G8', at);
        for (let j = 0; j < (i === 1 ? 12 : 5); j++) entry.run(`${id}-${j}`, id, 'G8', 'unit', day, at, at);
      }
      // One Marine's own record over 40 months: nine entries in the latest month and four in each before it, 165 in all.
      for (let m = 0; m < 40; m++) for (let j = 0; j < (m === 0 ? 9 : 4); j++) entry.run(`month-${m}-${j}`, owner.id, null, 'private', addMonths(`${day.slice(0, 7)}-10`, -m), at, at);
    })();
    const ran = async (params: Record<string, string>) => {
      const res = await alone.call('GET', `/api/report-center/run?${new URLSearchParams(params)}`, { token: owner.token });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body as ReportDocument;
    };
    const groupsOf = (doc: ReportDocument) => doc.sections.find((s) => s.id === 'groups')!;

    const byMarine = await ran({ type: 'custom', dataset: 'activities', subject: 'unit', unit_id: 'G8', group: 'owner', period: 'all' });
    const marines = groupsOf(byMarine);
    assert.equal(byMarine.summary[0].value, 232);
    assert.equal(marines.tables[0].rows.length, 45);
    assert.match(marines.headline ?? '', /Marine01 leads, with 12 of 232 \(5%\)\.$/, 'the share is of every record, as the summary counts them');
    assert.deepEqual([chartBars(marines.chart!).bars.length, chartBars(marines.chart!).left], [30, 15], 'the chart draws its first 30 and says 15 are left to the table');
    assert.ok(pdfDraws(await renderReportDocumentPdf(byMarine), 'The first 30 of 45 are drawn; the table holds them all.'), 'and the PDF says so');

    const byMonth = await ran({ type: 'custom', dataset: 'activities', group: 'month', period: 'all' });
    const months = groupsOf(byMonth);
    assert.equal(byMonth.summary[0].value, 165);
    assert.match(months.headline ?? '', /leads, with 9 of 165 \(5%\)\.$/);
    assert.equal(chartBars(months.chart!).left, 10);
  } finally { await alone.close(); }
});
