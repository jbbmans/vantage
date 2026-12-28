import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AppContext, SessionUser } from '../context.ts';
import { scopeFor, orgOfUnit, type Scope } from '../authz/scope.ts';
import { HttpError, badRequest } from '../lib/errors.ts';
import { parse } from '../lib/http.ts';
import { getItem, readable, mayClaim, mayReassign, claimItem, releaseItem, type WorkItemRow } from './work.ts';
import { handOff, handoffCandidatesFor } from './cases.ts';
import { notify } from './notifications.ts';
import { whoActs } from './comments.ts';
import { replayedWorkRequest } from './workRequests.ts';
import { BULK_WORK_LIMIT, type BulkWorkInput, type BulkWorkResponse, type BulkWorkResult, type HandoffCandidate } from '../../shared/bulkWork.ts';

const schema = z.object({
  action: z.enum(['claim', 'release', 'assign']),
  items: z.array(z.object({ id: z.string().min(1).max(64), version: z.number().int().min(1) })).min(1).max(BULK_WORK_LIMIT)
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length, 'Choose each document only once.'),
  to_user_id: z.string().min(1).max(64).optional(),
  note: z.string().trim().max(1000).optional(),
});
export function parseBulkWork(body: unknown): BulkWorkInput {
  const input = parse(schema, body);
  if (input.action === 'assign' && !input.to_user_id) throw badRequest('Choose a Marine to assign this to.');
  return input;
}
const resultOf = (results: BulkWorkResult[]): BulkWorkResponse => ({ results, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length });

/** Preview reveals identifiers only for work the caller may currently read, and performs no writes. */
export function previewBulkWork(ctx: AppContext, user: SessionUser, scope: Scope, input: BulkWorkInput): BulkWorkResponse {
  const target = input.action === 'assign'
    ? ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(input.to_user_id) as SessionUser | undefined : undefined;
  const targetScope = target ? scopeFor(ctx, target) : null;
  return resultOf(input.items.map(({ id, version }) => {
    const row = getItem(ctx, id);
    const denied = (message: string, code: string, reference: string | null = null): BulkWorkResult => ({ id, reference, ok: false, message, code });
    if (!row || !readable(scope, user, row)) return denied('This work is unavailable to you.', 'unavailable');
    const ref = row.reference || row.title;
    if (row.version !== version) return denied('Changed since selection. Refresh before trying again.', 'version_conflict', ref);
    if (row.state === 'resolved' || row.state === 'not_applicable') return denied('This work is closed.', 'closed', ref);
    if (input.action === 'claim') {
      if (!mayClaim(scope, user, row)) return denied('You cannot claim this work.', 'forbidden', ref);
      if (row.claimed_by && row.claimed_by !== user.id) return denied('Someone else holds this work.', 'already_held', ref);
      if (row.claimed_by === user.id) return denied('You already hold this work.', 'already_held', ref);
    } else if (input.action === 'release') {
      if (row.claimed_by !== user.id && !mayReassign(scope, user, row)) return denied('You cannot release this work.', 'forbidden', ref);
      if (!row.claimed_by) return denied('Nobody holds this work.', 'not_held', ref);
    } else {
      if (row.claimed_by !== user.id && !mayReassign(scope, user, row)) return denied('You cannot assign this work.', 'forbidden', ref);
      if (!target || !targetScope || !readable(targetScope, target, row) || !mayClaim(targetScope, target, row)) return denied('That Marine cannot claim this work.', 'ineligible_target', ref);
      if (row.claimed_by === target.id) return denied('That Marine already holds this work.', 'already_held', ref);
    }
    return { id, reference: ref, ok: true, message: 'Ready.' };
  }));
}

