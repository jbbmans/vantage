/**
 * The Unit Manager console's structure and configuration pages (ADR-0012): units and teams, billets, unit roles,
 * duty types, training requirements, work and report settings, and imports and exports. The server decides every change
 * against the caller's Unit Instance permissions; a page only hides what the role cannot use.
 */

export { UnitsAndTeams } from './config/UnitsAndTeams';
export { Invitations } from './config/Invitations';
export { Billets } from './config/Billets';
export { UnitRoles } from './config/UnitRoles';
export { Duty } from './config/Duty';
export { ErrorReportTypes } from './config/ErrorReportTypes';
export { Training } from './config/Training';
export { WorkAndReports } from './config/WorkAndReports';
export { ImportsExports } from './config/ImportsExports';
export { EnterpriseControlsPanel } from './config/EnterpriseControlsPanel';
