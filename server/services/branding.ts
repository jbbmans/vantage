import { createHash } from 'node:crypto';
import type { AppContext, SessionUser } from '../context.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { now } from '../lib/ids.ts';
import { freshOrgAuthority, freshPlatformAuthority } from '../auth/fresh.ts';
import { audit } from './audit.ts';
import { getOrg, orgSettings } from './organizations.ts';
import { MalwareRejected, scanUpload } from './scanner.ts';
import { recordChanges } from './settingHistory.ts';
import {
  BRAND_SETTINGS, MARK_MAX_BYTES, MARK_MAX_SIDE, MARK_MIN_SIDE, brandValueOk, readBrandChoices,
  type Brand, type BrandChoices, type BrandSetting,
} from '../../shared/branding.ts';

/**
 * Branding, bounded (ADR-0078). A brand's choices (palette, density, text size) are settings: the service's are kept
 * with its other settings, a Unit Instance's in its settings, each change in the setting history. A mark is an image:
 * a PNG checked for type, size and shape, scanned like any upload, kept in brand_marks and served only as an image by
 * GET /api/brand/mark. Its history keeps its version, the start of its SHA-256; an earlier mark is uploaded again, not
 * put back.
 */

export type MarkOwner = { scope: 'platform' } | { scope: 'org'; orgId: string };

const forOwner = (owner: MarkOwner): [string, unknown[]] => (owner.scope === 'platform' ? ["scope = 'platform'", []] : ["scope = 'org' AND org_id = ?", [owner.orgId]]);
/** A mark's version: the first 16 hex digits of its SHA-256, so an address that names it changes when the image does. */
const versionOf = (sha256: string) => sha256.slice(0, 16);

/** The mark's version, or null for none. */
export function markVersion(ctx: AppContext, owner: MarkOwner): string | null {
  const [where, params] = forOwner(owner);
  const row = ctx.db.prepare(`SELECT sha256 FROM brand_marks WHERE ${where}`).get(...params) as { sha256: string } | undefined;
  return row ? versionOf(row.sha256) : null;
}

/** The image itself, for the address that serves it, or null for none. */
export function markImage(ctx: AppContext, owner: MarkOwner): { image: Buffer; version: string } | null {
  const [where, params] = forOwner(owner);
  const row = ctx.db.prepare(`SELECT image, sha256 FROM brand_marks WHERE ${where}`).get(...params) as { image: Buffer; sha256: string } | undefined;
  return row ? { image: row.image, version: versionOf(row.sha256) } : null;
}

/** The service's brand: its choices, kept with the service's settings, and its mark. */
export const serviceBrand = (ctx: AppContext): Brand => ({ ...readBrandChoices(ctx.runtime), mark: markVersion(ctx, { scope: 'platform' }) });

/** A Unit Instance's brand: its choices, kept in its settings, and its mark. */
export function orgBrand(ctx: AppContext, orgId: string): Brand {
  const org = getOrg(ctx, orgId);
  if (!org) throw notFound('No such Unit Instance.');
  return { ...orgSettings(org).brand, mark: markVersion(ctx, { scope: 'org', orgId }) };
}

const NAMES: Record<BrandSetting, string> = { accent: 'palette', density: 'density', textSize: 'text size' };

/** Refuses a value a brand setting may not hold, as a typed one is refused: one of its choices, or null to follow. */
export function checkBrandValue(setting: BrandSetting, value: unknown): BrandChoices[BrandSetting] {
  if (!brandValueOk(setting, value)) throw badRequest(`That is not a ${NAMES[setting]} Vantage offers.`, { fieldErrors: { [setting]: 'Choose one offered, or follow.' } });
  return value as BrandChoices[BrandSetting];
}

