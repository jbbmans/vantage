/**
 * The report center (ADR-0020): one place every report is built, whoever it is about and whatever it is drawn
 * into. Each builder reads through the code the page it reports already uses (the analysis, the unit dashboard, the
 * workload, the personnel roster, the duty scoring versions) and answers a ReportDocument; the screen, the print page, the
 * PDF, the CSV, the workbook and the JSON are all drawn from that one document.
 *
 * Who it may be about is decided here, before anything is read or written:
 * - oneself, always, with every record one keeps, private ones included;
 * - another Marine through opening their record in a unit one leads (subjectUnits), with what they shared with every unit
 *   of that Unit Instance where one opens their record, as the Analysis reads it;
 * - a unit through viewing its shared records (the roster also through managing its members), with what is shared in it
 *   and the units beneath it. Figures by Marine need opening member records there, as the unit dashboard does.
 * A file leaves Vantage: another Marine's records as a spreadsheet or data file, and any unit's report as a file, need the
 * export permission in every unit the report reads. Printing is reading; whoever may see a report may print it, and the
 * print is audited. A read about another Marine is audited once for each unit read, so every unit's access log shows it.
 */

// The parts live in reportCenter/, one concern to a file. These are the names other modules use.

export { LIMIT_WORDS, SCAN_READ, scanned, words, personName, namesOf } from './reportCenter/helpers.ts';
export { resolveTarget } from './reportCenter/target.ts';
export type { ReportTarget, Period } from './reportCenter/target.ts';
export { addMonths, standing, requirementStandings } from './reportCenter/standings.ts';
export type { Requirement, TrainingRow, StandingPerson, RequirementStanding } from './reportCenter/standings.ts';
export { CASE_AGE_BANDS, CLOSED_CASE_SQL, readCases, caseDay, isClosed, procedureLabel, ageOf, amountOf, shorterPeriodHelps } from './reportCenter/caseReads.ts';
export type { CaseRow, CaseOptions } from './reportCenter/caseReads.ts';
export { buildReportDocument } from './reportCenter/document.ts';
export { runReport, reportExport, cutTables, renderFile } from './reportCenter/run.ts';
export type { ReportFile } from './reportCenter/run.ts';
export { DEFINITION_LIMIT, listDefinitions, saveDefinition, deleteDefinition } from './reportCenter/definitions.ts';
export type { ReportDefinition, DefinitionInput } from './reportCenter/definitions.ts';
