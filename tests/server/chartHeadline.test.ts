import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartHeadline, type ReportChart } from '../../shared/reportCatalog.ts';
import { renderReportDocumentPdf } from '../../server/lib/pdfReport.ts';
import { pdfStructure } from './helpers.ts';
import { REPORT_FORMAT, type ReportDocument } from '../../shared/reportCatalog.ts';

/**
 * A section of the report library is headed by the sentence its chart's figures support, as an Analysis chapter is:
 * what leads and its share of the whole, the busiest point of a series, or where a level stands against where it
 * started. Nothing is said that the figures do not hold, and a level is never summed.
 */

const chart = (over: Partial<ReportChart>): ReportChart => ({ title: 'Entries by category', kind: 'number', bars: [], table: 't', column: 'n', ...over });

test('counts that add up: what leads, and its share of the whole', () => {
  assert.equal(chartHeadline(chart({ bars: [{ label: 'Reconciliation', value: 14 }, { label: 'Research', value: 4 }, { label: 'Training', value: 2 }] })),
    'Reconciliation leads, with 14 of 20 (70%).');
  assert.equal(chartHeadline(chart({ title: 'Hours by duty type', kind: 'hours', bars: [{ label: 'Staff duty', value: 120 }, { label: 'Fire watch', value: 80 }] })),
    'Staff duty leads, with 120 h of 200 h (60%).');
  assert.equal(chartHeadline(chart({ kind: 'money', bars: [{ label: 'O&MMC', value: 41250 }, { label: 'RPMC', value: 8750 }] }), '$'),
    'O&MMC leads, with $41.3K of $50.0K (83%).');
});

test('a series over time: its busiest point, and how many of its periods had any', () => {
  assert.equal(chartHeadline(chart({ title: 'Entries by month', shape: 'columns', bars: [{ label: 'Jul 2026', value: 3 }, { label: 'Aug 2026', value: 9 }, { label: 'Sep 2026', value: 4 }] })),
    'Aug 2026 had the most: 9 of 16.');
  assert.equal(chartHeadline(chart({ title: 'Entries by week', shape: 'columns', bars: [{ label: '05 Oct 26', value: 0 }, { label: '12 Oct 26', value: 5 }, { label: '19 Oct 26', value: 2 }, { label: '26 Oct 26', value: 0 }] })),
    'The week of 12 Oct 26 had the most: 5 of 7; 2 of 4 weeks had any.');
});

test('a level is never summed: where it stands now against where it started, or which stands highest', () => {
  assert.equal(chartHeadline(chart({ title: 'Open on each report', shape: 'columns', level: true, bars: [{ label: '01 Oct 26', value: 20 }, { label: '15 Oct 26', value: 16 }, { label: '29 Oct 26', value: 12 }] })),
    '12 at 29 Oct 26, down from 20 at 01 Oct 26.');
  assert.equal(chartHeadline(chart({ title: 'Marines who have met each requirement', level: true, bars: [{ label: 'Annual PFT', value: 38 }, { label: 'Rifle qualification', value: 31 }] })),
    'Annual PFT stands highest, at 38.');
  // A share is a level too, and so is a figure that goes below zero.
  assert.equal(chartHeadline(chart({ title: 'Share with an outcome by month', kind: 'percent', shape: 'columns', bars: [{ label: 'Jul 2026', value: 40 }, { label: 'Sep 2026', value: 55 }] })),
    '55% at Sep 2026, up from 40% at Jul 2026.');
  assert.equal(chartHeadline(chart({ kind: 'money', bars: [{ label: 'Obligated', value: 900 }, { label: 'De-obligated', value: -400 }] })), 'Obligated stands highest, at $900.');
});

test('nothing is said where the figures do not settle it: one bar, nothing in them, or two leading together', () => {
  assert.equal(chartHeadline(chart({ bars: [{ label: 'Only', value: 5 }] })), null);
  assert.equal(chartHeadline(chart({ bars: [{ label: 'A', value: 5 }, { label: 'B', value: 0 }] })), null);
  assert.equal(chartHeadline(chart({ bars: [{ label: 'A', value: 0 }, { label: 'B', value: 0 }] })), null);
  assert.equal(chartHeadline(chart({ bars: [{ label: 'A', value: 4 }, { label: 'B', value: 4 }, { label: 'C', value: 1 }] })), null);
});

test('printed, the section’s name stands over its headline in small capitals, and the headline reads as its title', async () => {
  const doc: ReportDocument = {
    format: REPORT_FORMAT, type: 'activity', title: 'Activity', about: 'Cpl Ana Diaz', unit: 'G-8 Comptroller', period: { from: '2026-07-01', to: '2026-09-30', label: '01 JUL 26 to 30 SEP 26' },
    generated: { at: '2026-10-01T13:00:00.000Z', on: '2026-10-01', by: 'Cpl Ana Diaz' }, filters: [], marking: 'CUI//PRVCY', currency: '$', summary: [],
    sections: [{ id: 'm', heading: 'Month by month', headline: 'Aug 2026 had the most: 9 of 16.', tables: [{ id: 't', title: 'Months', columns: [{ key: 'm', label: 'Month' }, { key: 'n', label: 'Entries', kind: 'number' }], rows: [{ m: 'Jul 2026', n: 3 }, { m: 'Aug 2026', n: 9 }, { m: 'Sep 2026', n: 4 }], total: 3, empty: 'None.' }] }],
    notes: [], primary: 't',
  };
  const parts = pdfStructure(await renderReportDocumentPdf(doc)).parts;
  const at = parts.findIndex((p) => p.type === 'H2' && p.text === 'MONTH BY MONTH');
  assert.ok(at >= 0, 'the section is an H2 in capitals');
  assert.ok(parts.slice(at + 1).some((p) => p.type === 'P' && p.text.includes('Aug 2026 had the most: 9 of 16.')), 'and its headline follows it');
});
