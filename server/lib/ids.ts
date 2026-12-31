import { createHash, randomUUID, randomBytes } from 'node:crypto';
export const newId = () => randomUUID();
/**
 * The id of what a request makes, worked out from the name it was sent under, whose it is and what kind of thing it
 * makes, so the same request sent again after a lost answer finds what the first one made (ADR-0026). Shaped as any
 * other id is (a version 8 uuid). Sent under no name, it is a new one.
 */
export function idFor(userId: string, kind: string, name: string | null | undefined): string {
  if (!name) return newId();
  const hex = createHash('sha256').update(JSON.stringify([userId, kind, name])).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${'89ab'[Number.parseInt(hex[16], 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export const now = () => new Date().toISOString();
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const slug = (s: string, max = 40) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+/, '').slice(0, max).replace(/-+$/, '');
