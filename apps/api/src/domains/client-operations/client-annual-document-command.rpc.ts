import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import {
  isSupabaseMissingRpcError,
  PUBLIC_DATABASE_ERROR_MESSAGE,
  type SupabaseErrorLike,
} from '../../shared/supabase-errors.js';
import { workEngineIntakeDedupKey } from '../work-engine/work-engine.event-intake.service.js';
import {
  annualReportPeriodKey,
  capitalDeclarationPeriodKey,
} from './client-operations-work-engine-bridge.js';
import {
  PLATFORM_EVENT_CLIENT_OPERATIONS_ANNUAL_REPORT_DOCUMENTS_MISSING,
  PLATFORM_EVENT_CLIENT_OPERATIONS_CAPITAL_DECLARATION_DOCUMENTS_MISSING,
} from '../../shared/platform-event-catalog.js';

export const APPLY_ANNUAL_DOCUMENT_COMMAND_ATOMIC_RPC = 'apply_annual_document_command_atomic';

export type AnnualTabScope = 'annual_report' | 'capital_declaration';

export type AnnualDocumentCommandMutation = {
  kind:
    | 'insert_document_row'
    | 'update_document_row'
    | 'delete_document_row'
    | 'insert_submission_row'
    | 'update_submission_row'
    | 'delete_submission_row'
    | 'update_profile'
    | 'bump_only';
  row_id?: string;
  row?: Record<string, unknown>;
  set?: Record<string, unknown>;
  require_custom?: boolean;
  require_existing_file?: boolean;
};

export type AnnualDocumentCommandAtomicResult = {
  applied: boolean;
  read_model_version: number;
  work_event_id: string | null;
  work_event_already_existed: boolean;
  work_event_inserted: boolean;
};

export function buildAnnualMissingDocumentsWorkEvent(params: {
  clientId: string;
  scope: AnnualTabScope;
}): Record<string, unknown> {
  const periodKey =
    params.scope === 'capital_declaration' ? capitalDeclarationPeriodKey() : annualReportPeriodKey();
  const eventType =
    params.scope === 'capital_declaration'
      ? PLATFORM_EVENT_CLIENT_OPERATIONS_CAPITAL_DECLARATION_DOCUMENTS_MISSING
      : PLATFORM_EVENT_CLIENT_OPERATIONS_ANNUAL_REPORT_DOCUMENTS_MISSING;
  const sourceEntityId = `${params.clientId}::${params.scope}::${periodKey}`;
  return {
    event_id: randomUUID(),
    event_type: eventType,
    period_key: periodKey,
    source_entity_id: sourceEntityId,
    source_entity_type: 'client_operations_material',
    source_module: 'client_operations',
    schema_version: 1,
    emitted_by_type: 'system',
    payload: { scope: params.scope, missing_material: true },
    idempotency_key: workEngineIntakeDedupKey(sourceEntityId, eventType, periodKey),
  };
}

function mapAnnualDocumentRpcError(error: SupabaseErrorLike): never {
  const message = error.message || 'Failed to apply annual document command';
  if (error.code === '42501' || /not an active member|file_asset not in organization/i.test(message)) {
    throw forbidden('Annual document write was rejected by tenant checks');
  }
  if (error.code === 'P0001' && /ANNUAL_DOCUMENT_VERSION_CONFLICT/i.test(message)) {
    throw conflict('הנתונים עודכנו; רענן ונסה שוב');
  }
  if (error.code === 'P0001' && /ANNUAL_DOCUMENT_TENANT_MISMATCH/i.test(message)) {
    throw forbidden('Client not found');
  }
  if (
    error.code === '22023' ||
    /invalid|required|not found|envelope/i.test(message)
  ) {
    throw badRequest(message);
  }
  throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'ANNUAL_DOCUMENT_COMMAND_FAILED');
}

export async function applyAnnualDocumentCommandAtomic(params: {
  organizationId: string;
  actorUserId: string;
  clientId: string;
  tabScope: AnnualTabScope;
  expectedVersion: number;
  mutation: AnnualDocumentCommandMutation;
  persistWorkEvent: boolean;
}): Promise<AnnualDocumentCommandAtomicResult> {
  const workEvent = params.persistWorkEvent
    ? buildAnnualMissingDocumentsWorkEvent({ clientId: params.clientId, scope: params.tabScope })
    : null;
  const { data, error } = await supabaseAdmin.rpc(APPLY_ANNUAL_DOCUMENT_COMMAND_ATOMIC_RPC, {
    p_organization_id: params.organizationId,
    p_actor_user_id: params.actorUserId,
    p_client_id: params.clientId,
    p_tab_scope: params.tabScope,
    p_expected_version: params.expectedVersion,
    p_mutation: params.mutation,
    p_work_event: workEvent,
  });
  if (isSupabaseMissingRpcError(error, APPLY_ANNUAL_DOCUMENT_COMMAND_ATOMIC_RPC)) {
    throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'ANNUAL_DOCUMENT_COMMAND_RPC_UNAVAILABLE');
  }
  if (error) mapAnnualDocumentRpcError(error);

  const row = (data ?? {}) as Record<string, unknown>;
  return {
    applied: row.applied === true,
    read_model_version: Number(row.read_model_version ?? params.expectedVersion),
    work_event_id: row.work_event_id == null ? null : String(row.work_event_id),
    work_event_already_existed: row.work_event_already_existed === true,
    work_event_inserted: row.work_event_inserted === true,
  };
}
