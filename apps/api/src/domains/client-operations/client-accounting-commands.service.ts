/**
 * Accounting workspace commands — reuse domain saves from client-accounting-tab.service + vehicle fleet, then full case.
 */
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import { getClientOperationsCase, type ClientOperationsCaseReadOptions } from './client-operations.service.js';
import { parseFeesPriceChartView } from './client-fees-tab.service.js';
import {
  addExpenseManagementCustomFieldApi,
  addIncomeCustomFieldApi,
  canEditBlock,
  removeExpenseManagementCustomFieldApi,
  removeIncomeCustomFieldApi,
  saveAccountingBlock,
} from './client-accounting-tab.service.js';
import {
  createVehicleFleetItem,
  deleteVehicleFleetItem,
  updateVehicleFleetItem,
} from './client-vehicle-fleet.service.js';
import {
  saveClientBusinessProfileSection,
  type ClientBusinessProfileSaveInput,
} from './client-business-profile.service.js';
import { clientOperationsStageTimer, logClientOperationsTiming } from './client-operations-command-timing.js';

export type AccountingCommandType =
  | 'save_accounting_income_block'
  | 'save_accounting_expense_management_block'
  | 'save_accounting_fixed_expenses_block'
  | 'save_accounting_vehicles_block'
  | 'save_accounting_business_profile'
  | 'add_expense_management_custom_field'
  | 'remove_expense_management_custom_field'
  | 'add_income_custom_field'
  | 'remove_income_custom_field'
  | 'create_vehicle_fleet_item'
  | 'update_vehicle_fleet_item'
  | 'delete_vehicle_fleet_item';

const BLOCK_SAVE_COMMANDS: Partial<Record<AccountingCommandType, 'income' | 'expense_management' | 'expenses' | 'vehicles'>> =
  {
    save_accounting_income_block: 'income',
    save_accounting_expense_management_block: 'expense_management',
    save_accounting_fixed_expenses_block: 'expenses',
    save_accounting_vehicles_block: 'vehicles',
  };

function parsePayload(body: { payload?: Record<string, unknown> }): Record<string, unknown> {
  const p = body.payload;
  return p && typeof p === 'object' && !Array.isArray(p) ? { ...p } : {};
}

function hasBusinessProfileEdit(ctx: RequestContext): boolean {
  const p = ctx.membership?.permissions ?? [];
  return p.includes('business_profile.edit') || p.includes('client_operations.edit');
}

function parseBusinessProfileCommandPayload(p: Record<string, unknown>): ClientBusinessProfileSaveInput {
  const ev = p.expected_version;
  const expected_version = typeof ev === 'number' && Number.isFinite(ev) ? ev : Number(ev);
  if (!Number.isFinite(expected_version)) throw badRequest('expected_version required');

  const strOrNull = (v: unknown): string | null => {
    if (v == null) return null;
    const s = String(v).trim();
    return s || null;
  };

  const peakRaw = p.peak_months;
  const peak_months = Array.isArray(peakRaw)
    ? peakRaw.map((x) => Number(x)).filter((n) => !Number.isNaN(n))
    : [];

  const modeRaw = p.business_operation_mode;
  const business_operation_mode =
    modeRaw == null || modeRaw === '' ? null : (modeRaw as ClientBusinessProfileSaveInput['business_operation_mode']);

  const custRaw = p.primary_customer_type;
  const primary_customer_type =
    custRaw == null || custRaw === '' ? null : (custRaw as ClientBusinessProfileSaveInput['primary_customer_type']);

  let has_business_vehicles: boolean | undefined;
  if (p.has_business_vehicles !== undefined) {
    has_business_vehicles = Boolean(p.has_business_vehicles);
  }

  return {
    expected_version,
    business_domain: strOrNull(p.business_domain),
    business_activity_description: strOrNull(p.business_activity_description),
    business_address: strOrNull(p.business_address),
    private_address: strOrNull(p.private_address),
    business_operation_mode,
    primary_customer_type,
    is_seasonal_business: Boolean(p.is_seasonal_business),
    peak_months,
    business_open_date: p.business_open_date == null || p.business_open_date === '' ? null : String(p.business_open_date),
    business_close_date:
      p.business_close_date == null || p.business_close_date === '' ? null : String(p.business_close_date),
    ...(has_business_vehicles !== undefined ? { has_business_vehicles } : {}),
  };
}

