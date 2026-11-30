import { createCipheriv, createDecipheriv, createHash, createHmac, pbkdf2, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const hmac = (key: string, value: string) => createHmac('sha256', key).update(value, 'utf8').digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Passwords are hashed with PBKDF2-HMAC-SHA256, the FIPS 140 approved choice; scrypt is not on that list. Hashes made
 * with scrypt by earlier versions still verify, and are replaced with PBKDF2 the next time the person signs in.
 */
let pbkdf2Iterations = 600_000;
let dummyHash: Promise<string> | null = null;

/** Set from configuration at start-up. The test suite uses a low count so it is not dominated by hashing. */
export function configurePasswordHashing(iterations: number) {
  pbkdf2Iterations = iterations;
  dummyHash = null;
}

const derive = (password: string, salt: Buffer, iterations: number, length: number) =>
  new Promise<Buffer>((resolve, reject) => pbkdf2(password, salt, iterations, length, 'sha256', (e, k) => (e ? reject(e) : resolve(k))));

/**
 * Hashes off the event loop, on the thread pool: at 600,000 iterations a hash takes about a tenth of a second, which
 * every other request would otherwise wait out. What the caller read before the wait may have changed by the time the
 * hash is ready, so a caller hashes before it reads what it decides on, or reads it again afterwards (ADR-0035).
 */
export async function hashPassword(password: string): Promise<string> {
  const iterations = pbkdf2Iterations;
  const salt = randomBytes(16);
  const key = await derive(password, salt, iterations, 32);
  return `pbkdf2-sha256$${iterations}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/**
 * Many passwords hashed, `at` a time, each answer in its password's place. The thread pool has four threads by default
 * and also serves file reads and every sign-in's verification, so a long list (an account import) leaves it the rest.
 */
export async function hashPasswords(passwords: readonly string[], at = 2): Promise<string[]> {
  const out = new Array<string>(passwords.length);
  let next = 0;
  const worker = async () => {
    while (next < passwords.length) {
      const i = next;
      next += 1;
      out[i] = await hashPassword(passwords[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(at, passwords.length)) }, worker));
  return out;
}

/** Verifies off the event loop: a hash takes about a tenth of a second, and nobody else should wait for it. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  try {
    const parts = String(stored).split('$');
    if (parts[0] === 'pbkdf2-sha256') {
      const [, iterations, saltB64, keyB64] = parts;
      const expected = Buffer.from(keyB64, 'base64');
      const actual = await derive(password, Buffer.from(saltB64, 'base64'), Number(iterations), expected.length);
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    }
    if (parts[0] === 'scrypt') {
      const [, N, r, p, saltB64, keyB64] = parts;
      const expected = Buffer.from(keyB64, 'base64');
      const actual = await new Promise<Buffer>((resolve, reject) => scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: +N, r: +r, p: +p }, (e, k) => (e ? reject(e) : resolve(k))));
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    }
    return false;
  } catch {
    return false;
  }
}

/** True for a hash made the old way, or with fewer iterations than the instance now uses. */
export const needsRehash = (stored: string | null | undefined) => {
  const [scheme, iterations] = String(stored).split('$');
  return scheme !== 'pbkdf2-sha256' || Number(iterations) < pbkdf2Iterations;
};

/** Spends the time a real verification would, so an unknown username answers no faster than a wrong password. */
export const burnVerification = async (password: string) => {
  // Made once, by the first caller; the rest wait on the same hash. A failure is not kept, so the next caller tries again.
  dummyHash ||= hashPassword(randomBytes(24).toString('base64url')).catch((error: unknown) => { dummyHash = null; throw error; });
  await verifyPassword(password || '', await dummyHash);
};

function derivedKey(secret: string): Buffer {
  return createHash('sha256').update(`vantage-aes:${secret}`).digest();
}

export function encryptSecret(secret: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derivedKey(secret), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${enc.toString('base64url')}.${tag.toString('base64url')}`;
}

/** Opens a value sealed with `encryptSecret`, trying each secret in turn: the current one first, then any previous ones. */
export function decryptSecret(secrets: string | readonly string[], payload: string): string | null {
  for (const secret of typeof secrets === 'string' ? [secrets] : secrets) {
    try {
      const [v, ivB, encB, tagB] = String(payload).split('.');
      if (v !== 'v1') return null;
      const decipher = createDecipheriv('aes-256-gcm', derivedKey(secret), Buffer.from(ivB, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagB, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(encB, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      // wrong key or damaged value: try the next secret
    }
  }
  return null;
}