/** Existing per-item transactions, authorization and history remain the enforcement boundary. Failures are explicit. */
export function runBulkWork(ctx: AppContext, user: SessionUser, scope: Scope, input: BulkWorkInput, key: string): BulkWorkResponse {
  if (!/^[A-Za-z0-9:_-]{8,120}$/.test(key)) throw badRequest('A valid request identifier is required. Preview the selection again.');
  const results: BulkWorkResult[] = [];
  // One notice per person and Unit Instance at the end, never one per case (ADR-0031): who was handed work, and whose
  // claims went. Each counts only the cases this attempt applied: a retry reports what it applied itself, and a replay none.
  type Summary = { who: string; orgId: string | null; ids: string[] };
  const handedTo = new Map<string, Summary>();
  const tookFrom = new Map<string, Summary>();
  const tally = (into: Map<string, Summary>, who: string | null | undefined, row: { id: string; unit_id: string | null }) => {
    if (!who || who === user.id) return;
    const orgId = orgOfUnit(ctx, row.unit_id);
    const at = `${who}|${orgId ?? ''}`;
    const t = into.get(at) || { who, orgId, ids: [] };
    t.ids.push(row.id);
    into.set(at, t);
  };
  const cases = (n: number) => (n === 1 ? 'a document' : `${n} documents`);
  const keyOf = (t: Summary) => `${t.who}:${t.orgId ?? 'none'}:${createHash('sha256').update([...t.ids].sort().join(',')).digest('hex').slice(0, 16)}`;
  const tell = () => {
    for (const t of handedTo.values()) {
      // A summary of one opens that case, as a hand-off from its own page does; the queue's Assign to comes here for one too.
      const only = t.ids.length === 1 ? t.ids[0] : null;
      notify(ctx, t.who, {
        kind: 'work_assigned', title: `${whoActs(user)} handed you ${cases(t.ids.length)}`, actionUrl: only ? `/work/items/${only}` : '/work',
        ...(only ? { entity: 'work_items' as const, entityId: only } : {}), actorId: user.id, orgId: t.orgId, dedupeKey: `bulk-handoff:${key}:${keyOf(t)}`,
      });
    }
    for (const t of tookFrom.values()) {
      notify(ctx, t.who, {
        kind: input.action === 'release' ? 'work_released' : 'work_moved',
        title: input.action === 'release' ? `${whoActs(user)} released your claim on ${cases(t.ids.length)}` : `${whoActs(user)} handed ${cases(t.ids.length)} you held to someone else`,
        actionUrl: '/work', actorId: user.id, orgId: t.orgId, dedupeKey: `bulk-${input.action}:${key}:${keyOf(t)}`,
      });
    }
  };
  try {
    for (const item of input.items) {
      const row = getItem(ctx, item.id);
      if (!row || !readable(scope, user, row)) {
        results.push({ id: item.id, reference: null, ok: false, message: 'This work is unavailable to you.', code: 'unavailable' });
        continue;
      }
      const reference = row.reference || row.title;
      const fingerprint = createHash('sha256').update(JSON.stringify([input.action, item, input.to_user_id ?? null, input.note ?? null])).digest('hex');
      const request = { key, fingerprint };
      try {
        const kind = input.action === 'assign' ? 'handed_off' : input.action === 'claim' ? 'claimed' : 'released';
        if (replayedWorkRequest(ctx, user, item.id, request, kind)) {
          results.push({ id: item.id, reference, ok: true, message: 'Already applied.', replayed: true });
          continue;
        }
        const preview = previewBulkWork(ctx, user, scope, { ...input, items: [item] }).results[0];
        if (!preview.ok) { results.push(preview); continue; }
        if (input.action === 'claim') claimItem(ctx, user, scope, item.id, item.version, request);
        else if (input.action === 'release') {
          releaseItem(ctx, user, scope, item.id, item.version, request, { quiet: true });
          tally(tookFrom, row.claimed_by, row);
        } else {
          handOff(ctx, user, scope, item.id, { to_user_id: input.to_user_id, note: input.note, version: item.version }, request, { quiet: true });
          tally(handedTo, input.to_user_id, row);
          if (row.claimed_by !== input.to_user_id) tally(tookFrom, row.claimed_by, row);
        }
        results.push({ id: item.id, reference, ok: true, message: 'Applied.' });
      } catch (error) {
        // Only an expected per-case refusal is a partial result. An infrastructure error must reach the normal error
        // handler; pretending the batch finished would conceal a broken database or audit trail.
        if (!(error instanceof HttpError) || error.status >= 500) throw error;
        results.push({ id: item.id, reference, ok: false, message: error.message, code: error.code ?? undefined });
      }
    }
  } catch (error) {
    // Each case commits on its own, so the cases applied before an infrastructure error stay applied and their people are
    // told. A notice that then fails too must not replace the error that stopped the run.
    try { tell(); } catch (noticeError) { console.error('Bulk work: telling the people whose documents changed failed too:', (noticeError as Error).message); }
    throw error;
  }
  tell();
  return resultOf(results);
}

export function bulkHandoffCandidates(ctx: AppContext, user: SessionUser, scope: Scope, ids: string[]): HandoffCandidate[] {
  // One read of the cases, then the cases this person may hand off, each unit's roster once and every scope at once.
  const found = new Map((ctx.db.prepare('SELECT * FROM work_items WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL').all(JSON.stringify(ids)) as WorkItemRow[]).map((r) => [r.id, r]));
  const rows = ids.flatMap((id) => found.get(id) ?? [])
    .filter((row) => readable(scope, user, row) && (row.claimed_by === user.id || mayReassign(scope, user, row)));
  const people = new Map<string, HandoffCandidate>();
  for (const list of handoffCandidatesFor(ctx, rows)) for (const person of list) people.set(person.id, person);
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}