/** Puts a Unit Instance's brand choices in force: each changed one in its setting history, and one audit entry. */
export function setOrgBrand(ctx: AppContext, actor: Pick<SessionUser, 'id'>, orgId: string, patch: Partial<Record<BrandSetting, unknown>>, ip?: string): Brand {
  const org = getOrg(ctx, orgId);
  if (!org) throw notFound('No such Unit Instance.');
  const settings = orgSettings(org);
  const before = settings.brand;
  const after: BrandChoices = { ...before };
  for (const key of BRAND_SETTINGS) if (patch[key] !== undefined) Object.assign(after, { [key]: checkBrandValue(key, patch[key]) });
  const changed = BRAND_SETTINGS.filter((key) => after[key] !== before[key]);
  if (changed.length) {
    const said = (v: unknown) => (v === null ? 'the service’s' : String(v));
    ctx.db.transaction(() => {
      ctx.db.prepare('UPDATE organizations SET settings = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...settings, brand: after }), now(), orgId);
      recordChanges(ctx, { scope: 'org', orgId, actorId: actor.id }, changed, { ...before }, { ...after });
      audit(ctx, {
        actor_id: actor.id, action: 'unit_brand_updated', entity: 'organization', entity_id: orgId, org_id: orgId,
        detail: changed.map((key) => `${NAMES[key]}: ${said(before[key])} → ${said(after[key])}`).join('; '), ip,
      });
    })();
  }
  return { ...after, mark: markVersion(ctx, { scope: 'org', orgId }) };
}

/**
 * The bytes of an uploaded mark. The route hands over the body express.raw read, which is a Buffer; anything else (a body
 * parsed as JSON, an array, a string) is no image. Its type is checked before its length is ever read, and the bytes are
 * copied, so nothing below reads the request's own object.
 */
export function uploadedBytes(body: unknown): Buffer {
  if (typeof body !== 'object' || body === null || Array.isArray(body) || !Buffer.isBuffer(body)) return Buffer.alloc(0);
  return Buffer.from(body);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A PNG's width and height, read from its first chunk, or null when the file is not a whole PNG: the signature, then
 * IHDR, and IEND last, with nothing after it (so no other kind of file rides behind the image).
 */
export function pngSize(image: Buffer): { width: number; height: number } | null {
  if (image.length < 57 || !image.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (image.readUInt32BE(8) !== 13 || image.toString('latin1', 12, 16) !== 'IHDR') return null;
  if (image.readUInt32BE(image.length - 12) !== 0 || image.toString('latin1', image.length - 8, image.length - 4) !== 'IEND') return null;
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

/** Refuses an image Vantage will not keep as a mark, saying why, and answers what it is. */
export function checkMark(image: Buffer): { width: number; height: number; sha256: string } {
  if (!image.length) throw badRequest('Choose a PNG file for the mark.', { code: 'mark_missing' });
  if (image.length > MARK_MAX_BYTES) throw badRequest(`A mark is ${MARK_MAX_BYTES / 1024} KB at most.`, { code: 'mark_too_large' });
  const size = pngSize(image);
  if (!size) throw badRequest('A mark is a PNG file. Save it as PNG and choose it again.', { code: 'mark_not_png' });
  const { width, height } = size;
  if (Math.min(width, height) < MARK_MIN_SIDE) throw badRequest(`A mark is at least ${MARK_MIN_SIDE} pixels on each side.`, { code: 'mark_too_small' });
  if (Math.max(width, height) > MARK_MAX_SIDE) throw badRequest(`A mark is at most ${MARK_MAX_SIDE} pixels on each side.`, { code: 'mark_too_big' });
  if (Math.max(width, height) > 4 * Math.min(width, height)) throw badRequest('A mark is at most four times as wide as it is tall, or as tall as it is wide.', { code: 'mark_shape' });
  return { width, height, sha256: createHash('sha256').update(image).digest('hex') };
}

/** The audit entry a mark's change writes: the service's in the enterprise trail, a Unit Instance's in its own. */
function auditMark(ctx: AppContext, actor: Pick<SessionUser, 'id'>, owner: MarkOwner, detail: string, ip?: string) {
  if (owner.scope === 'platform') audit(ctx, { actor_id: actor.id, action: 'service_mark_changed', category: 'enterprise', entity: 'platform', entity_id: 'mark', detail, ip });
  else audit(ctx, { actor_id: actor.id, action: 'unit_mark_changed', entity: 'organization', entity_id: owner.orgId, org_id: owner.orgId, detail, ip });
}

function writeMark(ctx: AppContext, actor: Pick<SessionUser, 'id'>, owner: MarkOwner, image: Buffer | null, ip?: string): string | null {
  const before = markVersion(ctx, owner);
  const mark = image ? checkMark(image) : null;
  const version = mark ? versionOf(mark.sha256) : null;
  if (version === before) return version;
  const [where, params] = forOwner(owner);
  const orgId = owner.scope === 'org' ? owner.orgId : null;
  ctx.db.transaction(() => {
    ctx.db.prepare(`DELETE FROM brand_marks WHERE ${where}`).run(...params);
    if (image && mark) {
      ctx.db.prepare('INSERT INTO brand_marks (scope, org_id, image, width, height, sha256, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(owner.scope, orgId, image, mark.width, mark.height, mark.sha256, actor.id, now());
    }
    recordChanges(ctx, { scope: owner.scope, orgId, actorId: actor.id }, ['mark'], { mark: before ?? '' }, { mark: version ?? '' });
    auditMark(ctx, actor, owner, mark ? `mark ${before ? 'replaced' : 'uploaded'}: ${mark.width} by ${mark.height} pixels, ${image!.length} bytes` : 'mark removed', ip);
  })();
  return version;
}

/**
 * Takes in a mark: checked, scanned like any upload, and kept only once the scan is done and the person who sent it
 * still may (ADR-0035: the session live and confirmed, the permission still held). Answers the brand as it now stands.
 */
export async function uploadMark(ctx: AppContext, actor: SessionUser, sessionId: string | null, owner: MarkOwner, image: Buffer, ip?: string): Promise<Brand> {
  if (owner.scope === 'org' && !getOrg(ctx, owner.orgId)) throw notFound('No such Unit Instance.');
  checkMark(image);
  try { await scanUpload(ctx.config.intake, image, 'mark.png'); }
  catch (e) {
    if (e instanceof MalwareRejected) {
      if (owner.scope === 'platform') audit(ctx, { actor_id: actor.id, action: 'upload_rejected', category: 'enterprise', entity: 'platform', entity_id: 'mark', detail: `mark rejected by the malware scanner: ${e.finding}`, ip });
      else audit(ctx, { actor_id: actor.id, action: 'upload_rejected', entity: 'organization', entity_id: owner.orgId, org_id: owner.orgId, detail: `mark rejected by the malware scanner: ${e.finding}`, ip });
    }
    throw e;
  }
  const user = owner.scope === 'platform'
    ? freshPlatformAuthority(ctx, sessionId, actor.id, 'platform.settings')
    : freshOrgAuthority(ctx, sessionId, actor.id, owner.orgId, ['org.settings']).user;
  writeMark(ctx, user, owner, image, ip);
  return owner.scope === 'platform' ? serviceBrand(ctx) : orgBrand(ctx, owner.orgId);
}

/** Removes a mark, so the sign-in page shows Vantage's own, or the view switcher the unit's letters for a Unit Instance. Answers the brand as it now stands. */
export function removeMark(ctx: AppContext, actor: Pick<SessionUser, 'id'>, owner: MarkOwner, ip?: string): Brand {
  if (owner.scope === 'org' && !getOrg(ctx, owner.orgId)) throw notFound('No such Unit Instance.');
  writeMark(ctx, actor, owner, null, ip);
  return owner.scope === 'platform' ? serviceBrand(ctx) : orgBrand(ctx, owner.orgId);
}
