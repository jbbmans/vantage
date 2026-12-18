import { lazyPage, type LazyPage } from '@/lib/lazyPage';
import { movedTo } from '@/config/nav';

/**
 * The pages inside the application's frame, each loaded on demand (lazyPage). They are declared here, away from the
 * routes, so that the route table, the background warm-up and the hover on a link all name the same page and its code is
 * fetched once.
 */
export const Workbench = lazyPage(() => import('@/pages/Workbench'));
export const Work = lazyPage(() => import('@/pages/Work'));
export const WorkItemPage = lazyPage(() => import('@/pages/WorkItemPage'));
export const RecordHub = lazyPage(() => import('@/pages/RecordHub'));
export const Records = lazyPage(() => import('@/pages/Records'));
export const Timeline = lazyPage(() => import('@/pages/Timeline'));
export const RecordDetail = lazyPage(() => import('@/pages/RecordDetail'));
export const WorkDetail = lazyPage(() => import('@/pages/WorkDetail'));
export const Correspondence = lazyPage(() => import('@/pages/Correspondence'));
export const ErrorReports = lazyPage(() => import('@/pages/ErrorReports'));
export const Duty = lazyPage(() => import('@/pages/Duty'));
export const Readiness = lazyPage(() => import('@/pages/Readiness'));
export const Goals = lazyPage(() => import('@/pages/Goals'));
export const Career = lazyPage(() => import('@/pages/Career'));
export const Maradmins = lazyPage(() => import('@/pages/Maradmins'));
export const ReportStudio = lazyPage(() => import('@/pages/ReportStudio'));
export const Reports = lazyPage(() => import('@/pages/Reports'));
export const ReportLibrary = lazyPage(() => import('@/pages/ReportLibrary'));
export const Team = lazyPage(() => import('@/pages/Team'));
export const MemberDetail = lazyPage(() => import('@/pages/MemberDetail'));
export const TeamMessage = lazyPage(() => import('@/pages/TeamMessage'));
export const Settings = lazyPage(() => import('@/pages/Settings'));
export const Help = lazyPage(() => import('@/pages/Help'));
export const Manual = lazyPage(() => import('@/pages/Manual'));
export const Support = lazyPage(() => import('@/pages/Support'));
export const Reference = lazyPage(() => import('@/pages/Reference'));
export const Notifications = lazyPage(() => import('@/pages/Notifications'));
export const Profile = lazyPage(() => import('@/pages/Profile'));

/** Anything that can be fetched ahead: every page above, whatever its props. */
type Fetchable = Pick<LazyPage<never>, 'preload'>;

/**
 * The order the background warm-up fetches them in: the queue and its case page first, then tasks, the record and the
 * team, then the rest, least used last.
 */
export const WARM_ORDER: Fetchable[] = [
  Workbench, WorkItemPage, Work, RecordHub, Records, Team, Notifications, Goals, Timeline, Reports, Profile, Settings,
  RecordDetail, WorkDetail, MemberDetail, ReportStudio, ReportLibrary, Career, Readiness, Duty, Reference, Help, Manual,
  Correspondence, ErrorReports, TeamMessage, Maradmins, Support,
];

/** Which page an address opens, first match wins. The routes in App.tsx are the authority; this only has to be right often. */
const BY_ADDRESS: Array<[RegExp, Fetchable]> = [
  [/^\/work\/queue\b/, Workbench],
  [/^\/work\/items\//, WorkItemPage],
  [/^\/work\/(tasks|projects)\b/, Work],
  [/^\/work\/correspondence\b/, Correspondence],
  [/^\/work\/error-reports\b/, ErrorReports],
  [/^\/record\/activities\b/, Records],
  [/^\/record\/timeline\b/, Timeline],
  [/^\/record\/duty\b/, Duty],
  [/^\/record(\/|$)/, RecordHub],
  [/^\/records\/[^/]+\/[^/]+/, WorkDetail],
  [/^\/records\/[^/]+/, RecordDetail],
  [/^\/goals\b/, Goals],
  [/^\/career\/readiness\b/, Readiness],
  [/^\/career(\/|$)/, Career],
  [/^\/reports\/analysis\b/, Reports],
  [/^\/reports\/library\b/, ReportLibrary],
  [/^\/reports$/, ReportStudio],
  [/^\/reference\b/, Reference],
  [/^\/maradmins\b/, Maradmins],
  [/^\/team\/messages\//, TeamMessage],
  [/^\/team(\/(workload|roster|dashboard|invitations|roles|units|access-log))?$/, Team],
  [/^\/team\/[^/]+$/, MemberDetail],
  [/^\/notifications\b/, Notifications],
  [/^\/profile\b/, Profile],
  [/^\/settings\b/, Settings],
  [/^\/help\/manual\b/, Manual],
  [/^\/help$/, Help],
  [/^\/support\b/, Support],
];

/**
 * Fetches the page an address inside the application opens, if it is one of these and not here yet. Called when a link
 * is pointed at or focused, so the click that follows finds the page ready. An address that has moved is read as where
 * it lives now; one this table does not know is left for the click.
 */
export function fetchPageAt(pathname: string, search = ''): void {
  const target = movedTo(pathname, search)?.split(/[?#]/)[0] ?? pathname;
  const page = BY_ADDRESS.find(([address]) => address.test(target))?.[1];
  page?.preload().catch(() => undefined);
}
