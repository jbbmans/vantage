/**
 * The shapes the Vantage Administrator console and the Unit Manager console read (ADR-0006): organizations, their roles, Vantage access
 * requests, accounts as Vantage support sees them, and "why can they?" explanations.
 */
import type { Tone } from '@/components/ui/primitives';
import type { OrgStatus } from '../../shared/api/me';
import type { AccessGrant } from '../../shared/api/orgs';

export type { OrgStatus, OrgSummary } from '../../shared/api/me';
export type { ExplainedSource, UnitExplanation } from '../../shared/api/org';
export type {
  AccessGrant, OrgCounts, OrgMember, OrgMembersPage, OrgRoleHolder, OrgUnit, PermissionCatalogEntry, PublicOrg, RoleCatalogEntry,
} from '../../shared/api/orgs';
export type { OrgListing, PlatformAccount } from '../../shared/api/platform';

export type OrgRoleKey = 'owner' | 'admin' | 'records' | 'auditor';
export type PlatformRoleKey = 'owner' | 'admin' | 'support' | 'auditor';

export const ACCESS_TONE: Record<AccessGrant['status'], Tone> = { pending: 'warn', active: 'accent', denied: 'neutral', revoked: 'bad', expired: 'neutral', ended: 'neutral', withdrawn: 'neutral' };
export const ACCESS_LABEL: Record<AccessGrant['status'], string> = { pending: 'Waiting', active: 'Open', denied: 'Denied', revoked: 'Ended by the Unit Instance', expired: 'Expired', ended: 'Finished', withdrawn: 'Withdrawn' };
export const ORG_STATUS_TONE: Record<OrgStatus, Tone> = { active: 'good', suspended: 'warn', archived: 'neutral' };

export const personName = (p: { rank_abbr?: string | null; first_name: string; last_name: string }) => `${p.rank_abbr ? `${p.rank_abbr} ` : ''}${p.first_name} ${p.last_name}`.trim();

/** "in 3 h 20 min", "in 12 min", or "ended". */
export function remaining(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return 'ended';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `in ${h} h${m ? ` ${m} min` : ''}`;
}

/** A date input's value as the end of that day, local time, for "until" grants. */
export const endOfDay = (day: string) => (day ? new Date(`${day}T23:59:00`).toISOString() : null);

/** Tomorrow as a date input's value: the earliest end a time-bound grant may have. */
export const tomorrowKey = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
