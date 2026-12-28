/**
 * The permissions document. `docs/security/PERMISSIONS.md` is drawn from the three permission catalogues and their roles
 * (`shared/permissions.ts`) and from the privileged route inventory (`server/authz/privilegedRoutes.ts`), so it never says
 * more or less than the code decides. tests/server/permissionsDoc.test.ts fails while the file differs from what this
 * draws.
 *
 *   node scripts/permissions-doc.ts          check that PERMISSIONS.md is what this draws
 *   node scripts/permissions-doc.ts --write  draw PERMISSIONS.md again
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FULL_UNIT_AUTHORITY, NAMED_ONLY_BITS, ORG_PERMISSION_LIST, ORG_ROLE_KEYS, ORG_ROLES, ORG_STRUCTURE_GRANTS, PERMISSION_LIST,
  PERMISSIONS, PLATFORM_PERMISSION_LIST, PLATFORM_ROLE_KEYS, PLATFORM_ROLES, RECORD_READING_BITS, ROLE_TEMPLATE,
  UNIT_MANAGER_ROLES, VANTAGE_ACCESS_BITS, VANTAGE_ADMINISTRATOR_ROLES, has, listPermissions,
  type OrgPermission, type PlatformPermission,
} from '../shared/permissions.ts';
import { TEAM_CONSOLE_PERMISSIONS } from '../shared/teamConsole.ts';
import { NOT_BULK, PRIVILEGED_ROUTES, type PrivilegedRoute, type RouteAuthority } from '../server/authz/privilegedRoutes.ts';
import { ACCESS_MAX_MINUTES } from '../server/services/access.ts';

export const ROOT = join(import.meta.dirname, '..');
export const PERMISSIONS_FILE = join(ROOT, 'docs', 'security', 'PERMISSIONS.md');

/** Text for one table cell: a backslash is escaped before a pipe is, so neither can end the cell early. */
const cell = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const yes = (held: boolean) => (held ? 'Yes' : 'No');
const code = (s: string) => `\`${cell(s)}\``;
/** "A", "A and B", "A, B and C". */
const and = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

const unitLabel = new Map(PERMISSION_LIST.map((p) => [p.key as string, p.label]));
const orgLabel = new Map<string, string>(ORG_PERMISSION_LIST.map((p) => [p.key, p.label]));
const platformLabel = new Map<string, string>(PLATFORM_PERMISSION_LIST.map((p) => [p.key, p.label]));

/** Who a route's authority names, in the words the consoles use. */
export function authorityLabel(a: RouteAuthority): string {
  if (a === 'unit_leader') return 'The unit’s leader';
  if (a === 'self') return 'The person, on their own account or records';
  const label = platformLabel.get(a) ?? orgLabel.get(a) ?? unitLabel.get(a);
  if (!label) throw new Error(`No label for the authority ${a}.`);
  return label;
}

const stepUpLabel = (s: PrivilegedRoute['stepUp']) =>
  s === true ? 'Yes' : s === 'instance_authority' ? 'When it rests on Unit Instance authority' : 'No';

/** The part of the service a route belongs to, by where it is mounted (server/app.ts). */
const AREAS: Array<{ title: string; intro: string; match: (path: string) => boolean }> = [
  {
    title: 'The Vantage Administrator console',
    intro: 'Vantage staff only. Every route asks the person to confirm it is them, as the console’s own guard does.',
    match: (p) => p.startsWith('/api/platform/'),
  },
  {
    title: 'The Unit Manager console',
    intro: 'One Unit Instance at a time, by its id in the path, for those who hold the Unit Instance permission named.',
    match: (p) => p.startsWith('/api/orgs/'),
  },
  {
    title: 'Unit administration',
    intro: 'One unit at a time: a unit permission held there or above it, or carried there by a Unit Instance permission, or leading the unit.',
    match: (p) => p.startsWith('/api/org/'),
  },
  {
    title: 'Downloads elsewhere',
    intro: 'Downloads of many records, wherever they are mounted. Each holds only what its reader may read.',
    match: () => true,
  },
];

function routeRows(routes: readonly PrivilegedRoute[]): string[] {
  return [
    '| Method | Path | Who may call it | Confirm it is you | Audit trail entries | Note |',
    '|---|---|---|---|---|---|',
    ...routes.map((r) => `| ${r.method} | ${code(r.path)} | ${cell(r.permission.map(authorityLabel).join(', or '))} | ${stepUpLabel(r.stepUp)} | ${r.audit.map((w) => code(w.action)).join(', ') || 'None'} | ${cell(r.note ?? '')} |`),
  ];
}

