import type { AppContext, SessionUser } from '../context.ts';
import { createHash } from 'node:crypto';
import type { Scope } from '../authz/scope.ts';
import { can, scopeFor, scopesFor, orgOfUnit, PERMISSIONS } from '../authz/scope.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { newId, now } from '../lib/ids.ts';
import { audit } from './audit.ts';
import { notify, retractNotice } from './notifications.ts';
import { closeRequests, openReviewRequesters, reopenRequests, tellReviewersCorrected, whoActs } from './comments.ts';
import { sealEvent, caseIntegrity } from './caseSeal.ts';
import { STAGE_TO_STATE, STATE_TO_STAGE, CLOSED_STAGES, NOT_CONTRIBUTION_KINDS, RESEARCH_KINDS, type ProcedurePick, type Stage, type WaitingCategory } from '../../shared/caseModel.ts';
import { entrySchema, stageChangeSchema, handoffSchema, type EntryInput } from '../../shared/caseSchemas.ts';
import {
  pinnedProcedure, procedureFor, progress, latestFundsCheck, latestVerification, observationCents, stepApplies, isVerified, resolutionMet, resolutionChecks,
  fieldsOf, calculationState, decisionRule, midSentence, outcomeVerifier, selfResolved, FORMULAS, PROCEDURES,
  type CaseEvent, type Procedure, type ProcedureStep,
} from '../../shared/procedures.ts';
import type { HandoffCandidate } from '../../shared/bulkWork.ts';
import { formatCents } from '../../shared/money.ts';
import { showsNoFigure } from '../../shared/sheetValues.ts';
import type { CalculationBody, CaseView, FundsCheckBody } from '../../shared/caseView.ts';
import type { CaseEntryResult, WorkEventRow as EventRow } from '../../shared/api/work.ts';
import { parse } from '../lib/http.ts';
import {
  getItem, mayClaim, mayReassign, mayResolve, mayProgress, mayAct, readable, readableItem, sharedWithUnit, type WorkItemRow,
} from './work.ts';
import { unitSettingsOf } from './unitConfig.ts';
import { diagnosisFor } from './caseDiagnosis.ts';
import { exampleState } from './caseGuidance.ts';
import { feedbackState } from './diagnosisFeedback.ts';
import { replayedWorkRequest, workRequestKey, type WorkRequest } from './workRequests.ts';

export type { EventRow };

export interface AppendInput {
  item: Pick<WorkItemRow, 'id' | 'unit_id'>;
  actorId: string | null;
  kind: string;
  step?: string | null;
  subjectId?: string | null;
  body?: Record<string, unknown>;
  supersedesId?: string | null;
  occurredAt?: string | null;
  idempotencyKey?: string | null;
  correlationId?: string | null;
}

