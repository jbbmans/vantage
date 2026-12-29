/**
 * Operational limits a Vantage Administrator may change while the service runs (ADR-0053). Each is set when the service
 * is deployed, by the environment variable named here, and that value is its ceiling: the console may lower it, never
 * raise it past what the deployment allows. Its floor is the lowest value at which the service still works for the people
 * it limits. The security-relevant ones change only after a second Vantage Administrator approves (ADR-0013's rule).
 *
 * No schema library here: the consoles load this at startup.
 */

export type LimitGroup = 'files' | 'ai' | 'sessions';
export type LimitUnit = 'bytes' | 'count' | 'tokens' | 'requests' | 'minutes' | 'hours';

export interface LimitSpec {
  key: string;
  group: LimitGroup;
  label: string;
  hint: string;
  unit: LimitUnit;
  /** The deployment's setting, whose value is the ceiling. */
  env: string;
  /** The lowest value the console may set. */
  floor: number;
  /** Changed only once a second Vantage Administrator approves. */
  security: boolean;
  /** What a lower value does to what is already open, said beside the change. */
  lowering?: string;
}

const KIB = 1024;
const MIB = 1024 * KIB;

export const LIMITS = [
  { key: 'attachmentMaxBytes', group: 'files', unit: 'bytes', env: 'VANTAGE_ATTACHMENT_MAX_BYTES', floor: 64 * KIB, security: false,
    label: 'Largest attachment', hint: 'The largest file anyone may attach to an entry or a comment, and the most a team message’s files may come to together.',
    lowering: 'Files already attached stay.' },
  { key: 'attachmentsPerRecord', group: 'files', unit: 'count', env: 'VANTAGE_ATTACHMENTS_PER_RECORD', floor: 1, security: false,
    label: 'Files per entry', hint: 'How many files one entry may carry.', lowering: 'An entry that already carries more keeps them; it takes no more.' },
  { key: 'intakeMaxBytes', group: 'files', unit: 'bytes', env: 'VANTAGE_INTAKE_MAX_BYTES', floor: 64 * KIB, security: false,
    label: 'Largest uploaded sheet', hint: 'The largest spreadsheet or email file anyone may upload to import work or file an error report.' },
  { key: 'intakeBytesPerUser', group: 'files', unit: 'bytes', env: 'VANTAGE_INTAKE_MAX_BYTES_PER_USER', floor: MIB, security: false,
    label: 'Uploaded sheets per person', hint: 'How much one person’s uploaded sheets may come to together.', lowering: 'Nothing is removed; a person past it uploads nothing more while they hold that much.' },
  { key: 'recordImportMaxBytes', group: 'files', unit: 'bytes', env: 'VANTAGE_RECORD_IMPORT_MAX_BYTES', floor: 64 * KIB, security: false,
    label: 'Largest record import', hint: 'The largest file a Marine may import their own records from.' },
  { key: 'aiDailyTokens', group: 'ai', unit: 'tokens', env: 'VANTAGE_GENAI_DAILY_TOKEN_BUDGET', floor: 0, security: false,
    label: 'AI tokens a day, for the service', hint: 'What every drafting and analysis request together may spend in a day. At 0 the assistant spends nothing.' },
  { key: 'aiDailyTokensPerUser', group: 'ai', unit: 'tokens', env: 'VANTAGE_GENAI_PER_USER_DAILY_TOKENS', floor: 0, security: false,
    label: 'AI tokens a day, per person', hint: 'What one person’s requests may spend in a day.' },
  { key: 'aiRequestsPerMinute', group: 'ai', unit: 'requests', env: 'VANTAGE_GENAI_REQUESTS_PER_MINUTE', floor: 1, security: false,
    label: 'AI requests a minute, for the service', hint: 'How many requests the service sends the model in a minute, from everyone together.' },
  { key: 'aiRequestsPerUserPerMinute', group: 'ai', unit: 'requests', env: 'VANTAGE_GENAI_PER_USER_REQUESTS_PER_MINUTE', floor: 1, security: false,
    label: 'AI requests a minute, per person', hint: 'How many requests one person may send in a minute.' },
  { key: 'idleMinutes', group: 'sessions', unit: 'minutes', env: 'VANTAGE_IDLE_MINUTES', floor: 5, security: true,
    label: 'Idle sign-out', hint: 'How long a session may sit unused before it ends.', lowering: 'Open sessions unused for longer end at once.' },
  { key: 'staffIdleMinutes', group: 'sessions', unit: 'minutes', env: 'VANTAGE_STAFF_IDLE_MINUTES', floor: 5, security: true,
    label: 'Idle sign-out for Vantage staff', hint: 'The same, for anyone who holds a Vantage staff role. Never longer than everyone else’s.', lowering: 'Open staff sessions unused for longer end at once.' },
  { key: 'sessionHours', group: 'sessions', unit: 'hours', env: 'VANTAGE_SESSION_HOURS', floor: 1, security: true,
    label: 'Longest session', hint: 'How long a session lasts from sign-in, however busy, before its person signs in again.', lowering: 'Open sessions older than this end at once.' },
  { key: 'stepUpMinutes', group: 'sessions', unit: 'minutes', env: 'VANTAGE_SUDO_MINUTES', floor: 2, security: true,
    label: 'Password confirmation lasts', hint: 'How long a confirmation of the password or card covers sensitive changes and both consoles.', lowering: 'Confirmations already given are shortened by the same amount.' },
  { key: 'sessionsPerPerson', group: 'sessions', unit: 'count', env: 'VANTAGE_MAX_SESSIONS', floor: 1, security: true,
    label: 'Sessions per person', hint: 'How many sessions one person may hold open at once; the oldest ends when a sign-in would pass it.', lowering: 'Takes effect at each person’s next sign-in.' },
  { key: 'lockoutAttempts', group: 'sessions', unit: 'count', env: 'VANTAGE_LOCKOUT_ATTEMPTS', floor: 1, security: true,
    label: 'Failed sign-ins before a pause', hint: 'How many wrong passwords or codes in a row pause the account.' },
  { key: 'changesPer15Minutes', group: 'sessions', unit: 'count', env: 'VANTAGE_MUTATIONS_PER_15_MINUTES', floor: 60, security: true,
    label: 'Changes per person in 15 minutes', hint: 'How many changes one person may make in 15 minutes before Vantage asks them to wait.' },
  { key: 'consoleReadsPer15Minutes', group: 'sessions', unit: 'count', env: 'VANTAGE_CONSOLE_READS_PER_15_MINUTES', floor: 300, security: true,
    label: 'Console reads per person in 15 minutes', hint: 'How many pages and lists one person may read from the consoles in 15 minutes. It keeps a script from walking every account.' },
] as const satisfies readonly LimitSpec[];