export function renderPermissions(): string {
  const templates = [...ROLE_TEMPLATE].sort((a, b) => a.position - b.position);
  const groups = [...new Set(PERMISSION_LIST.map((p) => p.group))];
  const orgRoles = ORG_ROLE_KEYS.map((k) => ({ key: k, ...ORG_ROLES[k] }));
  const platformRoles = PLATFORM_ROLE_KEYS.map((k) => ({ key: k, ...PLATFORM_ROLES[k] }));
  const labels = (bits: number) => listPermissions(bits).map((k) => `**${unitLabel.get(k)}**`);
  const named = and(labels(NAMED_ONLY_BITS));
  const reading = and(labels(RECORD_READING_BITS));
  const access = and(labels(VANTAGE_ACCESS_BITS));
  const full = listPermissions(FULL_UNIT_AUTHORITY).length;
  const roleLabel = (keys: readonly string[], roles: Record<string, { label: string }>) => and(keys.map((k) => `${roles[k].label}s`));
  const teamConsole = and(TEAM_CONSOLE_PERMISSIONS.map((k) => `**${unitLabel.get(k)}**`));
  const placed = new Set<PrivilegedRoute>();
  const areas = AREAS.map((area) => {
    const routes = PRIVILEGED_ROUTES.filter((r) => !placed.has(r) && area.match(r.path));
    routes.forEach((r) => placed.add(r));
    return { ...area, routes };
  });

  const lines = [
    '# Permissions',
    '',
    '_Drawn from `shared/permissions.ts` and `server/authz/privilegedRoutes.ts` by `scripts/permissions-doc.ts`. Change',
    'the code, then run `node scripts/permissions-doc.ts --write`. A test fails while this file differs from what the',
    'script draws, so it always says what the code decides._',
    '',
    'Vantage decides what a person may do from permissions, never from the name of a role. A role is a named set of',
    'permissions. There are three tiers, each held separately:',
    '',
    '- **Unit permissions** decide who reads and changes Marines’ work. They are held through a role in a unit and carry',
    '  down the chain of command into every unit beneath it, never up.',
    '- **Unit Instance permissions** run one Unit Instance from the Unit Manager console: its people, units, roles,',
    '  configuration and records management. Three of them carry a structural unit permission (below); none reads a',
    '  Marine’s records.',
    '- **Platform permissions** run the service from the Vantage Administrator console. They carry no unit permission;',
    '  Vantage staff see inside a Unit Instance only through an approved Vantage access.',
    '',
    'The server checks every request. A page that hides a button is a convenience, never the control.',
    '',
    '## Unit permissions',
    '',
    `The roles below are the ones every new unit starts with. Someone who holds **${unitLabel.get('MANAGE_ROLES')}** may`,
    'define others, each below their own role and carrying no permission they lack. The table says what each starting',
    `role holds, as the server reads it: the Unit Leader holds **${unitLabel.get('ADMINISTRATOR')}**, which carries ${full}`,
    `of the ${PERMISSION_LIST.length} permissions, every one except those a role must name.`,
    '',
    '| Role | Who holds it | What it is for |',
    '|---|---|---|',
    ...templates.map((t) => `| ${cell(t.name)} | ${t.is_default ? 'Everyone in the unit' : t.owner ? 'The unit’s leader' : 'Those granted it'} | ${cell(t.description)} |`),
    '',
    ...groups.flatMap((g) => [
      `### ${g}`,
      '',
      `| Permission | What it allows | ${templates.map((t) => cell(t.name)).join(' | ')} |`,
      `|---|---|${templates.map(() => '---').join('|')}|`,
      ...PERMISSION_LIST.filter((p) => p.group === g).map((p) =>
        `| **${cell(p.label)}** (${code(p.key)}) | ${cell(p.hint)} | ${templates.map((t) => yes(has(t.permissions, PERMISSIONS[p.key]))).join(' | ')} |`),
      '',
    ]),
    '### Rules that hold whatever the role',
    '',
    `- **Named only.** ${named} counts only when a role names it as the role is made, and only for a holder someone else`,
    '  granted the role. Leading a unit and full unit authority do not include it, and nobody grants it to themselves.',
    `- **Reading records is never self-granted.** ${reading} read what Marines keep. Nobody gives themselves one through`,
    '  Unit Instance authority.',
    '- **Granting stays below one’s own.** A role is granted, invited or put on a join code only by someone who could have',
    '  defined it: below their own position, with no permission they lack.',
    '- **Private stays private.** No unit permission, Unit Instance permission or Vantage access shows a Marine’s private',
    `  entries to anyone else. They leave the service only inside a backup of the whole service (**${platformLabel.get('platform.data')}**),`,
    '  which is refused unless browser backups are allowed, and of which every other holder of that permission is told.',
    '',
    '## Unit Instance permissions',
    '',
    `The Unit Manager console. ${roleLabel(UNIT_MANAGER_ROLES, ORG_ROLES)} are its Unit Managers. A Unit Instance role`,
    'counts only while its holder is a member of a unit of that Unit Instance, and nobody grants, extends or changes',
    'their own.',
    '',
    '| Role | What it is for |',
    '|---|---|',
    ...orgRoles.map((r) => `| ${cell(r.label)} | ${cell(r.description)} |`),
    '',
    `| Permission | What it allows | ${orgRoles.map((r) => cell(r.label)).join(' | ')} |`,
    `|---|---|${orgRoles.map(() => '---').join('|')}|`,
    ...ORG_PERMISSION_LIST.map((p) =>
      `| **${cell(p.label)}** (${code(p.key)}) | ${cell(p.hint)} | ${orgRoles.map((r) => yes((r.permissions as readonly OrgPermission[]).includes(p.key))).join(' | ')} |`),
    '',
    'Three Unit Instance permissions carry a structural unit permission into every unit of the Unit Instance, with',
    `**${unitLabel.get('VIEW_UNIT')}**. None of them reads records, member detail or the access log.`,
    '',
    '| Unit Instance permission | Carries in every unit |',
    '|---|---|',
    ...Object.entries(ORG_STRUCTURE_GRANTS).map(([k, bits]) => `| **${cell(orgLabel.get(k) ?? k)}** | ${listPermissions(bits ?? 0).map((u) => unitLabel.get(u)).join(', ')} |`),
    '',
    '## The Team console',
    '',
    'A Fire Team Leader who holds no Unit Instance role is admitted to the Team console, at the address of the Unit Manager',
    'console. Admission is decided afresh from three things, all in the same unit (`shared/teamConsole.ts`):',
    '',
    '- they are a member of the unit, and it is not the top unit of its Unit Instance;',
    '- their billet there is Fire Team Leader. Capitals, spaces and punctuation are ignored; any other wording, Assistant',
    '  Fire Team Leader for one, does not count;',
    `- they lead the unit, or roles granted to them in that unit, above the default Marine role, carry ${teamConsole}`,
    '  between them. A role held in a unit above it does not count.',
    '',
    'Losing any one of them closes it. It is not offered in the demonstration. Admission grants nothing: the console shows',
    'the team’s dashboard and roster and links to the app’s own pages, and each is read under the unit permissions the',
    'person already holds there. It opens no Unit Instance settings and no team they are not admitted for. Someone who also',
    'holds a Unit Instance role opens the Unit Manager console, which offers the Team console beside it.',
    '',
    '## Platform permissions',
    '',
    `The Vantage Administrator console. ${roleLabel(VANTAGE_ADMINISTRATOR_ROLES, PLATFORM_ROLES)} are its administrators;`,
    'everyone who holds a platform role is Vantage staff. Nobody grants or removes their own platform role, and no',
    'Vantage Administrator names themselves a Unit Manager.',
    '',
    '| Role | What it is for |',
    '|---|---|',
    ...platformRoles.map((r) => `| ${cell(r.label)} | ${cell(r.description)} |`),
    '',
    `| Permission | What it allows | ${platformRoles.map((r) => cell(r.label)).join(' | ')} |`,
    `|---|---|${platformRoles.map(() => '---').join('|')}|`,
    ...PLATFORM_PERMISSION_LIST.map((p) =>
      `| **${cell(p.label)}** (${code(p.key)}) | ${cell(p.hint)} | ${platformRoles.map((r) => yes((r.permissions as readonly PlatformPermission[]).includes(p.key))).join(' | ')} |`),
    '',
    '## Vantage access',
    '',
    `Vantage staff who hold **${platformLabel.get('platform.access')}** ask a Unit Instance for access, with a reason and a`,
    `length of 15 minutes to ${ACCESS_MAX_MINUTES / 60} hours. Once it is approved (by someone who holds`,
    `**${orgLabel.get('org.access')}**, unless the Unit Instance chose to be told instead), it carries ${access} in each`,
    'unit of that Unit Instance until it ends. It never opens member detail, never changes anything, and every read is',
    'in the trail.',
    '',
    '## Privileged routes',
    '',
    `Every route that changes something through either console or unit administration, and every download of many`,
    `records, is listed here: ${PRIVILEGED_ROUTES.length} in all. Each says who may call it, whether the session must have`,
    'confirmed the person recently, and what it writes to the audit trail. A refusal is itself written to the trail.',
    'tests/server/privilegedRoutes.test.ts fails for a route added without an entry, an entry for a route that no longer',
    'exists, or a route an ordinary member can reach.',
    '',
    ...areas.filter((a) => a.routes.length).flatMap((a) => [`### ${a.title}`, '', a.intro, '', ...routeRows(a.routes), '']),
    '### Downloads that are not bulk',
    '',
    'These read like downloads but hold no one’s records, or only one record its reader may already open.',
    '',
    '| Path | Why |',
    '|---|---|',
    ...NOT_BULK.map((n) => `| ${code(n.path)} | ${cell(n.why)} |`),
    '',
  ];
  return lines.join('\n');
}

if (import.meta.main) {
  const drawn = renderPermissions();
  if (process.argv.includes('--write')) {
    writeFileSync(PERMISSIONS_FILE, drawn);
    console.log(`Wrote ${PERMISSIONS_FILE}.`);
  } else if (!existsSync(PERMISSIONS_FILE) || readFileSync(PERMISSIONS_FILE, 'utf8') !== drawn) {
    console.error('PERMISSIONS.md is not what the code draws. Run `node scripts/permissions-doc.ts --write`.');
    process.exit(1);
  } else {
    console.log(`PERMISSIONS.md: ${PERMISSION_LIST.length + ORG_PERMISSION_LIST.length + PLATFORM_PERMISSION_LIST.length} permissions, ${PRIVILEGED_ROUTES.length} privileged routes.`);
  }
}