export function appendEvent(ctx: AppContext, e: AppendInput): EventRow {
  const id = newId();
  const at = now();
  ctx.db.prepare(
    `INSERT INTO work_events (id, work_item_id, unit_id, actor_id, kind, step, subject_id, body, supersedes_id, correlation_id, idempotency_key, occurred_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, e.item.id, e.item.unit_id, e.actorId, e.kind, e.step ?? null, e.subjectId ?? null, JSON.stringify(e.body ?? {}),
    e.supersedesId ?? null, e.correlationId ?? null, e.idempotencyKey ?? null, e.occurredAt || at, at);
  const row = ctx.db.prepare('SELECT * FROM work_events WHERE id = ?').get(id) as EventRow;
  sealEvent(ctx, row);
  return row;
}

export const toCaseEvent = (r: EventRow, seq?: number): CaseEvent => ({
  id: r.id, kind: r.kind, actor_id: r.actor_id, occurred_at: r.occurred_at, supersedes_id: r.supersedes_id, seq,
  body: { ...(JSON.parse(r.body || '{}') as Record<string, unknown>), step: r.step ?? undefined },
});

export const caseEventsOf = (rows: EventRow[]) => rows.map((r, i) => toCaseEvent(r, i));

export function eventsFor(ctx: AppContext, itemId: string): EventRow[] {
  return ctx.db.prepare('SELECT * FROM work_events WHERE work_item_id = ? ORDER BY created_at, rowid').all(itemId) as EventRow[];
}

/** What eventsFor gives for each document of a list, in one statement however long the list; one with no entries is not in it. */
export function eventsForEach(ctx: AppContext, itemIds: string[]): Map<string, EventRow[]> {
  const byItem = new Map<string, EventRow[]>();
  if (!itemIds.length) return byItem;
  const all = ctx.db.prepare(
    'SELECT * FROM work_events WHERE work_item_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, rowid'
  ).all(JSON.stringify(itemIds)) as EventRow[];
  for (const e of all) { const list = byItem.get(e.work_item_id); if (list) list.push(e); else byItem.set(e.work_item_id, [e]); }
  return byItem;
}

export const stageOf = (row: Pick<WorkItemRow, 'state'> & { stage?: string | null }): Stage =>
  (row.stage as Stage) || STATE_TO_STAGE[row.state] || 'not_started';

type CaseRow = WorkItemRow & { stage?: string | null; procedure_key?: string | null; procedure_version?: string | null; waiting_category?: string | null; waiting_since?: string | null; blocked_reason?: string | null };

export const procedureOf = (row: Pick<CaseRow, 'procedure_key' | 'procedure_version'>) => pinnedProcedure(row.procedure_key, row.procedure_version);

/**
 * Whether a second person resolves this case (ADR-0062): work shared with a unit, in a Unit Instance that has not
 * turned the rule off. Work nobody else can open has no second person to ask, so the rule cannot apply to it.
 */
export function secondPersonResolves(ctx: AppContext, row: Pick<WorkItemRow, 'unit_id' | 'visibility'>): boolean {
  if (!sharedWithUnit(row)) return false;
  const org = orgOfUnit(ctx, row.unit_id!);
  return org ? unitSettingsOf(ctx, org).work.resolveBySecondPerson : true;
}

/** What the trail says of a resolution by the person who verified its outcome. */
export const SELF_RESOLVED_DETAIL = 'resolved by the person who verified its outcome';

/** What a resolution rests on: who verified the outcome, and whether whoever resolves is that same person. */
export interface ResolutionFacts { verifierId: string | null; selfResolved: boolean }

/**
 * A case that follows a procedure resolves on evidence: its outcome verified, and every check the procedure also needs.
 * Whoever verified the outcome does not also resolve it where a second person resolves; where the same person may, the
 * resolution says so on the case's history (the caller writes what this returns).
 */
export function assertMayResolveCase(ctx: AppContext, row: CaseRow, user: Pick<SessionUser, 'id'>): ResolutionFacts {
  // A deployment that closes without proof (VANTAGE_CLOSE_WITHOUT_PROOF) closes procedure work as it closes any case.
  if (!row.procedure_key || ctx.config.closeWithoutProof) return { verifierId: null, selfResolved: false };
  const pinned = procedureOf(row);
  const events = caseEventsOf(eventsFor(ctx, row.id));
  const met = resolutionMet(pinned.procedure, events);
  if (!met.ok) {
    // What is still to verify: the outcome itself unless it already is, then each check the procedure also needs.
    const outcome = met.check ? [] : [resolutionChecks(pinned.procedure).map((r) => midSentence(r.label)).join(', or ')];
    const needed = [...outcome, ...met.missing.map((r) => midSentence(r.label))].join('; and ');
    throw conflict(`Verify the outcome before resolving this: ${needed}.`, 'verification_required');
  }
  const verifierId = outcomeVerifier(pinned.procedure, events);
  const self = Boolean(verifierId) && verifierId === user.id;
  if (self && secondPersonResolves(ctx, row)) {
    throw forbidden('You verified this outcome, so someone else resolves it. Ask another analyst who may resolve work to check it and close it.', 'second_person_required');
  }
  return { verifierId, selfResolved: self };
}

export function caseView(ctx: AppContext, user: SessionUser, scope: Scope, row: CaseRow): CaseView {
  const events = eventsFor(ctx, row.id);
  const people = peopleFor(ctx, [...events.flatMap((e) => [e.actor_id, e.subject_id]), row.claimed_by, row.owner_id]);
  const pinned = procedureOf(row);
  const procedure = pinned.procedure;
  const caseEvents = caseEventsOf(events);
  const stage = stageOf(row);
  const prog = procedure ? progress(procedure, caseEvents, { reference: row.reference, stage }) : null;
  const calcEvents = caseEvents.filter((e) => e.kind === 'calculation');
  const calc = calcEvents.at(-1) || null;
  const funds = latestFundsCheck(caseEvents);
  const superseded = new Set(events.map((e) => e.supersedes_id).filter(Boolean));
  const verifiedBy = procedure || row.procedure_key ? outcomeVerifier(procedure, caseEvents) : null;
  const resolution = procedure || row.procedure_key ? {
    checks: resolutionChecks(procedure),
    needs: procedure?.resolveNeeds ?? [],
    met: resolutionMet(procedure, caseEvents),
    verified_by: verifiedBy,
    second_person: { required: secondPersonResolves(ctx, row), you_verified: Boolean(verifiedBy) && verifiedBy === user.id },
    proof_required: !ctx.config.closeWithoutProof,
    self_resolved: stage === 'resolved' ? Boolean(selfResolved(procedure, caseEvents)?.self) : false,
  } : null;
  return {
    stage,
    waiting: row.waiting_category ? { category: row.waiting_category, since: row.waiting_since ?? null } : null,
    blocked_reason: row.blocked_reason || null,
    procedure: procedure ? { ...procedure, pinned_version: pinned.pinned ?? procedure.version, newer_version: pinned.newer } : null,
    procedure_unavailable: pinned.unavailable && row.procedure_key ? { key: row.procedure_key, version: pinned.pinned, current: PROCEDURES[row.procedure_key]?.version || null } : null,
    progress: prog,
    latest_calculation: calc ? { id: calc.id, step: calc.body.step ?? null, ...(calc.body as CalculationBody), ...calculationState(calc, caseEvents) } : null,
    calculations: calcEvents.map((c) => ({ id: c.id, formula: c.body.formula, step: c.body.step ?? null, ...calculationState(c, caseEvents) })),
    latest_funds_check: funds ? { id: funds.id, ...(funds.body as FundsCheckBody) } : null,
    resolution,
    integrity: caseIntegrity(ctx, row.id, events),
    events: events.map((e) => ({
      id: e.id, kind: e.kind, step: e.step, actor_id: e.actor_id, subject_id: e.subject_id,
      body: JSON.parse(e.body || '{}'), supersedes_id: e.supersedes_id, superseded: superseded.has(e.id),
      occurred_at: e.occurred_at, created_at: e.created_at,
    })),
    people,
    contributors: contributorsFromEvents(events, caseEvents, people),
    permissions: {
      claim: mayClaim(scope, user, row),
      act: mayAct(scope, user, row),
      progress: mayProgress(scope, user, row),
      resolve: mayResolve(scope, user, row),
      reassign: mayReassign(scope, user, row),
      hand_off: (row.claimed_by === user.id && readable(scope, user, row)) || mayReassign(scope, user, row),
      apply_procedure: mayAct(scope, user, row) || (row.unit_id ? can(scope, PERMISSIONS.EDIT_WORK, row.unit_id) : false),
    },
    diagnosis: diagnosisFor(ctx, user, scope, row, events),
    example: exampleState(ctx, user, scope, row),
    feedback: feedbackState(ctx, user, scope, row),
  };
}

function peopleFor(ctx: AppContext, ids: Array<string | null | undefined>) {
  const unique = [...new Set(ids.filter(Boolean) as string[])];
  if (!unique.length) return {} as Record<string, { id: string; name: string; rank: string | null }>;
  const rows = ctx.db.prepare(
    `SELECT u.id, u.first_name, u.last_name, r.abbr AS rank FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (${unique.map(() => '?').join(',')})`
  ).all(...unique) as Array<{ id: string; first_name: string; last_name: string; rank: string | null }>;
  return Object.fromEntries(rows.map((p) => [p.id, { id: p.id, name: `${p.first_name} ${p.last_name}`, rank: p.rank }]));
}

function contributorsFromEvents(events: EventRow[], caseEvents: CaseEvent[], people: Record<string, { id: string; name: string; rank: string | null }>) {
  // Verified as a person's record counts it: each check once, for whoever recorded the reading of it that stands.
  const checks = [...new Set(caseEvents.filter((e) => e.kind === 'verification').map((e) => String(e.body.check)))];
  const verified = new Set(checks.map((check) => latestVerification(caseEvents, check)).filter((e) => e?.body.result === 'verified').map((e) => e!.id));
  const undone = new Set(events.map((e) => e.supersedes_id).filter(Boolean));
  const by = new Map<string, { user_id: string; research: number; submitted: number; verified: number; handoffs: number; resolved: number; actions: number; first_at: string; last_at: string }>();
  for (const e of events) {
    // A close its closer took back is not a resolution of theirs, as their record counts it.
    if (!e.actor_id || (e.kind === 'resolved' && undone.has(e.id))) continue;
    const c = by.get(e.actor_id) || { user_id: e.actor_id, research: 0, submitted: 0, verified: 0, handoffs: 0, resolved: 0, actions: 0, first_at: e.occurred_at, last_at: e.occurred_at };
    if (RESEARCH_KINDS.includes(e.kind as never)) c.research += 1;
    if (e.kind === 'action_submitted') c.submitted += 1;
    if (verified.has(e.id)) c.verified += 1;
    if (e.kind === 'handed_off') c.handoffs += 1;
    if (e.kind === 'resolved') c.resolved += 1;
    if (!NOT_CONTRIBUTION_KINDS.includes(e.kind as never)) c.actions += 1;
    if (e.occurred_at < c.first_at) c.first_at = e.occurred_at;
    if (e.occurred_at > c.last_at) c.last_at = e.occurred_at;
    by.set(e.actor_id, c);
  }
  return [...by.values()]
    .filter((c) => c.actions > 0)
    .map((c) => ({ ...c, name: people[c.user_id]?.name || 'Former member', rank: people[c.user_id]?.rank || null }))
    .sort((a, b) => b.actions - a.actions);
}

function load(ctx: AppContext, user: SessionUser, scope: Scope, id: string) {
  return readableItem(ctx, user, scope, id) as CaseRow;
}

const checkVersion = (row: { version: number }, expected: number | null | undefined) => {
  if (expected != null && row.version !== expected) throw conflict('This work changed while you were looking at it. Reload to see what changed, then try again.', 'version_conflict');
};

const stepFor = (procedure: Procedure | null, key: string | null | undefined): ProcedureStep | null => (procedure && key ? procedure.steps.find((s) => s.key === key) || null : null);

/** Entries that need no procedure rule to be read safely. */
const FREE_KINDS = new Set(['question', 'finding', 'note']);

export function recordEntry(ctx: AppContext, user: SessionUser, scope: Scope, id: string, body: unknown, idempotencyKey: string | null): CaseEntryResult {
  const input = parse(entrySchema, body) as EntryInput;
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const scopedKey = idempotencyKey ? `${user.id}:${id}:${idempotencyKey}` : null;
  return ctx.db.transaction(() => {
    const row = load(ctx, user, scope, id);
    // A replay still requires current read access: a prior request does not grant access after a transfer or removal.
    if (scopedKey) {
      const prior = ctx.db.prepare('SELECT * FROM work_events WHERE idempotency_key = ?').get(scopedKey) as EventRow | undefined;
      if (prior) {
        const previous = JSON.parse(prior.body) as { request_fingerprint?: string };
        // Older events predate fingerprints: preserve their retry contract after checking current access.
        if (previous.request_fingerprint && previous.request_fingerprint !== fingerprint) throw conflict('That request identifier was already used for a different entry.', 'idempotency_conflict');
        return { event: prior, replayed: true };
      }
    }
    if (!mayAct(scope, user, row)) throw forbidden('Pick this work up before recording on it.');
    const stage = stageOf(row);
    if (CLOSED_STAGES.has(stage)) throw conflict('This work is closed. Reopen it before recording more.', 'closed');
    const events = caseEventsOf(eventsFor(ctx, id));
    const pinned = procedureOf(row);
    if (pinned.unavailable && !FREE_KINDS.has(input.kind)) {
      throw conflict(`This document is pinned to procedure version ${pinned.pinned}, which this build does not have. Move it to a current version before recording more.`, 'procedure_unavailable');
    }
    const procedure = pinned.procedure;
    const payload: Record<string, unknown> = { ...input };
    if (scopedKey) payload.request_fingerprint = fingerprint;
    delete payload.kind; delete payload.supersedes; delete payload.step;
    const step = stepFor(procedure, 'step' in input ? input.step : null);

    if (input.supersedes) {
      const target = events.find((e) => e.id === input.supersedes);
      if (!target) throw badRequest('That entry is not on this work item.');
      if (target.kind !== input.kind) throw badRequest('A correction replaces an entry of the same kind.');
      if (events.some((e) => e.supersedes_id === input.supersedes)) throw conflict('That entry was already corrected. Correct the newer entry instead.');
    }

    if (step && !FREE_KINDS.has(input.kind) && stepApplies(step, events) === false) {
      throw conflict(`“${step.title}” does not apply under the decision recorded on this document.`, 'step_not_applicable');
    }

    switch (input.kind) {
      case 'observation': {
        const field = fieldsOf(procedure).find((f) => f.key === input.field);
        delete payload.amount;
        delete payload.not_shown;
        if (input.not_shown) {
          if (!field?.allowNotShown) throw badRequest(`${field?.label || 'This value'} cannot be recorded as not shown.`);
          if (input.amount != null && input.amount !== '') throw badRequest('A figure is either an amount or not shown, not both.');
          payload.not_shown = true;
          payload.display = 'Not shown';
          payload.value_text = null;
        } else {
          const cents = observationCents(input.amount);
          if (cents && !cents.ok) throw badRequest(cents.error, { fieldErrors: { amount: cents.error } });
          if (field?.money && !cents) throw badRequest(`${field.label} needs an amount${field.allowNotShown ? ', or record it as not shown' : ''}.`, { fieldErrors: { amount: 'Required.' } });
          if (field?.options) {
            const key = String(input.value_text || '');
            if (!field.options.some((o) => o.key === key)) throw badRequest(`Choose one of: ${field.options.map((o) => o.label).join(', ')}.`, { fieldErrors: { value_text: 'Choose an option.' } });
          }
          // Refused even with the count beside it: the entry would show the dollars and be compared by the count.
          if (field?.quantity && cents) throw badRequest(`${field.label} is a count, not an amount.`, { fieldErrors: { amount: 'Enter a count, not an amount.' } });
          if (field?.quantity && !/^\d+(\.\d+)?$/.test(String(input.value_text || '').replace(/,/g, ''))) {
            throw badRequest(`${field.label} needs a count.`, { fieldErrors: { value_text: 'Enter a number.' } });
          }
          if (!cents && !input.value_text) throw badRequest('Record a value: an amount or what you saw.');
          if (cents?.ok) { payload.amount_cents = cents.cents; payload.currency = 'USD'; payload.display = formatCents(cents.cents); }
          else payload.display = field?.options?.find((o) => o.key === input.value_text)?.label || input.value_text;
        }
        payload.label = input.label || field?.label || null;
        payload.source = 'manual_observation';
        break;
      }
      case 'decision': {
        const decisionStep = procedure?.steps.find((s) => s.decision?.key === input.decision);
        if (decisionStep && !decisionStep.decision!.choices.some((c) => c.key === input.choice)) {
          throw badRequest('That is not one of the choices for this decision.');
        }
        if (decisionStep?.requires && !isVerified(events, decisionStep.requires.check)) {
          throw conflict(decisionStep.requires.message, 'evidence_required');
        }
        // A decision the figures settle is made on the figures: what they do not support is refused, and the decision
        // carries the figures it rested on, so a reviewer reads the comparison and not only the choice.
        const rule = decisionRule(decisionStep, events);
        if (rule) {
          if (!rule.allowed.includes(input.choice)) {
            throw conflict(rule.reason, rule.ok ? 'decision_not_supported' : 'evidence_required', rule.ok ? { allowed: rule.allowed } : { allowed: rule.allowed, missing: rule.missing });
          }
          payload.rule = decisionStep!.rule;
          if (rule.ok) payload.rested_on = { adjustment_cents: rule.adjustment_cents, unobligated_cents: rule.unobligated_cents, covers: rule.covers, shortfall_cents: rule.shortfall_cents, calculation_id: rule.calculation_id, funding_id: rule.funding_id };
        }
        break;
      }
      case 'action_submitted': {
        if (step?.gate) {
          // A failed or inconclusive control cannot silently permit submission.
          const check = latestFundsCheck(events);
          const result = check?.body.result as string | undefined;
          if (!check || result === 'FAILED' || result === 'NOT_RUN' || result === 'UNKNOWN') {
            throw conflict(
              !check ? 'Record the funds check before submitting.' : `The latest funds check is ${result}. Resolve it and record a new check before submitting.`,
              'control_not_passed',
            );
          }
          // The strict gate takes PASSED and nothing else: a warning cannot be acknowledged past it by anyone.
          if (result === 'WARNING' && step.gate === 'funds_check_passed') {
            throw conflict('The latest funds check returned a warning. Only a PASSED check permits submission: resolve the warning and record a new check.', 'control_not_passed');
          }
          if (result === 'WARNING' && !input.control_acknowledgement) {
            throw conflict('The latest funds check returned a warning. Say what the warning was and why submission is still right.', 'control_warning', { fieldErrors: { control_acknowledgement: 'Required after a warning.' } });
          }
          payload.funds_check_id = check.id;
          payload.funds_check_result = result;
        }
        if (step?.requires) {
          if (!isVerified(events, step.requires.check)) throw conflict(step.requires.message, 'evidence_required');
          const evidence = events.filter((e) => e.kind === 'verification' && e.body.check === step.requires!.check).at(-1);
          payload.relied_on = { check: step.requires.check, event_id: evidence?.id ?? null };
        }
        delete payload.then_wait;
        break;
      }
      case 'verification': {
        if (input.result === 'verified' && !input.reference) {
          throw badRequest('Say what you checked: a verified result needs a reference.', { fieldErrors: { reference: 'Required for a verified result.' } });
        }
        break;
      }
      default: break;
    }

    const event = appendEvent(ctx, {
      item: row, actorId: user.id, kind: input.kind, step: 'step' in input ? input.step ?? null : null,
      body: payload, supersedesId: input.supersedes ?? null, idempotencyKey: scopedKey,
      occurredAt: 'observed_on' in input && input.observed_on ? `${input.observed_on}T12:00:00.000Z` : null,
    });

    let next: Stage | null = null;
    if (stage === 'not_started') next = 'researching';
    if (input.kind === 'action_submitted') next = input.then_wait ? 'waiting' : 'submitted';
    const returning = Boolean(next && next !== stage && isReturn(stage, next));
    if (returning && row.claimed_by !== user.id) {
      throw conflict('This work is waiting to be verified. Return it for correction from its stage first, saying what needs correcting.', 'reason_required');
    }
    if (next && next !== stage) {
      moveStage(ctx, row, user.id, next, { reason: null, category: input.kind === 'action_submitted' ? (input.then_wait ?? null) : null, correlationId: event.id });
      if (returning) tellReturned(ctx, user, row);
    } else {
      ctx.db.prepare('UPDATE work_items SET version = version + 1, updated_at = ? WHERE id = ?').run(now(), id);
    }
    // After the stage, because a return closes the reviews open on it: nobody is left to tell.
    if (input.supersedes) tellReviewersCorrected(ctx, user, id, event.id);
    return { event, replayed: false };
  })();
}

export function moveStage(
  ctx: AppContext,
  row: CaseRow,
  actorId: string | null,
  to: Stage,
  opts: { reason: string | null; category: WaitingCategory | null; expectedBy?: string | null; correlationId?: string | null; selfResolved?: boolean; undoes?: string | null },
) {
  const from = stageOf(row);
  const at = now();
  if (from === 'waiting' && row.waiting_category && (to !== 'waiting' || opts.category !== row.waiting_category)) {
    const hours = row.waiting_since ? Math.max(0, (Date.parse(at) - Date.parse(row.waiting_since)) / 3_600_000) : null;
    appendEvent(ctx, { item: row, actorId, kind: 'waiting_ended', body: { category: row.waiting_category, since: row.waiting_since, elapsed_hours: hours == null ? null : Math.round(hours * 10) / 10 }, correlationId: opts.correlationId });
  }
  appendEvent(ctx, { item: row, actorId, kind: 'stage_changed', body: { from, to, reason: opts.reason }, correlationId: opts.correlationId });
  if (to === 'waiting' && (from !== 'waiting' || opts.category !== row.waiting_category)) {
    appendEvent(ctx, { item: row, actorId, kind: 'waiting_started', body: { category: opts.category, expected_by: opts.expectedBy ?? null }, correlationId: opts.correlationId });
  }
  // A resolution by whoever verified the outcome says so on the sealed history, where no later setting can unsay it.
  if (to === 'resolved') appendEvent(ctx, { item: row, actorId, kind: 'resolved', body: { reason: opts.reason, ...(opts.selfResolved ? { self_resolved: true } : {}) }, correlationId: opts.correlationId });
  if (CLOSED_STAGES.has(from) && !CLOSED_STAGES.has(to)) appendEvent(ctx, { item: row, actorId, kind: 'reopened', body: { reason: opts.reason }, supersedesId: opts.undoes, correlationId: opts.correlationId });

  const waiting = to === 'waiting';
  ctx.db.prepare(
    `UPDATE work_items SET stage = ?, state = ?, waiting_category = ?, waiting_since = ?, blocked_reason = ?,
            resolved_at = ?, version = version + 1, updated_at = ? WHERE id = ?`
  ).run(
    to, STAGE_TO_STATE[to],
    waiting ? opts.category : null,
    waiting ? (from === 'waiting' && opts.category === row.waiting_category ? row.waiting_since : at) : null,
    to === 'blocked' ? opts.reason : null,
    to === 'resolved' ? at : null,
    at, row.id,
  );
}

/**
 * Leaving "Verification required" for a working stage sends the case back for correction (ADR-0031). Whoever does it says
 * what needs correcting, unless its holder takes it back themselves; its holder and whoever asked for it to be verified
 * are told. The reason is on the case's sealed history, never in the notice. A return closes the review requests open on
 * it: nothing waits to be verified until it comes back, and then it can be asked for again.
 */
export const isReturn = (from: Stage, to: Stage) => from === 'verification_required' && to !== 'verification_required' && !CLOSED_STAGES.has(to);

export function tellReturned(ctx: AppContext, user: SessionUser, row: CaseRow) {
  const told = new Set([row.claimed_by, ...openReviewRequesters(ctx, 'work_items', row.id)].filter((x): x is string => Boolean(x)));
  closeRequests(ctx, 'work_items', row.id, user.id, 'review_request');
  for (const id of told) {
    notify(ctx, id, {
      kind: 'work_returned', title: `${whoActs(user)} returned work for correction`, actionUrl: `/work/items/${row.id}`,
      entity: 'work_items', entityId: row.id, actorId: user.id, dedupeKey: `work-returned:${row.id}:${id}:v${row.version}`,
    });
  }
}

/** A case closed by someone other than its holder tells its holder; closing it closes the requests still open on it. */
export function caseClosed(ctx: AppContext, user: SessionUser, row: CaseRow, to: Stage) {
  closeRequests(ctx, 'work_items', row.id, user.id);
  if (row.claimed_by && row.claimed_by !== user.id) {
    notify(ctx, row.claimed_by, {
      kind: 'work_moved', title: `${whoActs(user)} marked work you held ${to === 'resolved' ? 'resolved' : 'not applicable'}`,
      actionUrl: `/work/items/${row.id}`, entity: 'work_items', entityId: row.id, actorId: user.id,
      dedupeKey: `work-closed:${row.id}:${row.claimed_by}:v${row.version}`,
    });
  }
}

/** How long after closing a case the person who closed it can take that close back whole. */
const TAKE_BACK_MS = 2 * 60_000;

/**
 * The Undo on "is done": whoever closed a case reopens it moments later, and says it is an undo. That close is taken
 * back whole. The requests it closed are open again, a holder who has not read that it was closed is not told, a case
 * that was waiting has waited since when it did, and nobody is credited with resolving it. A reopening by anyone else,
 * or later, is a new decision about the case, and so is one to another stage than the case was closed from: this does
 * nothing, and the reopening goes ahead as any other. Returns when the wait began, for a case put back to waiting, and
 * the resolution the close wrote down, for the reopening to name. A close to "Not applicable" wrote none, and one the
 * case had before is left standing.
 */
function takeBackClose(ctx: AppContext, user: SessionUser, row: CaseRow, to: Stage): { waitingSince: string | null; resolvedId: string | null } | null {
  const bodyOf = (event: { body: string } | undefined) => { try { return JSON.parse(event?.body || '{}') as Record<string, unknown>; } catch { return {}; } };
  const close = ctx.db.prepare(`SELECT actor_id, created_at, body FROM work_events WHERE work_item_id = ? AND kind = 'stage_changed' ORDER BY created_at DESC LIMIT 1`)
    .get(row.id) as { actor_id: string | null; created_at: string; body: string } | undefined;
  if (!close || close.actor_id !== user.id || Date.now() - Date.parse(close.created_at) > TAKE_BACK_MS || bodyOf(close).from !== to) return null;
  reopenRequests(ctx, 'work_items', row.id, close.created_at, user.id);
  // The close told the holder under the version the case had before it (caseClosed).
  if (row.claimed_by && row.claimed_by !== user.id) retractNotice(ctx, row.claimed_by, `work-closed:${row.id}:${row.claimed_by}:v${row.version - 1}`);
  // The last change of stage is the close, so a resolution written with it is the case's last.
  const resolvedId = bodyOf(close).to === 'resolved'
    ? (ctx.db.prepare(`SELECT id FROM work_events WHERE work_item_id = ? AND kind = 'resolved' AND created_at >= ? ORDER BY created_at DESC LIMIT 1`)
      .get(row.id, close.created_at) as { id: string } | undefined)?.id ?? null
    : null;
  if (to !== 'waiting') return { waitingSince: null, resolvedId };
  // Leaving "waiting" for the close wrote down since when it had waited, just before the close itself.
  const waited = ctx.db.prepare(`SELECT body FROM work_events WHERE work_item_id = ? AND kind = 'waiting_ended' AND created_at <= ? ORDER BY created_at DESC LIMIT 1`)
    .get(row.id, close.created_at) as { body: string } | undefined;
  const since = bodyOf(waited).since;
  return { waitingSince: typeof since === 'string' ? since : null, resolvedId };
}

export function changeStage(ctx: AppContext, user: SessionUser, scope: Scope, id: string, body: unknown) {
  const input = parse(stageChangeSchema, body);
  return ctx.db.transaction(() => {
    const row = load(ctx, user, scope, id);
    checkVersion(row, input.version);
    const from = stageOf(row);
    const to = input.stage;
    const closing = CLOSED_STAGES.has(to);
    const reopening = CLOSED_STAGES.has(from) && !closing;
    if (closing || reopening) {
      if (!mayResolve(scope, user, row)) throw forbidden(closing ? 'You can work this but closing it out is not yours to do.' : 'Reopening closed work is not yours to do.');
    } else if (!mayProgress(scope, user, row)) {
      throw forbidden('Pick this work up before moving it.');
    }
    if (from === to && !(to === 'waiting' && input.waiting_category && input.waiting_category !== row.waiting_category)) {
      throw badRequest('The work is already at that stage.');
    }
    if (to === 'waiting' && !input.waiting_category) throw badRequest('Say what the work is waiting on.', { fieldErrors: { waiting_category: 'Required.' } });
    if (to === 'blocked' && !input.reason) throw badRequest('Say what is blocking it.', { fieldErrors: { reason: 'Required.' } });
    if (to === 'not_applicable' && row.procedure_key && !input.reason) throw badRequest('Say why this does not apply.', { fieldErrors: { reason: 'Required.' } });
    const facts = to === 'resolved' ? assertMayResolveCase(ctx, row, user) : null;
    const returning = isReturn(from, to);
    if (returning && row.claimed_by !== user.id && !input.reason) {
      throw badRequest('Say what needs correcting.', { fieldErrors: { reason: 'Required.' } });
    }
    // Before the reopening is written down: the last change of stage on the case is still the close being undone.
    const tookBack = reopening && input.undo ? takeBackClose(ctx, user, row, to) : null;
    moveStage(ctx, row, user.id, to, { reason: input.reason ?? null, category: (input.waiting_category ?? null) as WaitingCategory | null, expectedBy: input.expected_by ?? null, selfResolved: facts?.selfResolved, undoes: tookBack?.resolvedId });
    if (tookBack?.waitingSince) ctx.db.prepare('UPDATE work_items SET waiting_since = ? WHERE id = ?').run(tookBack.waitingSince, id);
    if (closing || reopening) audit(ctx, { actor_id: user.id, action: closing ? 'work_closed' : 'work_reopened', entity: 'work_items', entity_id: id, unit_id: row.unit_id, detail: facts?.selfResolved ? `${to}; ${SELF_RESOLVED_DETAIL}` : tookBack ? `${to}; close undone` : to });
    if (returning) tellReturned(ctx, user, row);
    if (closing) caseClosed(ctx, user, row, to);
    return getItem(ctx, id)!;
  })();
}

/**
 * Hands a case to somebody. Its new holder is told, never in the note's words (they are on the case); its previous holder
 * is told it went to someone else when another person moved it. A bulk run passes `quiet` and sends one notice per person
 * and Unit Instance at its end instead (ADR-0031).
 */
export function handOff(ctx: AppContext, user: SessionUser, scope: Scope, id: string, body: unknown, request?: WorkRequest, opts: { quiet?: boolean } = {}) {
  const input = parse(handoffSchema, body);
  return ctx.db.transaction(() => {
    const row = load(ctx, user, scope, id);
    if (replayedWorkRequest(ctx, user, id, request, 'handed_off')) return row;
    checkVersion(row, input.version);
    if (CLOSED_STAGES.has(stageOf(row))) throw conflict('This work is closed.');
    const holding = row.claimed_by === user.id;
    if (!holding && !mayReassign(scope, user, row)) throw forbidden('Only the person holding this work, or a leader who can reassign it, can hand it off.');
    if (input.to_user_id === row.claimed_by) throw badRequest('That person already holds this work.');
    const target = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(input.to_user_id) as SessionUser | undefined;
    if (!target) throw badRequest('No such person to hand this to.');
    const targetScope = scopeFor(ctx, target);
    if (!readable(targetScope, target, row) || !mayClaim(targetScope, target, row)) {
      throw badRequest(`${target.first_name} ${target.last_name} cannot pick this work up, so it cannot be handed to them.`);
    }
    const at = now();
    const fromHolder = row.claimed_by;
    ctx.db.prepare(
      `UPDATE work_items SET claimed_by = ?, claimed_at = ?, version = version + 1, updated_at = ? WHERE id = ?`
    ).run(target.id, at, at, id);
    appendEvent(ctx, { item: row, actorId: user.id, kind: 'handed_off', subjectId: target.id, body: { note: input.note, from: fromHolder, ...(request ? { request_fingerprint: request.fingerprint } : {}) }, ...(request ? { idempotencyKey: workRequestKey(user.id, id, request) } : {}) });
    if (stageOf(row) === 'not_started') moveStage(ctx, getItem(ctx, id)!, user.id, 'researching', { reason: null, category: null });
    audit(ctx, { actor_id: user.id, action: 'work_handed_off', entity: 'work_items', entity_id: id, subject_id: target.id, unit_id: row.unit_id });
    if (!opts.quiet) {
      notify(ctx, target.id, {
        kind: 'work_assigned', title: `${whoActs(user)} handed you work`, actionUrl: `/work/items/${id}`,
        entity: 'work_items', entityId: id, actorId: user.id, dedupeKey: `work-handoff:${id}:${at}`,
      });
      if (fromHolder && fromHolder !== target.id) tellHandedAway(ctx, user, fromHolder, `${whoActs(user)} handed work you held to ${whoActs(target)}`, row.unit_id, `work-handed-away:${id}:${fromHolder}:${at}`);
    }
    return getItem(ctx, id)!;
  })();
}

/**
 * Tells someone that work they held went to someone else. It names no case: they may no longer be able to open it, and a
 * notice never points at what its reader cannot read.
 */
export function tellHandedAway(ctx: AppContext, user: SessionUser, holderId: string, title: string, unitId: string | null, dedupeKey: string) {
  notify(ctx, holderId, { kind: 'work_moved', title, actionUrl: '/work', actorId: user.id, orgId: orgOfUnit(ctx, unitId), dedupeKey });
}

export function calculate(ctx: AppContext, user: SessionUser, scope: Scope, id: string, stepKey?: string | null) {
  return ctx.db.transaction(() => {
    const row = load(ctx, user, scope, id);
    if (!mayAct(scope, user, row)) throw forbidden('Pick this work up before calculating on it.');
    if (CLOSED_STAGES.has(stageOf(row))) throw conflict('This work is closed. Reopen it before recording more.', 'closed');
    const pinned = procedureOf(row);
    if (!pinned.procedure) {
      throw badRequest(pinned.unavailable ? `This document is pinned to procedure version ${pinned.pinned}, which this build does not have.` : 'This work does not follow a procedure with a calculation.');
    }
    const procedure = pinned.procedure;
    const events = caseEventsOf(eventsFor(ctx, id));
    const calcSteps = procedure.steps.filter((s) => s.kind === 'calculation' && stepApplies(s, events) !== false);
    let step = stepKey ? calcSteps.find((s) => s.key === stepKey) || null : null;
    if (stepKey && !step) throw badRequest('That calculation does not apply to this document.');
    if (!step) {
      const prog = progress(procedure, events, { reference: row.reference, stage: stageOf(row) });
      step = calcSteps.find((s) => ['current', 'attention', 'upcoming'].includes(prog.steps.find((p) => p.key === s.key)?.status || '')) || calcSteps[0] || null;
    }
    if (!step) throw badRequest('Nothing on this document needs calculating yet.');
    const formula = FORMULAS[step.formula || 'umt2way_award_adjustment'];
    if (!formula) throw badRequest('That calculation is not available in this build.');
    const result = formula.compute(events);
    if (!result.ok) throw badRequest(`Record the ${result.missing.join(', ')} first.`, { missing: result.missing });
    const event = appendEvent(ctx, {
      item: row, actorId: user.id, kind: 'calculation', step: step.key,
      body: { ...result, formula: formula.key, version: formula.version, title: formula.title, formula_text: formula.text, applicability: formula.applicability, source: 'calculated' },
    });
    if (stageOf(row) === 'not_started') moveStage(ctx, row, user.id, 'researching', { reason: null, category: null, correlationId: event.id });
    else ctx.db.prepare('UPDATE work_items SET version = version + 1, updated_at = ? WHERE id = ?').run(now(), id);
    return event;
  })();
}

export interface Seed { field: string; amount?: string | number | null; value_text?: string | null; not_shown?: boolean }

/**
 * Put a case under a procedure, move it to a newer version, or (applied again at the same version) confirm the procedure
 * an import picked from the words on the row alone, which the case diagnoser treats as a lead until a person does
 * (ADR-0022). `picked` is only for an import: what chose the procedure.
 */
export function applyProcedure(ctx: AppContext, user: SessionUser | null, scope: Scope | null, id: string, key: string, seeds: Seed[] = [], opts: { audit?: boolean; picked?: ProcedurePick } = {}) {
  const procedure = procedureFor(key);
  if (!procedure) throw badRequest('No such procedure.');
  return ctx.db.transaction(() => {
    const row = (user && scope ? load(ctx, user, scope, id) : getItem(ctx, id)) as CaseRow | null;
    if (!row) throw notFound('No such work item.');
    if (user && scope && !(mayAct(scope, user, row) || can(scope, PERMISSIONS.EDIT_WORK, row.unit_id))) throw forbidden('Applying a procedure to this work is not yours to do.');
    if (CLOSED_STAGES.has(stageOf(row))) throw conflict('This work is closed. Reopen it before changing its procedure.', 'closed');
    const migrating = row.procedure_key === procedure.key;
    if (migrating && row.procedure_version === procedure.version) {
      if (!user || lastPick(ctx, id) !== 'words') throw badRequest(`This work already follows ${procedure.title} v${procedure.version}.`);
      ctx.db.prepare('UPDATE work_items SET version = version + 1, updated_at = ? WHERE id = ?').run(now(), id);
      appendEvent(ctx, { item: row, actorId: user.id, kind: 'procedure_applied', body: { procedure: procedure.key, version: procedure.version, authority: procedure.authority, confirms: true } });
      if (opts.audit !== false) audit(ctx, { actor_id: user.id, action: 'procedure_applied', entity: 'work_items', entity_id: id, unit_id: row.unit_id, detail: `${procedure.key} ${procedure.version} confirmed (the import chose it from the words on the row)` });
      return getItem(ctx, id)!;
    }
    // Moving to a newer version does not confirm what an import picked: the pick goes with the case.
    const carried = migrating ? lastPick(ctx, id) : null;
    ctx.db.prepare('UPDATE work_items SET procedure_key = ?, procedure_version = ?, version = version + 1, updated_at = ? WHERE id = ?').run(procedure.key, procedure.version, now(), id);
    appendEvent(ctx, {
      item: row, actorId: user?.id ?? null, kind: 'procedure_applied',
      body: {
        procedure: procedure.key, version: procedure.version, authority: procedure.authority,
        ...(migrating ? { from_version: row.procedure_version } : {}),
        ...(row.procedure_key && !migrating ? { replaces: { procedure: row.procedure_key, version: row.procedure_version } } : {}),
        ...(opts.picked && !migrating ? { picked: opts.picked } : carried ? { picked: carried } : {}),
      },
    });
    if (user && opts.audit !== false) {
      audit(ctx, {
        actor_id: user.id, action: migrating ? 'procedure_migrated' : 'procedure_applied', entity: 'work_items', entity_id: id, unit_id: row.unit_id,
        detail: migrating ? `${procedure.key} ${row.procedure_version} → ${procedure.version}` : `${procedure.key} ${procedure.version}`,
      });
    }
    if (!migrating) seedFromSource(ctx, row, procedure, seeds);
    return getItem(ctx, id)!;
  })();
}

/** What chose the procedure the case follows now, when an import did: the latest `procedure_applied` entry says. */
function lastPick(ctx: AppContext, id: string): ProcedurePick | null {
  const row = ctx.db.prepare(`SELECT body FROM work_events WHERE work_item_id = ? AND kind = 'procedure_applied' ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(id) as { body: string } | undefined;
  return row ? ((JSON.parse(row.body || '{}') as { picked?: ProcedurePick }).picked ?? null) : null;
}

function seedFromSource(ctx: AppContext, row: CaseRow, procedure: Procedure, seeds: Seed[]) {
  const all = [...seeds];
  const hasUmt = fieldsOf(procedure).some((f) => f.key === 'umt_amount');
  if (hasUmt && row.amount != null && !all.some((s) => s.field === 'umt_amount')) all.push({ field: 'umt_amount', amount: String(row.amount) });
  for (const seed of all) {
    const step = procedure.steps.find((s) => s.fields?.some((f) => f.key === seed.field));
    const field = step?.fields?.find((f) => f.key === seed.field);
    if (!step || !field) continue;
    const body = seedBody(field, seed, Boolean(row.source_file_id));
    if (body) appendEvent(ctx, { item: row, actorId: null, kind: 'observation', step: step.key, body });
  }
}

export function seedBody(field: { key: string; label: string; money?: boolean; allowNotShown?: boolean; options?: Array<{ key: string; label: string }> }, seed: Seed, imported: boolean): Record<string, unknown> | null {
  const system = imported ? 'Imported sheet' : 'Entered with the work';
  const base = { field: field.key, label: field.label, source: 'source_file', system };
  const raw = seed.amount ?? seed.value_text ?? null;
  const blank = seed.not_shown || raw == null || showsNoFigure(String(raw));
  if (field.money) {
    if (blank) return field.allowNotShown ? { ...base, not_shown: true, display: 'Not shown', value_text: null } : null;
    const cents = observationCents(String(raw));
    if (!cents?.ok) return null;
    return { ...base, amount_cents: cents.cents, currency: 'USD', display: formatCents(cents.cents) };
  }
  if (blank) return null;
  const text = String(raw).trim().slice(0, 500);
  if (field.options) {
    const match = field.options.find((o) => o.key === text.toLowerCase() || o.label.toLowerCase() === text.toLowerCase());
    return match ? { ...base, value_text: match.key, display: match.label } : null;
  }
  return { ...base, value_text: text, display: text };
}

type RosterMember = SessionUser & { rank_abbr: string | null; rank_sort: number | null; joined_order: number };

/**
 * A unit's active members in the order a handoff list shows them: by rank, then last name, then first name, and people
 * of the same rank and name in the order they joined. Every key is named, so the order never follows the query plan.
 */
function handoffRoster(ctx: AppContext, unitId: string): RosterMember[] {
  return ctx.db.prepare(
    `SELECT u.* , r.abbr AS rank_abbr, r.sort AS rank_sort, um.rowid AS joined_order FROM unit_members um JOIN users u ON u.id = um.user_id LEFT JOIN ranks r ON r.id = u.rank_id
      WHERE um.unit_id = ? AND u.active = 1 ORDER BY r.sort DESC, u.last_name, u.first_name, joined_order`
  ).all(unitId) as RosterMember[];
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** handoffRoster's order for people drawn from more than one list, on the same keys: people with no rank come last there too. */
const inRosterOrder = (a: RosterMember, b: RosterMember) => (b.rank_sort ?? 0) - (a.rank_sort ?? 0)
  || byText(a.last_name, b.last_name) || byText(a.first_name, b.first_name) || a.joined_order - b.joined_order;
const asCandidate = (m: RosterMember): HandoffCandidate => ({ id: m.id, name: `${m.first_name} ${m.last_name}`, rank: m.rank_abbr });

/**
 * Who may be handed each case: everyone in its unit but the person holding it who can open it and claim it. Each unit's
 * roster is read once and everyone's scope is built at once (scopesFor), kept in `scopes` for the next call, rather than
 * several statements for each person on each roster. The cases are ones the caller has already been allowed to hand off.
 */
function handoffCandidatesFor(ctx: AppContext, rows: readonly WorkItemRow[], scopes = new Map<string, Scope>()): RosterMember[][] {
  const rosters = new Map<string, RosterMember[]>();
  for (const row of rows) if (row.unit_id && !rosters.has(row.unit_id)) rosters.set(row.unit_id, handoffRoster(ctx, row.unit_id));
  const missing = [...rosters.values()].flat().map((m) => m.id).filter((id) => !scopes.has(id));
  if (missing.length) for (const [id, s] of scopesFor(ctx, missing)) scopes.set(id, s);
  return rows.map((row) => (row.unit_id ? rosters.get(row.unit_id)! : [])
    .filter((m) => m.id !== (row.claimed_by || '') && readable(scopes.get(m.id)!, m, row) && mayClaim(scopes.get(m.id)!, m, row)));
}

/**
 * Everyone who may be handed at least one of these cases, once each, in the order one case's own list shows them. A
 * case's list leaves out its holder, so the lists are put in order together rather than one after another.
 */
export function handoffCandidatesAcross(ctx: AppContext, rows: readonly WorkItemRow[]): HandoffCandidate[] {
  const people = new Map<string, RosterMember>();
  for (const list of handoffCandidatesFor(ctx, rows)) for (const m of list) if (!people.has(m.id)) people.set(m.id, m);
  return [...people.values()].sort(inRosterOrder).map(asCandidate);
}

export function handoffCandidates(ctx: AppContext, user: SessionUser, scope: Scope, id: string) {
  const row = load(ctx, user, scope, id);
  if (row.claimed_by !== user.id && !mayReassign(scope, user, row)) throw forbidden('Only the person holding this work, or a leader who can reassign it, can hand it off.');
  return handoffCandidatesFor(ctx, [row])[0].map(asCandidate);
}
