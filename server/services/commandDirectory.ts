import type { AppContext } from '../context.ts';
import { metaGet, metaSet } from '../db/index.ts';
import { now } from '../lib/ids.ts';
import { audit } from './audit.ts';

const receipt = 'command_directory:hqmc-miramar:v1';
const higherKey = (orgId: string) => `higher_command:${orgId}`;

const reserveNames = [
  'MARFORRES', 'MARINEFORCESRESERVE', 'MARFORRESG8', 'MARFORRESG8COMPTROLLER', 'MARINEFORCESRESERVEG8',
  'MARINEFORCESRESERVEG8COMPTROLLER', 'MARINEFORCESRESERVEMARFORRES', 'MARFORRESHEADQUARTERS',
];
const hqNames = ['HQMC', 'HEADQUARTERSMARINECORPS', 'HEADQUARTERSMARINECORPSHQMC'];
const stationNames = ['MIRAMAR', 'MCASMIRAMAR', 'MARINECORPSAIRSTATIONMIRAMAR'];

interface Candidate {
  id: string; code: string; name: string; short_name: string | null; parent_id: string | null;
  active: number; org_id: string | null; root_unit_id: string | null; status: string | null;
  org_name: string | null; org_short: string | null; slug: string | null; demo: string | null;
  echelon: string; location: string | null;
}

const normalized = (value: string | null) => (value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const matches = (row: Candidate, names: string[]) =>
  [row.id, row.code, row.name, row.short_name, row.org_name, row.org_short, row.slug].some((v) => names.includes(normalized(v)));
const matchesName = (row: Candidate, names: string[]) => names.includes(normalized(row.name)) && names.includes(normalized(row.org_name));
const liveRoot = (row: Candidate): row is Candidate & { org_id: string } => row.active === 1 && row.status === 'active' && !row.demo &&
  row.parent_id === null && row.id === row.root_unit_id && row.org_id !== null;

/**
 * One installation's directory change. Run only in the server after taking its writer lease, never in a
 * database open, restore drill, demo or dedicated deployment. Each command remains its own Unit Instance.
 * The service archive carries the directory links and receipt in meta. Only the platform directory reads
 * the links. In particular, units.parent_id, memberships, owners and permission sources never change.
 */
export function provisionCommandDirectory(ctx: AppContext): string | null {
  const { config, db } = ctx;
  if (!config.production || config.test || config.accessMode !== 'accounts' || config.deployment.profile !== 'legacy-public' ||
      config.deployment.topology !== 'shared' || !['https://vantageusmc.com', 'https://www.vantageusmc.com'].includes(config.urls.site)) return null;
  if (metaGet(db, receipt)) return 'already applied';

  return db.transaction(() => {
    // Check names as well as codes, including inactive units. Never annex a team or silently duplicate a command.
    const units = db.prepare(`SELECT u.id, u.code, u.name, u.short_name, u.parent_id, u.active, u.org_id, u.echelon, u.location,
        o.root_unit_id, o.status, o.name AS org_name, o.short_name AS org_short, o.slug, d.org_id AS demo
      FROM units u LEFT JOIN organizations o ON o.id = u.org_id AND o.root_unit_id = u.id
      LEFT JOIN demo_instances d ON d.org_id = u.org_id`).all() as Candidate[];
    const reserve = units.filter((u) => u.parent_id === null && matches(u, reserveNames));
    if (reserve.length !== 1 || !liveRoot(reserve[0])) return 'skipped, expected one active MARFORRES root';

    const headquarters = units.filter((u) => matches(u, hqNames));
    const station = units.filter((u) => matches(u, stationNames));
    const hq = headquarters[0];
    const miramar = station[0];
    if (headquarters.length > 1 || station.length > 1 ||
        (hq && (!liveRoot(hq) || hq.echelon !== 'command' || !matchesName(hq, hqNames))) ||
        (miramar && (!liveRoot(miramar) || !matchesName(miramar, stationNames) || !['command', 'duty_station'].includes(miramar.echelon)))) {
      return 'skipped, conflicting HQMC or Miramar unit';
    }

    const hqId = hq?.org_id ?? 'HQMC';
    const stationId = miramar?.org_id ?? 'MIRAMAR';
    const reserveId = reserve[0].org_id;
    const children = [reserveId, stationId];
    if (new Set([hqId, ...children]).size !== 3 || metaGet(db, higherKey(hqId)) ||
        children.some((id) => { const parent = metaGet(db, higherKey(id)); return parent && parent !== hqId; })) {
      return 'skipped, conflicting higher command';
    }

    const at = now();
    const createRoot = (id: string, name: string, shortName: string, echelon: string, location: string | null) => {
      // The normal units_found_org trigger creates the unstaffed instance. Confirm the pairing before recording it.
      if (db.prepare('SELECT 1 FROM organizations WHERE id = ? OR slug = ?').get(id, id)) throw new Error('Reserved directory code');
      db.prepare('INSERT INTO units (id, code, name, short_name, echelon, location, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, id, name, shortName, echelon, location, at);
      if (!db.prepare('SELECT 1 FROM organizations WHERE id = ? AND root_unit_id = ?').get(id, id)) throw new Error('Missing directory root');
      audit(ctx, { action: 'organization_created', entity: 'organization', entity_id: id, org_id: id, detail: name });
    };
    if (!hq) createRoot(hqId, 'Headquarters Marine Corps', 'HQMC', 'command', null);
    if (!miramar) createRoot(stationId, 'Miramar', 'Miramar', 'duty_station', 'Miramar');
    else if (miramar.echelon !== 'duty_station' || !miramar.location) {
      db.prepare("UPDATE units SET echelon = 'duty_station', location = ? WHERE id = ?").run(miramar.location || 'Miramar', miramar.id);
      audit(ctx, { action: 'organization_updated', category: 'enterprise', entity: 'organization', entity_id: stationId, org_id: stationId, detail: 'Miramar duty station' });
    }
    for (const id of children) {
      if (metaGet(db, higherKey(id)) === hqId) continue;
      metaSet(db, higherKey(id), hqId);
      audit(ctx, { action: 'organization_updated', category: 'enterprise', entity: 'organization', entity_id: id, org_id: id, detail: 'Higher command set to HQMC in the directory' });
    }
    metaSet(db, receipt, at);
    return 'applied, MARFORRES and Miramar under HQMC';
  }).immediate();
}
