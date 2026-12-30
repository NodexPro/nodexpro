/**
 * Tax tab write commands — each maps to a partial UpdateClientTaxSettingsBody, then updateClientTaxSettings (single domain entry).
 * Next evolution: finer validation per command; keep domain rules in client-tax-settings.service.ts only.
 */
import type { RequestContext } from '../../shared/context.js';
import { badRequest } from '../../shared/errors.js';
import {
  getClientOperationsCase,
  refreshClientOperationsRegistryAfterMutation,
  type ClientOperationsCaseReadOptions,
} from './client-operations.service.js';
import { parseFeesPriceChartView } from './client-fees-tab.service.js';
import {
  assertClientTaxSettingsBodyEnums,
  updateClientTaxSettings,
  type UpdateClientTaxSettingsBody,
} from './client-tax-settings.service.js';
import { recomputeClientObligationsAndTasks } from './client-obligations-tasks-core.service.js';
import {
  applyVatHandlingRegistrationCommand,
  vatHandlingForClientPeriod,
  loadVatHandlingRevisionsForClients,
} from './client-operations-vat-handling.service.js';
import {
  isForbiddenManualYesNotRelevant,
  isVatUiExternalFrequency,
  vatRegistrationNeedsHandlingRpc,
} from './client-operations-vat-handling.pure.js';
import { assertCanAccessClientFromContext } from './organization-client-access.js';
import { reconcileCurrentOpenPeriodApplicabilitySnapshotForClient } from './client-operations-operational-period.service.js';
import { clientOperationsStageTimer, logClientOperationsTiming } from './client-operations-command-timing.js';
import type { RegistryQueryInput } from './client-operations-registry-presentation.pure.js';
import { setClientOperationsDeductionFileInactiveFromCommand } from './client-operations-deduction-file-closure.service.js';
import {
  SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND,
  SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND,
} from './client-operations-deduction-file-closure.pure.js';

export type TaxTabCommandType =
  | 'update_tax_vat_registration'
  | 'update_tax_income_advances'
  | 'update_income_tax_file_number'
  | 'update_tax_income_deductions'
  | 'update_tax_national_insurance'
  | 'update_tax_vat_payment'
  | 'update_tax_income_tax_payment'
  | 'update_tax_notes'
  | 'set_income_tax_deductions_file_inactive'
  | 'set_national_insurance_deductions_file_inactive';

const ALLOW: Record<TaxTabCommandType, ReadonlyArray<keyof UpdateClientTaxSettingsBody>> = {
  update_tax_vat_registration: ['vat_type', 'vat_frequency', 'vat_due_type'],
  update_tax_income_advances: [
    'income_tax_advance_ui_selection',
    'income_tax_advance_enabled',
    'income_tax_advance_percent',
    'income_tax_advance_frequency',
    'income_tax_advance_handling',
  ],
  update_income_tax_file_number: ['income_tax_file_number'],
  update_tax_income_deductions: [
    'income_tax_deductions_ui_selection',
    'income_tax_deductions_enabled',
    'income_tax_deductions_file_number',
    'income_tax_deductions_frequency',
    'income_tax_deductions_handling',
  ],
  update_tax_national_insurance: ['national_insurance_type', 'national_insurance_monthly_amount'],
  update_tax_vat_payment: ['vat_payment_method', 'vat_other_payment_text', 'vat_card_holder_name', 'vat_credit_card'],
  update_tax_income_tax_payment: [
    'income_tax_payment_method',
    'income_tax_other_payment_text',
    'income_tax_card_holder_name',
    'income_tax_credit_card',
  ],
  update_tax_notes: ['notes'],
  set_income_tax_deductions_file_inactive: [],
  set_national_insurance_deductions_file_inactive: [],
};

function sliceCommandPayload(
  type: TaxTabCommandType,
  payload: Record<string, unknown> | null | undefined
): UpdateClientTaxSettingsBody {
  const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const keys = ALLOW[type];
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(p, k)) {
      out[k as string] = (p as Record<string, unknown>)[k as string];
    }
  }
  return out as UpdateClientTaxSettingsBody;
}

