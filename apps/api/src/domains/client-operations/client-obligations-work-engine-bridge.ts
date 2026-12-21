/**
 * Stage 3C — Client Obligations → Work Engine bridge.
 *
 * SAFE, ADDITIVE-ONLY bridge that emits a single Work Engine event when a
 * client_obligations row transitions INTO `status='missing_data'` for an
 * `obligation_type` that maps to a Stage 3B allowlisted event_type.
 *
 * STRICT RULES:
 *   - This module does NOT write to work_items, work_transitions, work_events
 *     or any Work Engine table directly. Entry points are Work Engine
 *     `intakeWorkEvent` / `persistPendingWorkEventForScheduler` only.
 *   - Missing-data recompute remains additive: intake failures are logged
 *     and swallowed so obligation recompute continues.
 *   - Filing commands use durable persist-then-scheduler. Persist errors
 *     propagate so HTTP 200 cannot mean the event was never registered.
 *   - NO financial truth. NO country-specific deadlines. NO SLA logic.
 *   - The obligation_type → event_type mapping is intentionally a thin
 *     lookup; allowed event_types are owned by Work Engine's Stage 3B
 *     mapper allowlist. Adding entries here without a corresponding mapper
 *     entry will result in `pending_mapping` (audited, no work_item).
 */

import { randomUUID } from 'node:crypto';
import type { RequestContext } from '../../shared/context.js';
import {
  intakeWorkEvent,
  persistPendingWorkEventForScheduler,
  reprocessPendingWorkEventsForOrg,
  workEngineIntakeDedupKey,
  type PersistPendingWorkEventResult,
} from '../work-engine/work-engine.event-intake.service.js';
import {
  PLATFORM_EVENT_ANNUAL_REPORT_DOCUMENTS_MISSING,
  PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_FILED,
  PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_OFFICE_RESPONSIBILITY_ENDED,
  PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_PAYMENT_ATTESTED,
  PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_PAYMENT_OUTSTANDING,
  PLATFORM_EVENT_PAYROLL_DOCUMENTS_MISSING,
  PLATFORM_EVENT_VAT_DOCUMENTS_MISSING,
} from '../../shared/platform-event-catalog.js';
import type { TaxObligationPaymentClassification } from '../accounting-base/accounting-base-tax-obligation-payment.pure.js';
import {
  workEnginePeriodKeyForClientOperationsObligation,
  workEnginePeriodKeyFromCanonicalId,
} from './client-operations-work-engine-period.pure.js';

const SOURCE_MODULE = 'client_obligations';
const SOURCE_ENTITY_TYPE = 'client_obligation';
const SCHEMA_VERSION = 1;

/**
 * Stage 3C allowlist: obligation_type → event_type the Work Engine mapper
 * understands. Anything not present here is silently NOT emitted (no event,
 * no audit, no error). Must stay in sync with the allowlist in
 * `apps/api/src/domains/work-engine/work-engine.event-mapping.service.ts`.
 */
const OBLIGATION_TYPE_TO_EVENT_TYPE: Readonly<Record<string, string>> = {
  payroll_data: PLATFORM_EVENT_PAYROLL_DOCUMENTS_MISSING,
  vat_report: PLATFORM_EVENT_VAT_DOCUMENTS_MISSING,
  annual_report: PLATFORM_EVENT_ANNUAL_REPORT_DOCUMENTS_MISSING,
};

export function mapObligationTypeToWorkEngineEvent(
  obligationType: string,
): string | null {
  return OBLIGATION_TYPE_TO_EVENT_TYPE[obligationType] ?? null;
}

export type ObligationDocumentsMissingSignal = {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  obligationType: string;
  periodKey: string;
  dueDate: string | null;
  blockingReason: string | null;
};

/**
 * Emit a Work Engine event for an obligation that JUST became `missing_data`.
 *
 * The caller is responsible for the transition gate
 * (`existingStatus !== 'missing_data' && new status === 'missing_data'`).
 * This helper only checks the obligation_type → event_type allowlist and
 * routes to Work Engine intake. Idempotency at the Work Engine layer makes
 * accidental re-emissions a no-op.
 *
 * Returns void in all cases. Failures are logged, never re-thrown — this
 * bridge is strictly additive and must not impact obligation recompute.
 */
