import type { AppContext, SessionUser } from '../../context.ts';
import { forbidden } from '../../lib/errors.ts';
import { audit } from '../audit.ts';
import type { ExportJob } from '../exportLane.ts';
import type { Scope } from '../../authz/scope.ts';
import { renderReportDocumentPdf } from '../../lib/pdfReport.ts';
import { writeWorkbook, type SheetOut } from '../../lib/workbook.ts';
import { rowsToCsv } from '../../../shared/csv.ts';
import {
  allTables, primaryTable, reportFileName, tableMatrix, type ReportDocument, type ReportFileFormat, type ReportQuery,
} from '../../../shared/reportCatalog.ts';
import { type ReportTarget, auditUnits, resolveTarget } from './target.ts';
import { buildReportDocument } from './document.ts';

/**
 * A report on screen, on the print page, or as a file through the export lane, and how each is audited.
 */

type Purpose = 'view' | 'print';

const auditDetail = (doc: ReportDocument, format?: string) => {
  const rows = primaryTable(doc)?.total ?? 0;
  return [doc.type, format, doc.period?.label, `${rows} row${rows === 1 ? '' : 's'}`].filter(Boolean).join('; ');
};

/** A report on screen or on the print page. Reading someone else's, or a unit's, and every print, is audited. */
export function runReport(ctx: AppContext, user: SessionUser, scope: Scope, q: ReportQuery, purpose: Purpose, ip?: string): ReportDocument & { files: ReportFileFormat[] } {
  const t = resolveTarget(ctx, user, scope, q);
  const doc = buildReportDocument(ctx, user, scope, q, t);
  const printing = purpose === 'print';
  if (printing || t.subject !== 'self') {
    for (const unit of auditUnits(t)) {
      audit(ctx, {
        actor_id: user.id, action: printing ? 'print_report' : 'view_report', entity: 'report', entity_id: q.type,
        subject_id: t.subject === 'member' ? t.userId : null, unit_id: unit, detail: auditDetail(doc), ip,
      });
    }
  }
  return { ...doc, files: t.files };
}

/**
 * A file the report center sends. `rows`, on a CSV, is how many rows of its table it holds and how many there were, so
 * a cut file says so in its response as well as on the screen that offers it.
 */
export interface ReportFile { body: Buffer | string; contentType: string; filename: string; rows?: { shown: number; total: number } }

/** The target a report is drawn for, and the file it may leave as, or a refusal. */
function exportTarget(ctx: AppContext, user: SessionUser, scope: Scope, q: ReportQuery, format: ReportFileFormat): ReportTarget {
  const t = resolveTarget(ctx, user, scope, q);
  if (!t.files.includes(format)) {
    throw forbidden(t.subject === 'member'
      ? 'Taking another Marine’s records away as a spreadsheet or data file needs the export permission in every unit the report reads. The PDF is yours to download.'
      : 'Downloading a unit’s report needs the export permission in every unit it reads. You may view and print it.');
  }
  return t;
}

/** Whether a target decided now still covers everything a file drawn for an earlier one holds: the same report, no unit or Marine more. */
const covers = (current: ReportTarget, drawn: ReportTarget) =>
  current.subject === drawn.subject && current.userId === drawn.userId && current.unitId === drawn.unitId
  && drawn.unitIds.every((u) => current.unitIds.includes(u)) && drawn.detailUnits.every((u) => current.detailUnits.includes(u));

/**
 * A report as a file, sent through the export lane (ADR-0057). Whether the reader may take it away is decided here, before
 * it waits, and decided again when its turn comes and once more when the file is drawn, each time on the session, the
 * account and the scope as they are then (ADR-0035). The line can hold a request for seconds; a role, a membership, a
 * session or an account ended meanwhile ends the export, no file leaves, and nothing is audited as exported. At its turn
 * the report is drawn for what the reader reads then, so a unit they left meanwhile is left out of it.
 */