export async function executeAccountingCommand(
  ctx: RequestContext,
  clientId: string,
  body: {
    type?: string;
    payload?: Record<string, unknown>;
    fees_price_chart_view?: unknown;
  }
): Promise<Awaited<ReturnType<typeof getClientOperationsCase>>> {
  const t = String(body.type ?? '').trim() as AccountingCommandType;
  const payload = parsePayload(body);
  const feesPv = parseFeesPriceChartView(body.fees_price_chart_view);
  const opts: ClientOperationsCaseReadOptions = { feesPriceChartView: feesPv };
  const timer = clientOperationsStageTimer();
  try {
    const blockKey = BLOCK_SAVE_COMMANDS[t];
    if (blockKey) {
      await saveAccountingBlock(ctx, clientId, blockKey, payload, { rebuildTab: false });
    } else if (t === 'save_accounting_business_profile') {
      if (!hasBusinessProfileEdit(ctx)) throw forbidden('Insufficient permission');
      const saveBody = parseBusinessProfileCommandPayload(payload);
      const saveResult = await saveClientBusinessProfileSection(ctx, clientId, saveBody);
      if (!saveResult.ok) {
        if (saveResult.code === 'VERSION_CONFLICT') {
          throw conflict(saveResult.message_he, 'VERSION_CONFLICT');
        }
        throw new AppError(400, saveResult.message_he, 'VALIDATION_ERROR', {
          field_errors: saveResult.field_errors ?? [],
        });
      }
    } else if (t === 'add_expense_management_custom_field') {
      if (!canEditBlock(ctx, 'expense_management')) throw forbidden('Insufficient permission');
      await addExpenseManagementCustomFieldApi(ctx, clientId, payload);
    } else if (t === 'remove_expense_management_custom_field') {
      if (!canEditBlock(ctx, 'expense_management')) throw forbidden('Insufficient permission');
      const fieldId = String(payload.field_id ?? '').trim();
      if (!fieldId) throw badRequest('field_id required');
      await removeExpenseManagementCustomFieldApi(ctx, clientId, fieldId);
    } else if (t === 'add_income_custom_field') {
      if (!canEditBlock(ctx, 'income')) throw forbidden('Insufficient permission');
      await addIncomeCustomFieldApi(ctx, clientId, payload);
    } else if (t === 'remove_income_custom_field') {
      if (!canEditBlock(ctx, 'income')) throw forbidden('Insufficient permission');
      const fieldId = String(payload.field_id ?? '').trim();
      if (!fieldId) throw badRequest('field_id required');
      await removeIncomeCustomFieldApi(ctx, clientId, fieldId);
    } else if (t === 'create_vehicle_fleet_item') {
      if (!canEditBlock(ctx, 'vehicles')) throw forbidden('Insufficient permission');
      await createVehicleFleetItem(ctx, clientId, payload);
    } else if (t === 'update_vehicle_fleet_item') {
      if (!canEditBlock(ctx, 'vehicles')) throw forbidden('Insufficient permission');
      const vid = String(payload.vehicle_id ?? '').trim();
      if (!vid) throw badRequest('vehicle_id required');
      const { vehicle_id: _omit, ...rest } = payload;
      void _omit;
      await updateVehicleFleetItem(ctx, clientId, vid, rest as Record<string, unknown>);
    } else if (t === 'delete_vehicle_fleet_item') {
      if (!canEditBlock(ctx, 'vehicles')) throw forbidden('Insufficient permission');
      const vid = String(payload.vehicle_id ?? '').trim();
      if (!vid) throw badRequest('vehicle_id required');
      const { vehicle_id: _omit, ...rest } = payload;
      void _omit;
      await deleteVehicleFleetItem(ctx, clientId, vid, rest as Record<string, unknown>);
    } else {
      throw badRequest(`Unknown accounting command type: ${t || '(empty)'}`);
    }
    timer.mark('named_command');
    const out = await getClientOperationsCase(ctx, clientId, opts);
    timer.mark('refreshed_aggregate');
    logClientOperationsTiming({
      event: 'accounting_command',
      command: t,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: ctx.organizationId ?? null,
      result: 'success',
      http_status: 200,
    });
    return out;
  } catch (err) {
    logClientOperationsTiming({
      event: 'accounting_command',
      command: t,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: ctx.organizationId ?? null,
      result: 'failure',
      http_status:
        (err as { statusCode?: number; status?: number } | undefined)?.statusCode ??
        (err as { status?: number } | undefined)?.status ??
        500,
    });
    throw err;
  }
}