export async function emitObligationDocumentsMissingIfMapped(
  signal: ObligationDocumentsMissingSignal,
): Promise<void> {
  const eventType = mapObligationTypeToWorkEngineEvent(signal.obligationType);
  if (!eventType) return;
  const periodKey = workEnginePeriodKeyForClientOperationsObligation({
    obligationType: signal.obligationType,
    businessPeriodKey: signal.periodKey,
  });
  if (!periodKey) return;

  // Deterministic source_entity_id so the Work Engine intake idempotency
  // tuple (org_id, source_module, source_entity_id, event_type, period_key)
  // is stable across recomputes / night-pass / on-demand command paths.
  const sourceEntityId = `${signal.clientId}::${signal.obligationType}::${signal.periodKey}`;

  try {
    await intakeWorkEvent({ kind: 'office_request', ctx: signal.ctx }, {
      org_id: signal.orgId,
      client_id: signal.clientId,
      source_module: SOURCE_MODULE,
      source_entity_type: SOURCE_ENTITY_TYPE,
      source_entity_id: sourceEntityId,
      event_type: eventType,
      period_key: periodKey,
      occurred_at: new Date().toISOString(),
      schema_version: SCHEMA_VERSION,
      emitted_by_type: 'system',
      emitted_by_id: null,
      payload: {
        obligation_type: signal.obligationType,
        due_date: signal.dueDate,
        blocking_reason: signal.blockingReason,
      },
    });
  } catch (err) {
    // Stage 3C is additive: any Work Engine failure must not break the
    // existing obligation recompute path. Log to stderr and continue.
    // eslint-disable-next-line no-console
    console.warn(
      '[client_obligations → work_engine] intake failed for obligation event',
      {
        org_id: signal.orgId,
        client_id: signal.clientId,
        obligation_type: signal.obligationType,
        period_key: signal.periodKey,
        event_type: eventType,
        error: (err as { message?: string })?.message ?? String(err),
      },
    );
  }
}

async function emitClientOperationsWorkEvent(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  eventType: string;
  sourceEntityId: string;
  periodKey: string;
  obligationType?: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  const periodKey = workEnginePeriodKeyForClientOperationsObligation({
    obligationType: input.obligationType ?? String(input.payload.obligation_type ?? ''),
    businessPeriodKey: input.periodKey,
  });
  if (!periodKey) return;
  try {
    await intakeWorkEvent({ kind: 'office_request', ctx: input.ctx }, {
      org_id: input.orgId,
      client_id: input.clientId,
      source_module: SOURCE_MODULE,
      source_entity_type: SOURCE_ENTITY_TYPE,
      source_entity_id: input.sourceEntityId,
      event_type: input.eventType,
      period_key: periodKey,
      occurred_at: new Date().toISOString(),
      schema_version: SCHEMA_VERSION,
      emitted_by_type: 'system',
      emitted_by_id: null,
      payload: input.payload,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[client_operations → work_engine] intake failed for filing/payment event', {
      org_id: input.orgId,
      client_id: input.clientId,
      event_type: input.eventType,
      error: (err as { message?: string })?.message ?? String(err),
    });
  }
}

export type ObligationFiledWorkEventInput = {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  obligationId: string;
  obligationType: string;
  periodKey: string;
  canonicalId: string;
};

export function buildObligationFiledWorkEventEnvelope(input: {
  clientId: string;
  obligationId: string | null;
  obligationType: string;
  periodKey: string;
  canonicalId: string;
}): Record<string, unknown> {
  const periodKey = workEnginePeriodKeyForClientOperationsObligation({
    obligationType: input.obligationType,
    businessPeriodKey: input.periodKey,
  });
  const sourceEntityId = `${input.clientId}::${input.canonicalId}::filed`;
  return {
    event_id: randomUUID(),
    event_type: PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_FILED,
    period_key: periodKey,
    source_entity_id: sourceEntityId,
    source_entity_type: SOURCE_ENTITY_TYPE,
    source_module: SOURCE_MODULE,
    schema_version: SCHEMA_VERSION,
    emitted_by_type: 'system',
    payload: {
      obligation_id: input.obligationId,
      obligation_type: input.obligationType,
      canonical_id: input.canonicalId,
      business_period_key: input.periodKey,
    },
    idempotency_key: workEngineIntakeDedupKey(
      sourceEntityId,
      PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_FILED,
      periodKey,
    ),
  };
}

export function scheduleFiledWorkEventMapping(input: {
  orgId: string;
  clientId: string;
  workEventId: string;
}): void {
  void reprocessPendingWorkEventsForOrg({ orgId: input.orgId, limit: 20 }).catch((err) => {
    // Persist already committed. Mapping / work_item / SLA stay scheduler-owned.
    console.warn('[client_operations → work_engine] scheduler reprocess after filed persist failed', {
      org_id: input.orgId,
      client_id: input.clientId,
      work_event_id: input.workEventId,
      error: (err as { message?: string })?.message ?? String(err),
    });
  });
}