export type LimitKey = (typeof LIMITS)[number]['key'];
export const LIMIT_KEYS = LIMITS.map((l) => l.key) as LimitKey[];

const BY_KEY = new Map<string, LimitSpec>(LIMITS.map((l) => [l.key, l]));
export const limitSpec = (key: string): LimitSpec | undefined => BY_KEY.get(key);
export const isLimitKey = (key: string): key is LimitKey => BY_KEY.has(key);

export const LIMIT_GROUPS: Array<{ id: LimitGroup; label: string; hint: string }> = [
  { id: 'files', label: 'Files and uploads', hint: 'Lowering one refuses larger files from now on. Nothing already kept is removed.' },
  { id: 'ai', label: 'AI', hint: 'Budgets and rates for drafting and analysis with the configured model.' },
  { id: 'sessions', label: 'Sessions and sign-in', hint: 'Security controls. Each change waits for a second Vantage Administrator to approve it.' },
];

/** The history key a limit's changes are kept under. */
export const limitSetting = (key: string) => `limits.${key}`;

/** A limit's value in words: "10 MB", "15 minutes", "2,000 tokens". */
export function formatLimit(unit: LimitUnit, value: number): string {
  if (unit === 'bytes') {
    if (value >= MIB) { const mb = value / MIB; return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`; }
    if (value >= KIB) return `${Math.round(value / KIB)} KB`;
    return `${value} bytes`;
  }
  const n = value.toLocaleString('en-US');
  if (unit === 'minutes') return `${n} minute${value === 1 ? '' : 's'}`;
  if (unit === 'hours') return `${n} hour${value === 1 ? '' : 's'}`;
  if (unit === 'tokens') return `${n} token${value === 1 ? '' : 's'}`;
  if (unit === 'requests') return `${n} request${value === 1 ? '' : 's'}`;
  return n;
}

/** How long a request to change a security-relevant limit waits for its answer and its use. */
export const LIMIT_APPROVAL_HOURS = 24;