export function reportExport(ctx: AppContext, user: SessionUser, scope: Scope, q: ReportQuery, format: ReportFileFormat, ip?: string): ExportJob {
  exportTarget(ctx, user, scope, q, format);
  return {
    authority: 'session',
    draw: async (spool, turn) => {
      const target = exportTarget(ctx, turn.user, turn.scope, q, format);
      const doc = buildReportDocument(ctx, turn.user, turn.scope, q, target);
      const file = await renderFile(doc, format);
      await spool.write(file.body);
      return {
        filename: file.filename, contentType: file.contentType,
        // A CSV has nowhere of its own to say it was cut, so the response says how many of the table's rows it holds.
        ...(file.rows ? { headers: { 'X-Vantage-Rows': `${file.rows.shown}/${file.rows.total}` } } : {}),
        stillHeld: (after) => {
          if (!covers(exportTarget(ctx, after.user, after.scope, q, format), target)) throw forbidden('Your access changed while the file was being drawn. Run the report again.', 'access_changed');
        },
        audit: () => {
          for (const unit of auditUnits(target)) {
            audit(ctx, {
              actor_id: user.id, action: 'export_report', entity: 'report', entity_id: q.type,
              subject_id: target.subject === 'member' ? target.userId : null, unit_id: unit, detail: auditDetail(doc, format.toUpperCase()), ip,
            });
          }
        },
      };
    },
  };
}

export const cutTables = (doc: ReportDocument) => allTables(doc).filter((tbl) => tbl.total > tbl.rows.length);

/** One document drawn into a file: the PDF layout, the main table as CSV, every table in a workbook, or the document itself. */
export async function renderFile(doc: ReportDocument, format: ReportFileFormat): Promise<ReportFile> {
  if (format === 'pdf') return { body: await renderReportDocumentPdf(doc), contentType: 'application/pdf', filename: reportFileName(doc, 'pdf') };
  if (format === 'json') return { body: JSON.stringify(doc, null, 2), contentType: 'application/json; charset=utf-8', filename: reportFileName(doc, 'json') };
  if (format === 'csv') {
    const main = primaryTable(doc);
    const [header, ...rest] = main ? tableMatrix(main) : [['No data']];
    const heads = header.map(String);
    const csv = rowsToCsv(rest.map((r) => Object.fromEntries(heads.map((h, i) => [h, r[i]]))), heads);
    // The handling line is the file's first row, as it is the first line of every page (ADR-0020; register:
    // c31-csv-no-handling-line). The table's header is the row after it.
    const marking = rowsToCsv([], [doc.marking]);
    return {
      body: `\uFEFF${marking}\r\n${csv}`, contentType: 'text/csv; charset=utf-8', filename: reportFileName(doc, 'csv'),
      ...(main ? { rows: { shown: main.rows.length, total: main.total } } : {}),
    };
  }
  const about: SheetOut = {
    name: 'About',
    rows: [
      [doc.title], [doc.marking], [],
      ...(doc.privacy ? [['Privacy Act statement', doc.privacy], []] : []),
      ['About', doc.about], ['Unit', doc.unit ?? ''], ['Period', doc.period?.label ?? 'Not dated'],
      ['Generated', `${doc.generated.on} by ${doc.generated.by}`], ...doc.filters.map((f) => [f.label, f.value]), [],
      ...doc.summary.map((f) => [f.label, f.value]), [],
      ...doc.notes.map((n) => [n]),
      ...cutTables(doc).map((tbl) => [`${tbl.title}: the first ${tbl.rows.length.toLocaleString('en-US')} of ${tbl.total.toLocaleString('en-US')} rows. Narrow the filters for the rest.`]),
    ],
  };
  const sheets = allTables(doc).map((tbl) => ({ name: tbl.title, rows: tableMatrix(tbl) }));
  return { body: writeWorkbook([about, ...sheets]), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: reportFileName(doc, 'xlsx') };
}
