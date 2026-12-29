import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, type TestApp } from './helpers.ts';
import { errorReportTypesOf } from '../../server/services/unitConfig.ts';
import type { ReportDocument } from '../../shared/reportCatalog.ts';

/**
 * The day an error report was withdrawn is the reader's (ADR-0020 §2): the Error report prints the day the Error reports
 * page shows them, not the UTC date of the moment it was stored.
 */

let app: TestApp;
let op: { token: string; id: string };
let ulo: string;

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  const type = errorReportTypesOf(app.ctx, 'G8').find((t) => t.code === 'ULO')!;
  ulo = type.id;
  // Kept as filing and withdrawing leave them: a withdrawn report is never changed afterwards, so its moment is set here.
  const file = (id: string, asOf: string, withdrawnAt: string | null) => {
    app.ctx.db.prepare(`INSERT INTO source_files (id, user_id, unit_id, visibility, filename, content_type, kind, byte_size, sha256, scan_status, content, created_at)
      VALUES (?, ?, 'G8', 'unit', ?, 'text/csv', 'delimited', 1, ?, 'clean', ?, ?)`).run(`src-${id}`, op.id, `${id}.csv`, `sha-${id}`, Buffer.from('x'), `${asOf}T15:00:00.000Z`);
    app.ctx.db.prepare(`INSERT INTO error_snapshots (id, org_id, unit_id, type_id, source_file_id, filename, sha256, as_of, sheet_name, header_row, key_columns, columns, closed_statuses,
        row_count, open_count, open_cents, rejected_rows, rejections, note, filed_by, filed_at, withdrawn_at, withdrawn_by, withdrawn_reason)
      VALUES (?, 'G8', 'G8', ?, ?, ?, ?, ?, 'Sheet1', 1, '["Document"]', '{}', '["closed"]', 0, 0, 0, 0, '[]', NULL, ?, ?, ?, ?, ?)`).run(
      id, ulo, `src-${id}`, `${id}.csv`, `sha-${id}`, asOf, op.id, `${asOf}T15:00:00.000Z`, withdrawnAt, withdrawnAt && op.id, withdrawnAt && 'Filed against the wrong day');
  };
  file('stands', '2026-12-20', null);
  file('withdrawn', '2026-12-26', '2026-12-28T01:30:00.000Z');
});
after(async () => { await app.close(); });

const withdrawnCell = async () => {
  const run = await app.call('GET', `/api/report-center/run?type=comparison&unit_id=G8&error_type=${ulo}`, { token: op.token });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const reports = (run.body as ReportDocument).sections.flatMap((s) => s.tables).find((t) => t.id === 'reports')!;
  return reports.rows.find((r) => r.file === 'withdrawn.csv')!.withdrawn;
};

test('a report withdrawn in the evening is printed under the reader’s day', async () => {
  const zone = (timezone: string | null) => app.call('PUT', '/api/me/profile', { token: op.token, body: { timezone } });
  assert.equal((await zone('America/New_York')).status, 200);
  assert.equal(await withdrawnCell(), '2026-12-27: Filed against the wrong day', 'half past eight in the evening of the 27th');
  assert.equal((await zone('Asia/Tokyo')).status, 200);
  assert.equal(await withdrawnCell(), '2026-12-28: Filed against the wrong day', 'the morning of the 28th for a reader in Japan');
});