function parseRegistryQuery(raw: unknown): RegistryQueryInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const q = raw as Record<string, unknown>;
  const str = (k: string): string | null => {
    const v = q[k];
    if (typeof v !== 'string') return v == null ? null : null;
    const t = v.trim();
    return t ? t : null;
  };
  return {
    q: str('q'),
    sort_by: str('sort_by'),
    sort_dir: q.sort_dir === 'asc' || q.sort_dir === 'desc' ? q.sort_dir : null,
    operational_period_key: str('operational_period_key'),
    filter_operational_reporting: str('filter_operational_reporting'),
    filter_material: str('filter_material'),
    filter_payroll: str('filter_payroll'),
    filter_reporting_type: str('filter_reporting_type'),
    filter_business_type: str('filter_business_type'),
    filter_handler: str('filter_handler'),
    workspace_scope: str('workspace_scope'),
    workspace_subject_user_id: str('workspace_subject_user_id'),
    filter_reporting_kpi: str('filter_reporting_kpi'),
    annual_kpi_tax_year: str('annual_kpi_tax_year') ?? (typeof q.annual_kpi_tax_year === 'number' ? q.annual_kpi_tax_year : null),
  };
}

export async function executeTaxTabCommand(
  ctx: RequestContext,
  clientId: string,
  body: {
    type?: string;
    payload?: Record<string, unknown>;
    fees_price_chart_view?: unknown;
    registry_query?: unknown;
  }
): Promise<Awaited<ReturnType<typeof getClientOperationsCase>> & {
  client_operations_registry?: Awaited<ReturnType<typeof refreshClientOperationsRegistryAfterMutation>>;
}> {
  const t = String(body.type ?? '').trim();
  const allowed = new Set<string>(Object.keys(ALLOW));
  if (!t || !allowed.has(t)) {
    throw badRequest(`Unknown tax command type: ${t || '(empty)'}`);
  }
  const type = t as TaxTabCommandType;
  const timer = clientOperationsStageTimer();
  try {
  const registryQuery = parseRegistryQuery(body.registry_query);
  const selectedPeriodKey = registryQuery?.operational_period_key ?? null;
  if (
    type === SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND ||
    type === SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND
  ) {
    const payload = body.payload ?? {};
    const closurePeriodKey =
      selectedPeriodKey ??
      (typeof payload.operational_period_key === 'string' ? payload.operational_period_key : null);
    await setClientOperationsDeductionFileInactiveFromCommand(ctx, type, {
      ...payload,
      client_id: clientId,
      operational_period_key: closurePeriodKey,
      query: registryQuery,
    });
    timer.mark('deduction_file_closure');
    const feesPvClosed = parseFeesPriceChartView(body.fees_price_chart_view);
    const optsClosed: ClientOperationsCaseReadOptions = {
      feesPriceChartView: feesPvClosed,
      operationalPeriodKey: closurePeriodKey,
    };
    const [caseOutClosed, registryClosed] = await Promise.all([
      getClientOperationsCase(ctx, clientId, optsClosed),
      registryQuery
        ? refreshClientOperationsRegistryAfterMutation(ctx, registryQuery, { mutatedClientId: clientId })
        : Promise.resolve(undefined),
    ]);
    timer.mark('refreshed_aggregates');
    const outClosed = registryClosed
      ? { ...caseOutClosed, client_operations_registry: registryClosed }
      : caseOutClosed;
    logClientOperationsTiming({
      event: 'tax_tab_command',
      command: type,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: ctx.organizationId ?? null,
      result: 'success',
      http_status: 200,
    });
    return outClosed;
  }
  const partial = sliceCommandPayload(type, body.payload);
  if (
    type === 'update_tax_vat_registration' &&
    isForbiddenManualYesNotRelevant({
      vat_type: typeof partial.vat_type === 'string' ? partial.vat_type : null,
      vat_frequency: typeof partial.vat_frequency === 'string' ? partial.vat_frequency : null,
    })
  ) {
    throw badRequest('מע״מ = כן אינו מאפשר תדירות לא רלוונטי');
  }
  const payloadPeriod =
    typeof body.payload?.operational_period_key === 'string'
      ? body.payload.operational_period_key.trim()
      : '';
  const handlingPeriodKey = selectedPeriodKey ?? (payloadPeriod || null);
  if (type === 'update_tax_vat_registration') {
    const orgIdForHandling = ctx.organizationId;
    if (orgIdForHandling) {
      await assertCanAccessClientFromContext(ctx, clientId);
      const revisions = await loadVatHandlingRevisionsForClients(orgIdForHandling, [clientId]);
      const currentHandling = vatHandlingForClientPeriod(
        revisions,
        clientId,
        handlingPeriodKey ?? '',
      );
      if (
        vatRegistrationNeedsHandlingRpc({
          vatType: typeof partial.vat_type === 'string' ? partial.vat_type : null,
          uiFrequency: typeof partial.vat_frequency === 'string' ? partial.vat_frequency : null,
          selectedPeriodKey: handlingPeriodKey,
          currentHandling,
        })
      ) {
        if (!handlingPeriodKey) {
          throw badRequest('operational_period_key must be YYYY-MM');
        }
        await applyVatHandlingRegistrationCommand(ctx, clientId, {
          vat_type: typeof partial.vat_type === 'string' ? partial.vat_type : null,
          vat_frequency: typeof partial.vat_frequency === 'string' ? partial.vat_frequency : null,
          vat_due_type: typeof partial.vat_due_type === 'string' ? partial.vat_due_type : null,
          operational_period_key: handlingPeriodKey,
        });
        timer.mark('vat_handling_patch');
        const feesPvHandling = parseFeesPriceChartView(body.fees_price_chart_view);
        const optsHandling: ClientOperationsCaseReadOptions = {
          feesPriceChartView: feesPvHandling,
          operationalPeriodKey: handlingPeriodKey,
        };
        const [caseHandling, registryHandling] = await Promise.all([
          getClientOperationsCase(ctx, clientId, optsHandling),
          registryQuery
            ? refreshClientOperationsRegistryAfterMutation(ctx, registryQuery, {
                mutatedClientId: clientId,
              })
            : Promise.resolve(undefined),
        ]);
        timer.mark('refreshed_aggregates');
        const outHandling = registryHandling
          ? { ...caseHandling, client_operations_registry: registryHandling }
          : caseHandling;
        logClientOperationsTiming({
          event: 'tax_tab_command',
          command: type,
          duration_ms: timer.elapsedMs(),
          stage_timings: timer.timings(),
          organization_id: ctx.organizationId ?? null,
          result: 'success',
          http_status: 200,
        });
        return outHandling;
      }
    }
  }
  if (isVatUiExternalFrequency(typeof partial.vat_frequency === 'string' ? partial.vat_frequency : null)) {
    throw badRequest('operational_period_key must be YYYY-MM');
  }
  assertClientTaxSettingsBodyEnums(partial);
  const updated = await updateClientTaxSettings(ctx, clientId, partial, { skipReadback: true });
  timer.mark('update_tax_settings');
  const orgId = ctx.organizationId;
  const afterWrite: Array<Promise<unknown>> = [];
  if (updated.needs_period_reconcile && orgId) {
    afterWrite.push(
      reconcileCurrentOpenPeriodApplicabilitySnapshotForClient({
        organizationId: orgId,
        clientId,
        operationalPeriodKey: selectedPeriodKey,
      }),
    );
  }
  // Notes and payment-method writes do not change obligation identity — skip recompute.
  if (updated.obligation_identity_changed) {
    afterWrite.push(
      recomputeClientObligationsAndTasks(ctx, clientId, new Date(), selectedPeriodKey),
    );
  }
  if (afterWrite.length) await Promise.all(afterWrite);
  timer.mark('recompute_obligations');
  const feesPv = parseFeesPriceChartView(body.fees_price_chart_view);
  const opts: ClientOperationsCaseReadOptions = {
    feesPriceChartView: feesPv,
    operationalPeriodKey: selectedPeriodKey,
  };
  const [caseOut, registry] = await Promise.all([
    getClientOperationsCase(ctx, clientId, opts),
    registryQuery
      ? refreshClientOperationsRegistryAfterMutation(ctx, registryQuery, { mutatedClientId: clientId })
      : Promise.resolve(undefined),
  ]);
  timer.mark('refreshed_aggregates');
  const out = registry ? { ...caseOut, client_operations_registry: registry } : caseOut;
  logClientOperationsTiming({
    event: 'tax_tab_command',
    command: type,
    duration_ms: timer.elapsedMs(),
    stage_timings: timer.timings(),
    organization_id: ctx.organizationId ?? null,
    result: 'success',
    http_status: 200,
  });
  return out;
  } catch (err) {
    logClientOperationsTiming({
      event: 'tax_tab_command',
      command: type,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: ctx.organizationId ?? null,
      result: 'failure',
      http_status: (err as { statusCode?: number; status?: number } | undefined)?.statusCode
        ?? (err as { status?: number } | undefined)?.status
        ?? 500,
    });
    throw err;
  }
}
