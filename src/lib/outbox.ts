import { currentReader } from './api/client.ts';
import { track } from './telemetry.ts';
const DB_NAME = 'vantage-outbox';
const STORE = 'activities';

export interface OutboxItem { id: string; userId: string; createdAt: string; payload: Record<string, unknown>; attempts: number; lastError?: string }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    t.oncomplete = () => db.close();
  }));
}

export const outbox = {
  async add(payload: Record<string, unknown>, userId: string): Promise<OutboxItem> {
    const item: OutboxItem = { id: crypto.randomUUID(), userId, createdAt: new Date().toISOString(), payload, attempts: 0 };
    await tx('readwrite', (s) => s.put(item));
    notify();
    return item;
  },
  async list(userId: string): Promise<OutboxItem[]> {
    try { return ((await tx('readonly', (s) => s.getAll())) as OutboxItem[]).filter((i) => i.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); } catch { return []; }
  },
  async get(id: string): Promise<OutboxItem | undefined> { return (await tx('readonly', (s) => s.get(id)).catch(() => undefined)) as OutboxItem | undefined; },
  async remove(id: string) { await tx('readwrite', (s) => s.delete(id)); notify(); },
  /** Changes an entry still kept here. One discarded, or cleared by a sign-out, is not written back. */
  async update(item: OutboxItem) {
    await tx('readwrite', (s) => {
      const kept = s.get(item.id);
      kept.addEventListener('success', () => { if (kept.result) s.put(item); });
      return kept;
    });
    notify();
  },
  async count(userId: string) { return (await this.list(userId)).length; },
  /** Empties the queue on this device: entries kept in the browser after sign-out could be read by the next person (VANTAGE-SEC-007). */
  async clear() { try { await tx('readwrite', (s) => s.clear()); } catch { /* no IndexedDB, nothing kept */ } notify(); },
};

const listeners = new Set<() => void>();
function notify() { listeners.forEach((l) => l()); }
export function onOutboxChange(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

/**
 * No answer at all, the host's while a deploy restarts the service (502 to 504), or the limit on how many changes a person
 * makes in a while (429): none of them says anything of the entry.
 */
const unanswered = (status = -1) => status === 0 || status === 429 || (status >= 502 && status <= 504);

/** `stopped`: why the try ended before everything had an answer, in words for the person who asked for it. */
export interface Flushed { sent: number; duplicates: number; failed: number; stopped: string }

let flushing: Promise<Flushed> | null = null;
/**
 * Sends what is waiting. `duplicates` left the queue without being added: the server already holds an activity like each.
 * In the background nobody asked for it, so what the server has refused is left for its person to try again or discard,
 * and nothing is sent while another try is under way. A person's own try follows that one.
 */
export async function flushOutbox(send: (payload: Record<string, unknown>) => Promise<unknown>, userId: string, background = false): Promise<Flushed> {
  while (flushing && !background) await flushing.catch(() => undefined);
  if (flushing || !userId) return { sent: 0, duplicates: 0, failed: 0, stopped: '' };
  flushing = sendWaiting(send, userId, background);
  try { return await flushing; } finally { flushing = null; notify(); }
}

async function sendWaiting(send: (payload: Record<string, unknown>) => Promise<unknown>, userId: string, background: boolean): Promise<Flushed> {
  let sent = 0; let duplicates = 0; let failed = 0; let stopped = '';
  for (const { id } of await outbox.list(userId)) {
    // Read again just before it goes: it can have been discarded, or sent from another tab, while the last one was on its way.
    const item = await outbox.get(id);
    if (!item || (background && item.lastError)) continue;
    // An answer can come after its person signed out and the next one signed in: what is left waits for its own person.
    if (currentReader() !== userId) break;
    try { await send(item.payload); await outbox.remove(item.id); sent += 1; }
    catch (error) {
      const e = error as { status?: number; code?: string | null; message?: string };
      // Tried by the clock until there is an answer, an entry is not counted as another failure each time.
      if (unanswered(e.status) || e.status === 401) {
        // Turned away for too many changes, the entry itself is refused no longer: it goes by the clock again.
        if (e.status === 429 && item.lastError) { delete item.lastError; await outbox.update(item); }
        stopped = e.message || ''; if (!background) failed += 1; break;
      }
      // Usually this device's own entry, sent again because the first answer was lost. It can also be a second entry
      // with other text, which the server does not tell apart, so it is counted on its own and never as synced.
      if (e.status === 409 && e.code === 'duplicate') { await outbox.remove(item.id); duplicates += 1; continue; }
      item.attempts += 1; item.lastError = e.message; await outbox.update(item); failed += 1;
    }
  }
  // For the usage figures an entry the server already held was replayed: it reached the server and did not fail.
  const replayed = sent + duplicates;
  if (replayed || failed) track('reliability.offline_queue', { queued: replayed + failed, replayed, failed });
  return { sent, duplicates, failed, stopped };
}
