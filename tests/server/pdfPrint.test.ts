import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { pdfLayout, type PdfRun } from './helpers.ts';
import { BLUE, HAIR, INK, INK2, LINE, MUTED, RAMP } from '../../server/lib/pdfDesign.ts';
import { renderReportDocumentPdf } from '../../server/lib/pdfReport.ts';
import { renderAnalysisPdf } from '../../server/services/analyticsPdf.ts';
import { renderReportPdf } from '../../server/services/pdf.ts';
import { LANDSCAPE_COLUMNS, REPORT_FORMAT, type ReportDocument } from '../../shared/reportCatalog.ts';

/**
 * Most units print in black and white (ADR-0070). These hold that every report PDF reads there as it does on screen:
 * each part of a chart is its own grey, text and rules are dark enough that a laser prints them solid rather than as
 * dots, and nothing is printed nearer the edge than an office printer reaches.
 */

/** The grey a colour prints as: its luma, from 0 (black) to 255 (white), as a printer driver converts it. */
const grey = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

test('printed in black and white, each part of a chart is its own grey, and text and rules print solid', () => {
  // The four parts a chart shades step from dark to light, each at least 30 of 255 from the next; a fifth is hatched.
  const shades = RAMP.map(grey);
  for (let i = 1; i < shades.length; i += 1) assert.ok(shades[i] - shades[i - 1] >= 30, `part ${i + 1} prints ${Math.round(shades[i])}, too near part ${i}'s ${Math.round(shades[i - 1])}`);
  // The lightest part still prints, against the white of the page, and the blue as a mid-dark grey between ink and white.
  assert.ok(shades[shades.length - 1] <= 235, `the lightest part prints (${Math.round(shades[shades.length - 1])})`);
  assert.equal(RAMP[0], BLUE);
  assert.ok(grey(BLUE) >= 70 && grey(BLUE) <= 130, `the blue prints as a mid-dark grey (${Math.round(grey(BLUE))})`);
  // Every text colour is dark enough to print solid at seven points.
  for (const [name, c] of [['ink', INK], ['second ink', INK2], ['muted', MUTED]] as const) assert.ok(grey(c) <= 100, `${name} text prints solid (${Math.round(grey(c))})`);
  // A rule is drawn in the ink, thin: on screen it shows light, and in print it stays a line rather than a row of dots.
  assert.equal(LINE, INK);
  assert.ok(HAIR > 0 && HAIR <= 0.3, `a hairline is a hairline (${HAIR} pt)`);
});

const ruler = new PDFDocument();
const FONTS: Record<string, string> = { F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Helvetica-Oblique' };
const widthOf = (r: PdfRun) => ruler.font(FONTS[r.font] ?? 'Helvetica').fontSize(r.size).widthOfString(r.text.trimEnd());

test('nothing is printed within a third of an inch of the page’s edge, where an office printer stops', async () => {
  const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/pdf/${name}.json`, import.meta.url), 'utf8'));
  const base: ReportDocument = {
    format: REPORT_FORMAT, type: 'activity', title: 'Activity', about: 'Cpl Ana Diaz', unit: 'G-8 Comptroller',
    period: { from: '2026-07-01', to: '2026-09-30', label: '01 JUL 26 to 30 SEP 26' }, generated: { at: '2026-10-01T13:00:00.000Z', on: '2026-10-01', by: 'Cpl Ana Diaz' },
    filters: [{ label: 'Area', value: 'Every area' }], marking: 'CUI//PRVCY', currency: '$', summary: [{ label: 'Entries', value: 40, kind: 'number' }],
    sections: [{ id: 's', heading: 'Every activity', chart: { title: 'Entries by month', kind: 'number', bars: [{ label: 'Jul', value: 13 }, { label: 'Aug', value: 15 }], table: 't', column: 'n' }, tables: [{ id: 't', title: 'Months', columns: [{ key: 'm', label: 'Month' }, { key: 'n', label: 'Entries', kind: 'number' }], rows: Array.from({ length: 60 }, (_, i) => ({ m: `Month ${i + 1}`, n: i })), total: 60, empty: 'None.' }] }],
    notes: ['Drawn from your own records.'], primary: 't',
  };
  const columns = Array.from({ length: LANDSCAPE_COLUMNS + 2 }, (_, i) => ({ key: `c${i}`, label: `Column ${i}`, width: 8 }));
  const files = {
    analysis: await renderAnalysisPdf({ ...fixture('analysis'), classification: 'CUI//PRVCY' }),
    report: await renderReportDocumentPdf(base),
    landscape: await renderReportDocumentPdf({ ...base, sections: [{ id: 'w', heading: 'Wide', tables: [{ id: 'w', title: 'Wide table', columns, rows: Array.from({ length: 40 }, (_, r) => Object.fromEntries(columns.map((c, i) => [c.key, `r${r} c${i}`]))), total: 40, empty: 'None.' }] }] }),
    input: await renderReportPdf({ ...fixture('input'), classification: 'CUI//PRVCY' }),
  };
  const EDGE = 24;
  for (const [name, file] of Object.entries(files)) {
    for (const [i, page] of pdfLayout(file).entries()) {
      for (const r of page.runs) {
        const where = `${name}, page ${i + 1}: "${r.text.trim()}"`;
        assert.ok(r.x >= EDGE && r.x + widthOf(r) <= page.width - EDGE, `${where} keeps a third of an inch from the side (${r.x.toFixed(1)} to ${(r.x + widthOf(r)).toFixed(1)})`);
        assert.ok(r.top - r.size * 0.75 >= EDGE && r.top + r.size * 0.25 <= page.height - EDGE, `${where} keeps a third of an inch from the top and the foot (${r.top.toFixed(1)})`);
      }
      for (const box of page.rects) {
        assert.ok(box.x >= EDGE - 0.01 && box.x + box.w <= page.width - EDGE + 0.01 && box.top >= EDGE - 0.01 && box.top + box.h <= page.height - EDGE + 0.01, `${name}, page ${i + 1}: a box at ${box.x}, ${box.top} keeps from the edge`);
      }
    }
  }
});