export function scheduleFiledWorkEventIfPresent(input: {
  orgId: string;
  clientId: string;
  workEventId?: string | null;
}): boolean {
  const workEventId = String(input.workEventId ?? '').trim();
  if (!workEventId) return false;
  scheduleFiledWorkEventMapping({
    orgId: input.orgId,
    clientId: input.clientId,
    workEventId,
  });
  return true;
}

export async function emitObligationFiledWorkEvent(
  input: ObligationFiledWorkEventInput,
): Promise<PersistPendingWorkEventResult | null> {
  const envelope = buildObligationFiledWorkEventEnvelope(input);
  const periodKey = String(envelope.period_key ?? '').trim();
  if (!periodKey) return null;
  const persisted = await persistPendingWorkEventForScheduler(
    { kind: 'office_request', ctx: input.ctx },
    {
      org_id: input.orgId,
      client_id: input.clientId,
      source_module: SOURCE_MODULE,
      source_entity_type: SOURCE_ENTITY_TYPE,
      source_entity_id: String(envelope.source_entity_id),
      event_type: PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_FILED,
      period_key: periodKey,
      occurred_at: new Date().toISOString(),
      schema_version: SCHEMA_VERSION,
      emitted_by_type: 'system',
      emitted_by_id: null,
      payload: envelope.payload,
    },
  );
  scheduleFiledWorkEventMapping({
    orgId: input.orgId,
    clientId: input.clientId,
    workEventId: persisted.work_event_id,
  });
  return persisted;
}

/**
 * After an atomic RPC that already inserted work_events, only schedule mapping.
 * Emit again only when the RPC could not persist (legacy 215 fallback).
 */
export async function emitObligationFiledWorkEventUnlessAlreadyPersisted(
  input: ObligationFiledWorkEventInput & { workEventId?: string | null },
): Promise<PersistPendingWorkEventResult | null> {
  if (
    scheduleFiledWorkEventIfPresent({
      orgId: input.orgId,
      clientId: input.clientId,
      workEventId: input.workEventId,
    })
  ) {
    return null;
  }
  return emitObligationFiledWorkEvent(input);
}

export async function emitObligationOfficeResponsibilityEndedWorkEvent(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  obligationId: string;
  obligationType: string;
  periodKey: string;
  reason?: string;
}): Promise<void> {
  await emitClientOperationsWorkEvent({
    ctx: input.ctx,
    orgId: input.orgId,
    clientId: input.clientId,
    eventType: PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_OFFICE_RESPONSIBILITY_ENDED,
    sourceEntityId: `${input.clientId}::${input.obligationType}::${input.periodKey}::office_responsibility_ended`,
    periodKey: input.periodKey,
    obligationType: input.obligationType,
    payload: {
      obligation_id: input.obligationId,
      obligation_type: input.obligationType,
      reason: input.reason ?? `${input.obligationType}_external_handling`,
      status_preserved: true,
      is_active: false,
    },
  });
}

export async function emitObligationPaymentWorkEvent(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  obligationId: string | null;
  periodKey: string;
  canonicalId: string;
  paymentClassification: TaxObligationPaymentClassification;
}): Promise<void> {
  const outstanding =
    input.paymentClassification === 'outstanding' || input.paymentClassification === 'partially_paid';
  const obligationType = String(input.canonicalId ?? '').split('::')[0] ?? '';
  const periodKey = workEnginePeriodKeyFromCanonicalId({
    canonicalId: input.canonicalId,
    businessPeriodKey: input.periodKey,
  });
  if (!periodKey) return;
  await emitClientOperationsWorkEvent({
    ctx: input.ctx,
    orgId: input.orgId,
    clientId: input.clientId,
    eventType: outstanding
      ? PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_PAYMENT_OUTSTANDING
      : PLATFORM_EVENT_CLIENT_OPERATIONS_OBLIGATION_PAYMENT_ATTESTED,
    sourceEntityId: `${input.clientId}::${input.canonicalId}::payment`,
    periodKey,
    obligationType,
    payload: {
      obligation_id: input.obligationId,
      canonical_id: input.canonicalId,
      payment_classification: input.paymentClassification,
      provenance: 'user_attested',
      bank_verified: false,
    },
  });
}
