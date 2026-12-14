import type { AppContext, SessionUser } from '../../context.ts';
import { now } from '../../lib/ids.ts';
import { zonedDay } from '../../lib/clock.ts';
import { zoneOf } from '../../lib/zone.ts';
import type { Scope } from '../../authz/scope.ts';
import { DEFAULT_REPORT_MARKING, REPORT_FORMAT, REPORT_SPECS, chartHeadline, type ReportDocument, type ReportQuery, type ReportSection } from '../../../shared/reportCatalog.ts';
import { namesOf, unitLabel, unitsLabel } from './helpers.ts';
import { type ReportTarget, periodOf, type Built } from './target.ts';
import { buildIndividual, buildStatistics, buildActivity } from './recordReports.ts';
import { buildTraining } from './trainingReport.ts';
import { buildUnit, buildLeadership, buildPersonnel, buildWorkload } from './unitReports.ts';
import { buildDuty } from './dutyReport.ts';
import { buildFinancial, buildErrors } from './caseReports.ts';
import { buildComparisonReport } from './comparisonReport.ts';
import { buildCustom } from './customReport.ts';

/**
 * The document: the builder a report type names, and what every report says about itself.
 */

function aboutLine(ctx: AppContext, t: ReportTarget): string {
  if (t.subject === 'unit') {
    const beneath = t.unitIds.length - 1;
    return `${unitLabel(ctx, t.unitId) || 'Unit'}${beneath ? ` and ${beneath} unit${beneath === 1 ? '' : 's'} beneath it` : ''}`;
  }
  return namesOf(ctx, [t.userId]).get(t.userId!) || 'Marine';
}

const ROLLING_PERIODS = ['last30', 'last90', 'last12'];

const withHeadline = (s: ReportSection, currency: string): ReportSection => {
  if (s.headline || !s.chart) return s;
  const headline = chartHeadline(s.chart, currency);
  return headline ? { ...s, headline } : s;
};

export function buildReportDocument(ctx: AppContext, user: SessionUser, scope: Scope, q: ReportQuery, t: ReportTarget): ReportDocument {
  const spec = REPORT_SPECS[q.type];
  const period = periodOf(ctx, q);
  const dated = () => period ?? { from: null, to: null, label: 'All time' };
  const built: Built = (() => {
    switch (q.type) {
      case 'individual': return buildIndividual(ctx, t, q);
      case 'statistics': return buildStatistics(ctx, user, scope, t, q);
      case 'activity': return buildActivity(ctx, t, q, period);
      case 'training': return buildTraining(ctx, user, t, q, period);
      case 'unit': return buildUnit(ctx, t, dated());
      case 'leadership': return buildLeadership(ctx, user, t, dated());
      case 'personnel': return buildPersonnel(ctx, user, scope, t, q);
      case 'workload': return buildWorkload(ctx, user, scope, t, dated());
      case 'duty': return buildDuty(ctx, user, t, q, period);
      case 'financial': return buildFinancial(ctx, user, t, q, dated());
      case 'errors': return buildErrors(ctx, user, t, q);
      case 'comparison': return buildComparisonReport(ctx, scope, t, q);
      case 'custom': return buildCustom(ctx, t, q, period);
    }
  })();
  const docPeriod = built.period !== undefined ? built.period : period;
  const today = zonedDay(zoneOf(ctx, user));
  // A rolling window is read through tomorrow (shared/metrics.ts), so work dated a day ahead east of the server counts;
  // on paper it ends today, as its name says.
  const rolling = !(q.from && q.to) && ROLLING_PERIODS.includes(q.period || spec.period || '');
  const shownTo = docPeriod?.to && rolling && docPeriod.to > today ? today : docPeriod?.to ?? null;
  return {
    format: REPORT_FORMAT, type: q.type, title: spec.title, about: aboutLine(ctx, t),
    // About another Marine, every unit the report reads, the anchor first, as the source note and the Analysis PDF name them.
    unit: t.subject === 'self' ? unitLabel(ctx, scope.primaryUnitId) : t.subject === 'member' ? unitsLabel(ctx, t.detailUnits) ?? unitLabel(ctx, t.unitId) : unitLabel(ctx, t.unitId),
    period: docPeriod ? { from: docPeriod.from, to: shownTo, label: docPeriod.label } : null,
    generated: { at: now(), on: today, by: namesOf(ctx, [user.id]).get(user.id) || user.username },
    filters: [...(docPeriod ? [{ label: 'Period', value: docPeriod.label }] : []), ...(built.filters || [])],
    marking: ctx.runtime.reportMarking || DEFAULT_REPORT_MARKING,
    currency: ctx.runtime.metrics.currency_symbol,
    // Each section with a chart is headed by the sentence its figures support, as the Analysis's sections are.
    summary: built.summary, sections: built.sections.map((s) => withHeadline(s, ctx.runtime.metrics.currency_symbol)), notes: built.notes, primary: built.primary,
    ...(built.privacy ? { privacy: built.privacy } : {}),
  };
}
