import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { isCurrentAuthorizedClient } from './client-operations-authorized-client.js';
import {
  loadObligationsTabFactsRpc,
  loadTasksTabFactsRpc,
  peekCaseWorkspaceFacts,
} from './client-operations-tab-facts.rpc.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { AppError, badRequest, forbidden, serviceUnavailable } from '../../shared/errors.js';
import {
  isSupabaseMissingRpcError,
  PUBLIC_DATABASE_ERROR_MESSAGE,
} from '../../shared/supabase-errors.js';
import {
  isMissingItaPeriodFileRpc,
  isMissingVatPeriodFileRpc,
  itaPeriodFileRpcBusinessError,
  obligationWritePersisted,
  shouldFallbackItaPeriodFileToLegacyRpc,
  vatFilingCompensationPlan,
  vatPeriodFileRpcBusinessError,
} from './client-operations-filing-command.pure.js';
import { businessDayOfMonth, businessMonthKey, businessPreviousMonthKey, businessYmd } from '../../shared/business-time.js';
import {
  buildObligationFiledWorkEventEnvelope,
  emitObligationDocumentsMissingIfMapped,
  emitObligationFiledWorkEvent,
  emitObligationOfficeResponsibilityEndedWorkEvent,
  scheduleFiledWorkEventMapping,
} from './client-obligations-work-engine-bridge.js';
import {
  syncPayrollMaterialWorkEvent,
  syncVatMaterialWorkEvent,
} from './client-operations-work-engine-bridge.js';
import { resolveOfficialFilingDueDateIso } from './client-operations-reporting-due.service.js';
import { resolveIncomeTaxDeductionsOperationalReportingPeriodKey } from './client-operations-client-quick-profile.pure.js';
import {
  CO_UI,
  obligationCheckboxLabelKey,
  obligationColumnLabelKey,
} from './client-operations-ui-labels.pure.js';
import {
  incomeTaxAdvanceFilingPeriodIdentity,
  isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod,
  isOperationalPeriodKey,
  isVatPaturApplicableForOperationalPeriod,
  osekPaturDeclarationTaxYear,
  parseOperationalPeriodKey,
} from './client-operations-operational-period.pure.js';
import {
  incomeTaxDeductionsObligationCoversOperationalPeriod,
  incomeTaxDeductionsStatusPreservesFilingHistory,
  isIncomeTaxDeductionsExternalHandling,
} from './client-operations-income-tax-deductions-handling.pure.js';
import {
  shouldSkipNewOfficeWorkForPeriod,
  type OfficeInactivityInterval,
} from './client-operations-office-status.pure.js';
import {
  deductionFileClosedForPeriod,
  type DeductionFileClosureInterval,
  type DeductionFileKind,
} from './client-operations-deduction-file-closure.pure.js';
import { isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import {
  incomeTaxAdvanceObligationCoversOperationalPeriod,
  incomeTaxAdvanceStatusPreservesFilingHistory,
  isIncomeTaxAdvanceExternalHandling,
} from './client-operations-income-tax-advance-handling.pure.js';
import { officeResponsibleForReportingFamilyInPeriod } from './client-operations-office-responsibility.pure.js';
import {
  isFilingSubmittedStatus,
  resolveSelfEmployedNiHandlingMethod,
  resolveVatCalendarLookupPeriodKey,
  vatFilingPeriodIdentityForOperationalPeriod,
  vatObligationPeriodKeysForOperationalPeriod,
} from './client-operations-reporting-dashboard.pure.js';
import { canonicalVatFromBusinessType, isOsekPaturBusinessType } from './vat-divuach.js';
import {
  isoDateOnlyOrNull,
  shouldSkipVatOfficeWorkForHandling,
  type VatHandlingRevision,
} from './client-operations-vat-handling.pure.js';
import { canManuallyConfirmFiling } from './client-operations-filing-evidence.pure.js';
import {
  loadSelfEmployedNiMonthSettings,
  persistSelfEmployedNiMonthSetting,
} from './client-operations-self-employed-ni-month.service.js';

/**
 * שכר column — unified payroll process status (Asia/Jerusalem payroll_period_key = previous month).
 * Fixed contract:
 * 1) PayrollProcessStatus is the single enum for שכר cell + modal status_label.
 * 2) mark_payroll_period_not_relevant: not_relevant=true and all other flags false.
 * 3) sent_to_employer=true requires salary_data_received=true; no_salaries=true forces salary_data_received & sent_to_employer false;
 *    clearing salary_data_received clears sent_to_employer.
 * 4) All period keys / month arithmetic use Asia/Jerusalem (business-time helpers).
 * 5) טופס 102/100 on payroll profile auto-sync to client_ni_deductions_period for the same payroll_period_key.
 */
export type PayrollProcessStatus =
  | 'payroll_not_relevant'
  | 'payroll_no_salaries'
  | 'payroll_ok'
  | 'payroll_ready_to_process'
  | 'payroll_missing_data';

type VatState =
  | 'not_relevant'
  | 'waiting_for_material'
  | 'waiting_client_response'
  | 'missing_data'
  | 'ready_to_report'
  | 'reported'
  | 'reported_late'
  | 'pending_payment_confirmation'
  | 'reported_and_paid'
  | 'not_reported';

type PayrollState =
  | 'not_relevant'
  | 'waiting_for_salary_data'
  | 'waiting_client_response'
  | 'missing_data'
  | 'ready_to_process'
  | 'reported'
  | 'reported_late'
  | 'not_reported';

type IncomeAdvancesState =
  | 'not_relevant'
  | 'waiting_for_income_data'
  | 'waiting_client_response'
  | 'missing_data'
  | 'ready_to_report'
  | 'reported'
  | 'reported_late'
  | 'pending_payment_confirmation'
  | 'reported_and_paid'
  | 'not_reported';

type NationalInsuranceSelfEmployedState = 'not_relevant' | 'not_paid' | 'paid_on_time' | 'paid_late';

/**
 * Two different columns — do not mix:
 * · ביטוח לאומי (עצמאי): client_obligations national_insurance_self_employed_payment; modal “תשלום לביטוח לאומי” → שולם = mark_ni_paid. Column label שולם when paid_on_time / paid_late; timing text in period_summary.
 * · ביטוח לאומי ניכויים: client_ni_deductions_period; modals / set_ni_deductions_* / mark_ni_deductions_* only.
 *
 * NI deductions (ניכויים) — policy:
 * 1) client_ni_deductions_period.paid → column שולם; day 15 vs all_completed_at for internal state; סיכום נוכחית + במועד / עם איחור.
 * 2) Auto reminder modal: days 11–15 every visit; 16–31 once per business day (touch_ni_deductions_auto_reminder_shown).
 * 3) payroll_ready gates the flow unless row.paid (then column still שולם from DB truth).
 * 4) mark_ni_deductions_reported_and_paid / paid step requires sent_to_employer + 102 + 100.
 */
export type NiDeductionsState =
  | 'not_relevant'
  | 'not_started'
  | 'in_progress'
  | 'ready'
  | 'paid_on_time'
  | 'paid_late'
  | 'not_paid';

/** מס הכנסה ניכויים — aggregate-only cell states (not client_obligations enum). */
export type IncomeTaxDeductionsAggregateState =
  | 'itd_not_required'
  | 'itd_blocked'
  | 'itd_paid'
  | 'itd_reported'
  | 'itd_not_started'
  | 'itd_not_relevant';

type NiDeductionsPeriodRow = {
  reported_102: boolean;
  reported_100: boolean;
  paid: boolean;
  /** User-marked "משכורות בטיפול"; cleared when all NI-deductions steps complete. */
  payroll_in_progress: boolean;
  reminder_suppressed: boolean;
  not_relevant: boolean;
  auto_reminder_last_shown_at: string | null;
  all_completed_at: string | null;
};

type PayrollPeriodStateRow = {
  salary_data_received: boolean;
  sent_to_employer: boolean;
  no_salaries_this_month: boolean;
  not_relevant: boolean;
};

type ObligationStatus = VatState | PayrollState | IncomeAdvancesState | NationalInsuranceSelfEmployedState;

type PriorityLevel = 'high' | 'medium' | 'low';
type PriorityCode = 'high_today' | 'warning' | 'ok';

type ClientObligationsTabResponse = {
  tab_key: 'client_obligations';
  read_model_version: number;
  summary: { overdue_count: number; due_today_count: number; due_soon_count: number };
  period_labels: {
    payroll_salary_period: { period_key: string; display_he: string };
    vat_reporting_period: { period_key: string; display_he: string };
  };
  payroll_ready_for_ni_deductions: boolean;
  payroll_manual_modal: null | {
    modal_key: 'payroll_manual_modal';
    title_he: string;
    title_key?: string;
    payroll_period_key: string;
    payroll_period_display_he: string;
    status_label_he: string;
    status_label_key?: string;
    checkboxes: Array<{
      key: 'salary_data_received' | 'sent_to_employer' | 'no_salaries_this_month';
      label_he: string;
      label_key?: string;
      is_checked: boolean;
      interaction: { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> };
    }>;
    actions: Array<{
      action_key: string;
      action_label_he: string;
      action_label_key?: string;
      interaction:
        | { type: 'close_modal' }
        | { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> };
    }>;
  };
  ni_auto_reminder_modal: null | {
    is_visible: boolean;
    title_he: string;
    title_key?: string;
    message_he: string;
    message_key?: string;
    monthly_amount: number | null;
    monthly_amount_display_he: string;
    standing_order_checkbox: {
      is_visible: boolean;
      is_checked: boolean;
      interaction: {
        type: 'command';
        action_key: string;
        command_type: ClientObligationsCommandBody['type'];
        payload: Record<string, unknown>;
      };
    };
    actions: Array<{
      action_key: string;
      action_label_he: string;
      action_label_key?: string;
      interaction:
        | { type: 'command'; action_key: string; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> }
        | { type: 'open_module'; action_key: string; payload?: Record<string, unknown> };
    }>;
  };
  ni_manual_modal: null | {
    title_he: string;
    title_key?: string;
    status_label_he: string;
    status_label_key?: string;
    monthly_amount: number | null;
    monthly_amount_display_he: string;
    standing_order_checkbox: {
      is_visible: boolean;
      is_checked: boolean;
      interaction: {
        type: 'command';
        action_key: string;
        command_type: ClientObligationsCommandBody['type'];
        payload: Record<string, unknown>;
      };
    };
    actions: Array<{
      action_key: string;
      action_label_he: string;
      action_label_key?: string;
      interaction:
        | { type: 'command'; action_key: string; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> }
        | { type: 'open_module'; action_key: string; payload?: Record<string, unknown> };
    }>;
  };
  ni_deductions_auto_reminder_modal: null | {
    is_visible: boolean;
    modal_key: 'ni_deductions_auto_reminder_modal';
    title_he: string;
    title_key?: string;
    message_he: string;
    message_key?: string;
    period_key: string;
    checkboxes: Array<{
      key: 'sent_to_employer' | 'reported_102' | 'reported_100' | 'paid';
      label_he: string;
      label_key?: string;
      is_checked: boolean;
      interaction:
        | { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> }
        | { type: 'open_modal'; modal_key: 'payroll_manual_modal' };
    }>;
    suppress_checkbox: {
      is_visible: boolean;
      is_checked: boolean;
      interaction: { type: 'command'; command_type: 'set_ni_deductions_reminder_suppressed'; payload: Record<string, unknown> };
    };
    actions: Array<{
      action_key: string;
      action_label_he: string;
      action_label_key?: string;
      interaction: { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> };
    }>;
  };
  ni_deductions_manual_modal: null | {
    modal_key: 'ni_deductions_manual_modal';
    title_he: string;
    title_key?: string;
    message_he: string;
    message_key?: string;
    period_key: string;
    status_label_he: string;
    status_label_key?: string;
    checkboxes: Array<{
      key: 'sent_to_employer' | 'reported_102' | 'reported_100' | 'paid';
      label_he: string;
      label_key?: string;
      is_checked: boolean;
      interaction:
        | { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> }
        | { type: 'open_modal'; modal_key: 'payroll_manual_modal' };
    }>;
    actions: Array<{
      action_key: string;
      action_label_he: string;
      action_label_key?: string;
      interaction: { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> };
    }>;
  };
  table: {
    columns: Array<{
      key: string;
      label_he: string;
      label_key?: string;
      kind: 'date' | 'status' | 'action' | 'text' | 'multi_checkbox';
      order: number;
    }>;
    rows: Array<{
      row_key: string;
      period_key: string;
      period_display_he: string;
      cells: Array<{
        column_key: string;
        kind: 'date' | 'status' | 'action' | 'text' | 'multi_checkbox';
        display_value: string;
        display_value_key?: string;
        status_code?: ObligationStatus | NiDeductionsState | PayrollProcessStatus | IncomeTaxDeductionsAggregateState;
        status_label_he?: string;
        status_label_key?: string;
        status_tone?: 'critical' | 'warning' | 'ok' | 'blocked' | 'neutral';
        icon_key?: string;
        action_label_he?: string | null;
        action_label_key?: string | null;
        priority_code?: PriorityCode;
        interaction?: {
          type: 'command' | 'open_module' | 'open_modal' | 'none';
          action_key?: string;
          modal_key?:
            | 'ni_manual_modal'
            | 'ni_deductions_manual_modal'
            | 'payroll_manual_modal'
            | 'income_tax_deductions_manual_modal';
          command_type?: ClientObligationsCommandBody['type'];
          payload?: Record<string, unknown>;
        };
        available_actions?: Array<{
          action_key: string;
          action_label_he: string;
          action_label_key?: string;
          interaction: {
            type: 'command' | 'open_module' | 'open_modal' | 'none';
            action_key?: string;
            modal_key?:
              | 'ni_manual_modal'
              | 'ni_deductions_manual_modal'
              | 'payroll_manual_modal'
              | 'income_tax_deductions_manual_modal';
            command_type?: ClientObligationsCommandBody['type'];
            payload?: Record<string, unknown>;
          };
        }>;
        checkboxes?: Array<{
          key: 'vat' | 'income_advances' | 'payroll';
          label_he: string;
          label_key?: string;
          is_active: boolean;
          is_checked: boolean;
          show_request_icon?: boolean;
          request_priority?: 'info' | 'warning' | 'critical';
          request_stage_code?: 'day_1' | 'day_4' | 'day_8' | 'day_10_plus';
          request_text_he?: string;
          request_interaction?: {
            type: 'command' | 'open_module' | 'none';
            action_key?: string;
            command_type?: ClientObligationsCommandBody['type'];
            payload?: Record<string, unknown>;
          };
          interaction?: {
            type: 'command' | 'open_module' | 'none';
            action_key?: string;
            command_type?: ClientObligationsCommandBody['type'];
            payload?: Record<string, unknown>;
          };
          available_actions?: Array<{
            action_key: string;
            action_label_he: string;
            action_label_key?: string;
            interaction: {
              type: 'command' | 'open_module' | 'open_modal' | 'none';
              action_key?: string;
              modal_key?:
                | 'ni_manual_modal'
                | 'ni_deductions_manual_modal'
                | 'payroll_manual_modal'
                | 'income_tax_deductions_manual_modal';
              command_type?: ClientObligationsCommandBody['type'];
              payload?: Record<string, unknown>;
            };
          }>;
        }>;
      }>;
    }>;
  };
  income_tax_deductions_manual_modal: null | {
    modal_key: 'income_tax_deductions_manual_modal';
    title_he: string;
    title_key?: string;
    message_he: string;
    message_key?: string;
    message_vars?: Record<string, string>;
    period_key: string;
    period_label_he: string;
    status_label_he: string;
    status_label_key?: string;
    actions: Array<{
      action_key: string;
      action_label_he: string;
      action_label_key?: string;
      interaction: { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> };
    }>;
  };
  obligations: Array<{
    obligation_id: string;
    obligation_type: string;
    period_key: string;
    period_display_he: string;
    due_date: string;
    due_date_display_he: string;
    status_code: ObligationStatus;
    status_label_he: string;
    blocking_reason_he: string | null;
    related_module: string;
    priority_score: number;
    priority_level: PriorityLevel;
    suggested_actions: Array<{ action_key: string; label_he: string; label_key?: string }>;
    can_mark_reported: boolean;
    can_mark_reported_and_paid: boolean;
    can_mark_not_reported: boolean;
  }>;
  period_summary: Array<{
    period_key: string;
    period_label_key?: string;
    period_label_vars?: Record<string, string>;
    status_label_he: string;
    status_label_key?: string;
  }>;
  annual_report_summary: {
    period_display_he: string;
    due_date_display_he: string;
    status_code: ObligationStatus;
    status_label_he: string;
    status_label_key?: string;
    status_tone: 'critical' | 'warning' | 'ok' | 'blocked' | 'neutral';
    icon_key: string;
  } | null;
  labels: { tab_title_he: string; tab_title_key?: string };
};

type ClientTasksTabResponse = {
  tab_key: 'client_tasks';
  read_model_version: number;
  summary: { high: number; medium: number; low: number };
  tasks: Array<{
    task_id: string;
    title_he: string;
    description_he: string | null;
    client_display_name: string | null;
    priority_level: PriorityLevel;
    priority_score: number;
    task_type: string;
    status: string;
    suggested_action: { action_key: string; label_he: string } | null;
    due_at: string | null;
    due_display_he: string | null;
  }>;
  labels: { tab_title_he: string };
};

export type ClientObligationsCommandBody = {
  type:
    | 'mark_obligation_reported'
    | 'mark_obligation_reported_and_paid'
    | 'mark_obligation_not_reported'
    | 'notify_client_payment_amount'
    | 'send_docflow_request'
    | 'approve_docflow_reminder_send'
    | 'dismiss_docflow_reminder'
    | 'mark_material_received'
    | 'mark_salary_data_received'
    | 'mark_income_data_received'
    | 'mark_material_not_relevant'
    | 'mark_salary_data_not_relevant'
    | 'mark_income_data_not_relevant'
    | 'mark_material_received_not_relevant'
    | 'mark_salary_data_received_not_relevant'
    | 'mark_income_data_received_not_relevant'
    | 'mark_ni_paid'
    | 'mark_ni_not_paid'
    | 'mark_ni_not_relevant'
    | 'set_ni_standing_order'
    | 'update_ni_payment_amount'
    | 'set_ni_deductions_reminder_suppressed'
    | 'set_ni_deductions_step'
    | 'mark_ni_deductions_payroll_in_progress'
    | 'mark_ni_deductions_reported_and_paid'
    | 'mark_ni_deductions_not_relevant'
    | 'touch_ni_deductions_auto_reminder_shown'
    | 'set_payroll_period_salary_data_received'
    | 'set_payroll_period_sent_to_employer'
    | 'set_payroll_period_no_salaries'
    | 'mark_payroll_period_not_relevant'
    | 'mark_income_tax_deductions_reported'
    | 'mark_income_tax_deductions_paid'
    | 'mark_income_tax_deductions_not_relevant'
    | 'recompute_obligations';
  payload?: Record<string, unknown>;
};

export type ClientTasksCommandBody = {
  type: 'resolve_task' | 'snooze_task' | 'reopen_task';
  payload?: Record<string, unknown>;
};

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  return orgId;
}

async function ensureClientInOrg(orgId: string, clientId: string): Promise<void> {
  if (isCurrentAuthorizedClient(orgId, clientId)) return;
  const { data } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  if (!data) throw forbidden('Client not found');
}

function fmtDateHe(dateLike: string | null): string | null {
  if (!dateLike) return null;
  const d = new Date(`${dateLike}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('he-IL');
}

function ymd(d: Date): string {
  return businessYmd(d);
}

function monthKey(d: Date): string {
  return businessMonthKey(d);
}

function periodKeyToDisplayHe(periodKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!m) return periodKey;
  return `${m[2]}/${m[1]}`;
}

function incomeTaxDeductionsPeriodDisplayHe(periodKey: string): string {
  const parts = periodKey.split('_');
  if (parts.length === 2 && /^\d{4}-\d{2}$/.test(parts[0]) && /^\d{4}-\d{2}$/.test(parts[1])) {
    return `${periodKeyToDisplayHe(parts[0])}–${periodKeyToDisplayHe(parts[1])}`;
  }
  return periodKeyToDisplayHe(periodKey);
}

type IncomeTaxDeductionsFrequency = 'monthly' | 'bi_monthly' | 'semi_annual';

type IncomeTaxDeductionsRequirement = {
  is_required: boolean;
  due_date: string;
  period_key: string;
  period_label: string;
};

type IncomeTaxDeductionsPeriodRow = {
  reported: boolean;
  paid: boolean;
  not_relevant: boolean;
};

function normalizeIncomeTaxDeductionsFrequency(raw: string | null | undefined): IncomeTaxDeductionsFrequency | null {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  if (!s) return null;
  if (s === 'monthly' || s === 'חד_חודשי') return 'monthly';
  if (s === 'bi_monthly' || s === 'דו_חודשי') return 'bi_monthly';
  if (s === 'semi_annual' || s === 'חצי_שנתי') return 'semi_annual';
  return null;
}

function joinIncomeTaxDeductionsPeriodKey(a: string, b: string): string {
  return a <= b ? `${a}_${b}` : `${b}_${a}`;
}

/**
 * Leftover / command period identity for ניכויים.
 * Applicability is the completed operational tab (previous Jerusalem month) via
 * `isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod`. Legal due dates
 * are filled from Country Pack by callers — the 15th here is display fallback only.
 */
function resolveIncomeTaxDeductionsRequirement(now: Date, frequency: IncomeTaxDeductionsFrequency): IncomeTaxDeductionsRequirement {
  const curMonthKey = businessMonthKey(now);
  const prevKey = businessPreviousMonthKey(now);
  const dueFallback = `${curMonthKey}-15`;

  if (frequency === 'monthly') {
    return {
      is_required: true,
      due_date: dueFallback,
      period_key: prevKey,
      period_label: periodKeyToDisplayHe(prevKey),
    };
  }

  if (!isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod(frequency, prevKey)) {
    return { is_required: false, due_date: '', period_key: '', period_label: '' };
  }

  const parts = parseOperationalPeriodKey(prevKey);
  if (!parts) {
    return { is_required: false, due_date: '', period_key: '', period_label: '' };
  }

  if (frequency === 'bi_monthly') {
    const m2 = parts.month;
    const y2 = parts.year;
    const m1 = m2 === 1 ? 12 : m2 - 1;
    const y1 = m2 === 1 ? y2 - 1 : y2;
    const pk1 = `${y1}-${String(m1).padStart(2, '0')}`;
    const pk2 = `${y2}-${String(m2).padStart(2, '0')}`;
    const period_key = joinIncomeTaxDeductionsPeriodKey(pk1, pk2);
    const period_label = `${periodKeyToDisplayHe(pk1)}–${periodKeyToDisplayHe(pk2)}`;
    return { is_required: true, due_date: dueFallback, period_key, period_label };
  }

  if (parts.month === 6) {
    const pk1 = `${parts.year}-01`;
    const pk2 = `${parts.year}-06`;
    const period_key = joinIncomeTaxDeductionsPeriodKey(pk1, pk2);
    const period_label = `${periodKeyToDisplayHe(pk1)}–${periodKeyToDisplayHe(pk2)}`;
    return { is_required: true, due_date: dueFallback, period_key, period_label };
  }
  if (parts.month === 12) {
    const pk1 = `${parts.year}-07`;
    const pk2 = `${parts.year}-12`;
    const period_key = joinIncomeTaxDeductionsPeriodKey(pk1, pk2);
    const period_label = `${periodKeyToDisplayHe(pk1)}–${periodKeyToDisplayHe(pk2)}`;
    return { is_required: true, due_date: dueFallback, period_key, period_label };
  }
  return { is_required: false, due_date: '', period_key: '', period_label: '' };
}

function defaultIncomeTaxDeductionsPeriodRow(): IncomeTaxDeductionsPeriodRow {
  return { reported: false, paid: false, not_relevant: false };
}

function incomeTaxDeductionsRowFromDb(r: Record<string, unknown> | null): IncomeTaxDeductionsPeriodRow {
  if (!r) return defaultIncomeTaxDeductionsPeriodRow();
  return {
    reported: Boolean(r.reported),
    paid: Boolean(r.paid),
    not_relevant: Boolean(r.not_relevant),
  };
}

async function fetchIncomeTaxDeductionsPeriodRow(
  orgId: string,
  clientId: string,
  periodKey: string
): Promise<IncomeTaxDeductionsPeriodRow & { id?: string }> {
  const { data, error } = await supabaseAdmin
    .from('client_income_tax_deductions_period')
    .select('*')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('period_key', periodKey)
    .maybeSingle();
  if (error) throw new AppError(500, error.message ?? 'client_income_tax_deductions_period read failed', 'SUPABASE_ERROR');
  const base = incomeTaxDeductionsRowFromDb((data ?? null) as Record<string, unknown> | null);
  return data ? { ...base, id: String((data as Record<string, unknown>).id) } : base;
}

async function persistIncomeTaxDeductionsRow(
  orgId: string,
  clientId: string,
  periodKey: string,
  next: IncomeTaxDeductionsPeriodRow,
  nowIso: string
): Promise<void> {
  const { error } = await supabaseAdmin.from('client_income_tax_deductions_period').upsert(
    {
      organization_id: orgId,
      client_id: clientId,
      period_key: periodKey,
      reported: next.reported,
      paid: next.paid,
      not_relevant: next.not_relevant,
      updated_at: nowIso,
    },
    { onConflict: 'organization_id,client_id,period_key' }
  );
  if (error) throw new AppError(500, error.message ?? 'client_income_tax_deductions_period upsert failed', 'SUPABASE_ERROR');
}

function resolveIncomeTaxDeductionsCell(args: {
  requirement: IncomeTaxDeductionsRequirement;
  payrollReady: boolean;
  row: IncomeTaxDeductionsPeriodRow;
}): {
  state: IncomeTaxDeductionsAggregateState;
  display_value: string;
  status_label_he: string;
  status_label_key: string;
  status_tone: 'critical' | 'warning' | 'ok' | 'blocked' | 'neutral';
  icon_key: string;
} {
  const { requirement, payrollReady, row } = args;
  if (!requirement.is_required) {
    return {
      state: 'itd_not_required',
      display_value: 'לא נדרש',
      status_label_he: 'לא נדרש',
      status_label_key: CO_UI.obligations.notRequired,
      status_tone: 'neutral',
      icon_key: 'gray_dot',
    };
  }
  if (row.not_relevant) {
    return {
      state: 'itd_not_relevant',
      display_value: 'לא רלוונטי',
      status_label_he: 'לא רלוונטי',
      status_label_key: CO_UI.obligations.notRelevant,
      status_tone: 'neutral',
      icon_key: 'gray_dot',
    };
  }
  if (!payrollReady) {
    return {
      state: 'itd_blocked',
      display_value: 'חסום',
      status_label_he: 'חסום',
      status_label_key: CO_UI.obligations.blocked,
      status_tone: 'blocked',
      icon_key: 'black_dot',
    };
  }
  if (row.paid) {
    return {
      state: 'itd_paid',
      display_value: 'שולם',
      status_label_he: 'שולם',
      status_label_key: CO_UI.obligations.paid,
      status_tone: 'ok',
      icon_key: 'green_dot',
    };
  }
  if (row.reported) {
    return {
      state: 'itd_reported',
      display_value: 'דווח',
      status_label_he: 'דווח',
      status_label_key: CO_UI.obligations.reported,
      status_tone: 'warning',
      icon_key: 'yellow_dot',
    };
  }
  return {
    state: 'itd_not_started',
    display_value: 'לא התחיל',
    status_label_he: 'לא התחיל',
    status_label_key: CO_UI.obligations.notStarted,
    status_tone: 'blocked',
    icon_key: 'black_dot',
  };
}

function buildIncomeTaxDeductionsManualModal(
  req: IncomeTaxDeductionsRequirement,
  row: IncomeTaxDeductionsPeriodRow,
  cell: ReturnType<typeof resolveIncomeTaxDeductionsCell>,
  payrollReady: boolean
): NonNullable<ClientObligationsTabResponse['income_tax_deductions_manual_modal']> {
  const p = { period_key: req.period_key };
  const actions: NonNullable<ClientObligationsTabResponse['income_tax_deductions_manual_modal']>['actions'] = [];
  if (payrollReady && !row.not_relevant && cell.state !== 'itd_blocked' && cell.state !== 'itd_not_required') {
    if (!row.reported && !row.paid) {
      actions.push({
        action_key: 'mark_reported',
        action_label_he: 'סמן דווח',
        action_label_key: CO_UI.obligations.markReported,
        interaction: { type: 'command', command_type: 'mark_income_tax_deductions_reported', payload: p },
      });
    }
    if (!row.paid) {
      actions.push({
        action_key: 'mark_paid',
        action_label_he: 'שולם',
        action_label_key: CO_UI.obligations.paid,
        interaction: { type: 'command', command_type: 'mark_income_tax_deductions_paid', payload: p },
      });
    }
    actions.push({
      action_key: 'mark_not_relevant',
      action_label_he: 'לא רלוונטי',
      action_label_key: CO_UI.obligations.notRelevant,
      interaction: { type: 'command', command_type: 'mark_income_tax_deductions_not_relevant', payload: p },
    });
  }
  let message_he = `תקופת דיווח: ${req.period_label}. יעד: ${fmtDateHe(req.due_date) ?? req.due_date}.`;
  let message_key: string = CO_UI.obligations.itdReportingPeriod;
  if (cell.state === 'itd_blocked') {
    message_he = 'נדרש להשלים את מצב השכר (תקין או אין משכורות החודש) לפני דיווח ניכויים.';
    message_key = CO_UI.obligations.itdBlockedUntilPayroll;
  }
  if (cell.state === 'itd_not_required') {
    message_he = 'לפי התדירות — לא נדרש דיווח החודש.';
    message_key = CO_UI.obligations.itdNotRequiredThisMonth;
  }
  return {
    modal_key: 'income_tax_deductions_manual_modal',
    title_he: 'מס הכנסה ניכויים',
    title_key: CO_UI.obligations.incomeTaxDeductionsTitle,
    message_he,
    message_key,
    message_vars: { period: req.period_label, due: fmtDateHe(req.due_date) ?? req.due_date },
    period_key: req.period_key,
    period_label_he: req.period_label,
    status_label_he: cell.status_label_he,
    status_label_key: cell.status_label_key,
    actions,
  };
}

async function loadIncomeTaxDeductionsCommandContext(
  orgId: string,
  clientId: string,
  commandNow: Date,
  periodKey: string
): Promise<{ freq: IncomeTaxDeductionsFrequency; req: IncomeTaxDeductionsRequirement }> {
  const { data: taxRow, error } = await supabaseAdmin
    .from('client_tax_settings')
    .select('income_tax_deductions_enabled,income_tax_deductions_file_number,income_tax_deductions_frequency,income_tax_deductions_handling')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  if (error) throw new AppError(500, error.message ?? 'client_tax_settings read failed', 'SUPABASE_ERROR');
  const t = (taxRow ?? null) as Record<string, unknown> | null;
  if (!Boolean(t?.income_tax_deductions_enabled)) throw badRequest('מס הכנסה ניכויים לא מופעל');
  if (!String(t?.income_tax_deductions_file_number ?? '').trim()) throw badRequest('חסר מספר תיק ניכויים');
  if (isIncomeTaxDeductionsExternalHandling(String(t?.income_tax_deductions_handling ?? ''))) {
    throw badRequest('מס הכנסה ניכויים בטיפול חיצוני');
  }
  const freq = normalizeIncomeTaxDeductionsFrequency(String(t?.income_tax_deductions_frequency ?? ''));
  if (!freq) throw badRequest('חסרה תדירות דיווח ניכויים');
  const req = resolveIncomeTaxDeductionsRequirement(commandNow, freq);
  if (!req.is_required) throw badRequest('דיווח ניכויים לא נדרש לתקופה זו');
  if (periodKey !== req.period_key) throw badRequest('period_key mismatch');
  return { freq, req };
}

async function patchIncomeTaxDeductionsComputedStatuses(
  orgId: string,
  clientId: string,
  now: Date,
  relevant: RelevantObligationInput[]
): Promise<RelevantObligationInput[]> {
  if (!relevant.some((r) => r.obligation_type === 'income_tax_deductions')) return relevant;
  const { data: taxRow, error: taxErr } = await supabaseAdmin
    .from('client_tax_settings')
    .select('income_tax_deductions_enabled,income_tax_deductions_file_number,income_tax_deductions_frequency,income_tax_deductions_handling')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  if (taxErr) throw new AppError(500, taxErr.message ?? 'client_tax_settings read failed', 'SUPABASE_ERROR');
  const t = (taxRow ?? null) as Record<string, unknown> | null;
  const freq = normalizeIncomeTaxDeductionsFrequency(String(t?.income_tax_deductions_frequency ?? ''));
  if (
    isIncomeTaxDeductionsExternalHandling(String(t?.income_tax_deductions_handling ?? '')) ||
    !freq ||
    !Boolean(t?.income_tax_deductions_enabled) ||
    !String(t?.income_tax_deductions_file_number ?? '').trim()
  ) {
    return relevant;
  }
  const mm = businessPreviousMonthKey(now);
  const payrollSt = await fetchPayrollPeriodState(orgId, clientId, mm);
  const payrollReady = isPayrollReadyForNiDeductionsFlow(computePayrollProcessStatus(payrollSt));
  const { data: itdRows, error: itdErr } = await supabaseAdmin
    .from('client_income_tax_deductions_period')
    .select('period_key,reported,paid,not_relevant')
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  if (itdErr) throw new AppError(500, itdErr.message ?? 'client_income_tax_deductions_period read failed', 'SUPABASE_ERROR');
  const byKey = new Map<string, IncomeTaxDeductionsPeriodRow>();
  for (const r of (itdRows ?? []) as Array<Record<string, unknown>>) {
    byKey.set(String(r.period_key), incomeTaxDeductionsRowFromDb(r));
  }
  return relevant.map((rel) => {
    if (rel.obligation_type !== 'income_tax_deductions') return rel;
    const req = resolveIncomeTaxDeductionsRequirement(now, freq);
    if (!req.is_required || rel.period_key !== req.period_key) return rel;
    const row = byKey.get(rel.period_key) ?? defaultIncomeTaxDeductionsPeriodRow();
    let st: ObligationStatus = 'ready_to_process';
    if (!payrollReady) st = 'waiting_for_salary_data';
    else if (row.not_relevant) st = 'not_relevant';
    else if (row.paid) st = 'paid_on_time';
    else if (row.reported) st = 'reported';
    else st = 'ready_to_process';
    return { ...rel, computed_status: st };
  });
}

function defaultPayrollPeriodStateRow(): PayrollPeriodStateRow {
  return {
    salary_data_received: false,
    sent_to_employer: false,
    no_salaries_this_month: false,
    not_relevant: false,
  };
}

function payrollPeriodStateFromDb(r: Record<string, unknown> | null): PayrollPeriodStateRow {
  if (!r) return defaultPayrollPeriodStateRow();
  return {
    salary_data_received: Boolean(r.salary_data_received),
    sent_to_employer: Boolean(r.sent_to_employer),
    no_salaries_this_month: Boolean(r.no_salaries_this_month),
    not_relevant: Boolean(r.not_relevant),
  };
}

function computePayrollProcessStatus(row: PayrollPeriodStateRow): PayrollProcessStatus {
  if (row.not_relevant) return 'payroll_not_relevant';
  if (row.no_salaries_this_month) return 'payroll_no_salaries';
  if (row.sent_to_employer) return 'payroll_ok';
  if (row.salary_data_received) return 'payroll_ready_to_process';
  return 'payroll_missing_data';
}

function payrollProcessPresentation(s: PayrollProcessStatus): {
  display_value: string;
  status_label_he: string;
  status_label_key: string;
  status_tone: 'critical' | 'warning' | 'ok' | 'blocked' | 'neutral';
  icon_key: string;
} {
  switch (s) {
    case 'payroll_not_relevant':
      return {
        display_value: 'לא רלוונטי',
        status_label_he: 'לא רלוונטי',
        status_label_key: CO_UI.obligations.notRelevant,
        status_tone: 'neutral',
        icon_key: 'gray_dot',
      };
    case 'payroll_no_salaries':
      return {
        display_value: 'אין משכורות החודש',
        status_label_he: 'אין משכורות החודש',
        status_label_key: CO_UI.obligations.noPayrollThisMonth,
        status_tone: 'neutral',
        icon_key: 'gray_dot',
      };
    case 'payroll_ok':
      return {
        display_value: 'תקין',
        status_label_he: 'תקין',
        status_label_key: CO_UI.obligations.ok,
        status_tone: 'ok',
        icon_key: 'green_dot',
      };
    case 'payroll_ready_to_process':
      return {
        display_value: 'חומר התקבל',
        status_label_he: 'חומר התקבל',
        status_label_key: CO_UI.obligations.materialReceived,
        status_tone: 'ok',
        icon_key: 'green_dot',
      };
    case 'payroll_missing_data':
    default:
      return {
        display_value: 'חסר נתונים',
        status_label_he: 'חסר נתונים',
        status_label_key: CO_UI.obligations.missingData,
        status_tone: 'blocked',
        icon_key: 'yellow_dot',
      };
  }
}

function payrollProcessToPriorityStatus(s: PayrollProcessStatus): ObligationStatus {
  switch (s) {
    case 'payroll_missing_data':
      return 'missing_data';
    case 'payroll_ready_to_process':
      return 'ready_to_process';
    case 'payroll_ok':
      return 'reported';
    case 'payroll_no_salaries':
    case 'payroll_not_relevant':
      return 'not_relevant';
    default:
      return 'not_relevant';
  }
}

/** NI ניכויים flow only when שכר process is תקין or אין משכורות (same payroll_period_key). */
function isPayrollReadyForNiDeductionsFlow(payrollProcess: PayrollProcessStatus): boolean {
  return payrollProcess === 'payroll_ok' || payrollProcess === 'payroll_no_salaries';
}

async function fetchPayrollPeriodState(orgId: string, clientId: string, payrollPeriodKey: string): Promise<PayrollPeriodStateRow> {
  const peekedFacts = peekCaseWorkspaceFacts<{
    obligations?: { payrollPeriodState?: Record<string, unknown>[] } | null;
  }>(orgId, clientId);
  if (peekedFacts && peekedFacts.obligations !== undefined) {
    const peeked = peekedFacts.obligations?.payrollPeriodState ?? [];
    const row = peeked.find((item) => String(item.payroll_period_key ?? '') === payrollPeriodKey) ?? null;
    return payrollPeriodStateFromDb(row);
  }
  const { data, error } = await supabaseAdmin
    .from('client_payroll_period_state')
    .select('*')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('payroll_period_key', payrollPeriodKey)
    .maybeSingle();
  if (error) throw new AppError(500, error.message ?? 'client_payroll_period_state read failed', 'SUPABASE_ERROR');
  return payrollPeriodStateFromDb((data ?? null) as Record<string, unknown> | null);
}

async function persistPayrollPeriodState(
  orgId: string,
  clientId: string,
  payrollPeriodKey: string,
  row: PayrollPeriodStateRow,
  nowIso: string
): Promise<void> {
  const { error } = await supabaseAdmin.from('client_payroll_period_state').upsert(
    {
      organization_id: orgId,
      client_id: clientId,
      payroll_period_key: payrollPeriodKey,
      salary_data_received: row.salary_data_received,
      sent_to_employer: row.sent_to_employer,
      no_salaries_this_month: row.no_salaries_this_month,
      not_relevant: row.not_relevant,
      updated_at: nowIso,
    },
    { onConflict: 'organization_id,client_id,payroll_period_key' }
  );
  if (error) throw new AppError(500, error.message ?? 'client_payroll_period_state upsert failed', 'SUPABASE_ERROR');
}

/**
 * Checkbox «שכר» under הביא חומר uses client_operational_profiles.salary_data_received_flag.
 * Align it with the same payroll period row that drives the שכר column (previous month, business calendar).
 */
function operationalProfileSalaryReceivedFlagFromPayrollRow(row: PayrollPeriodStateRow): boolean {
  if (row.not_relevant) return true;
  if (row.no_salaries_this_month) return true;
  if (row.salary_data_received) return true;
  return false;
}

async function syncSalaryReceivedProfileFlagWithPayrollPeriodIfCurrent(
  orgId: string,
  clientId: string,
  payrollPeriodKey: string,
  row: PayrollPeriodStateRow,
  now: Date,
  nowIso: string
): Promise<void> {
  if (payrollPeriodKey !== businessPreviousMonthKey(now)) return;
  const salary_data_received_flag = operationalProfileSalaryReceivedFlagFromPayrollRow(row);
  const { error } = await supabaseAdmin.from('client_operational_profiles').upsert(
    {
      organization_id: orgId,
      client_id: clientId,
      salary_data_received_flag,
      updated_at: nowIso,
    },
    { onConflict: 'organization_id,client_id' }
  );
  if (error) throw new AppError(500, error.message ?? 'client_operational_profiles upsert failed', 'SUPABASE_ERROR');
}

/** הביא חומר · שכר sets profile flag; aggregate read keeps client_payroll_period_state aligned (single DB truth). */
function shouldPersistPayrollSalaryReceivedFromProfileFlag(
  profileSalaryReceived: boolean,
  row: PayrollPeriodStateRow
): boolean {
  if (!profileSalaryReceived) return false;
  if (row.not_relevant || row.no_salaries_this_month) return false;
  if (row.salary_data_received) return false;
  return true;
}

async function persistPayrollSalaryReceivedWhenProfileSaysSo(
  orgId: string,
  clientId: string,
  payrollPeriodKey: string,
  prev: PayrollPeriodStateRow,
  now: Date
): Promise<PayrollPeriodStateRow> {
  const nowIso = now.toISOString();
  const next: PayrollPeriodStateRow = {
    ...prev,
    not_relevant: false,
    salary_data_received: true,
    no_salaries_this_month: false,
  };
  await persistPayrollPeriodState(orgId, clientId, payrollPeriodKey, next, nowIso);
  await syncSalaryReceivedProfileFlagWithPayrollPeriodIfCurrent(orgId, clientId, payrollPeriodKey, next, now, nowIso);
  return next;
}

/**
 * Canonical payroll write for salary_data_received (Client Operations חומר · שכר + obligations checkbox).
 * Does not duplicate persist/sync: reuses persistPayrollPeriodState + profile flag alignment.
 */
export async function setPayrollPeriodSalaryDataReceived(input: {
  organizationId: string;
  clientId: string;
  payrollPeriodKey: string;
  enabled: boolean;
  now?: Date;
}): Promise<{ previous: PayrollPeriodStateRow; next: PayrollPeriodStateRow }> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const previous = await fetchPayrollPeriodState(
    input.organizationId,
    input.clientId,
    input.payrollPeriodKey,
  );
  const next: PayrollPeriodStateRow = { ...previous };
  if (input.enabled) {
    next.not_relevant = false;
    next.salary_data_received = true;
  } else {
    next.salary_data_received = false;
    next.sent_to_employer = false;
  }
  await persistPayrollPeriodState(
    input.organizationId,
    input.clientId,
    input.payrollPeriodKey,
    next,
    nowIso,
  );
  await syncSalaryReceivedProfileFlagWithPayrollPeriodIfCurrent(
    input.organizationId,
    input.clientId,
    input.payrollPeriodKey,
    next,
    now,
    nowIso,
  );
  return { previous, next };
}

function payrollStateSnapshot(row: PayrollPeriodStateRow): Record<string, unknown> {
  return {
    salary_data_received: row.salary_data_received,
    sent_to_employer: row.sent_to_employer,
    no_salaries_this_month: row.no_salaries_this_month,
    not_relevant: row.not_relevant,
  };
}

function buildPayrollManualModal(
  payrollPeriodKey: string,
  row: PayrollPeriodStateRow
): ClientObligationsTabResponse['payroll_manual_modal'] {
  const st = computePayrollProcessStatus(row);
  const pres = payrollProcessPresentation(st);
  const p = { payroll_period_key: payrollPeriodKey };
  return {
    modal_key: 'payroll_manual_modal',
    title_he: 'עדכון שכר',
    title_key: CO_UI.obligations.updatePayroll,
    payroll_period_key: payrollPeriodKey,
    payroll_period_display_he: periodKeyToDisplayHe(payrollPeriodKey),
    status_label_he: pres.status_label_he,
    status_label_key: pres.status_label_key,
    checkboxes: [
      {
        key: 'salary_data_received',
        label_he: 'נתוני שכר התקבלו',
        label_key: CO_UI.obligations.salaryDataReceived,
        is_checked: row.salary_data_received,
        interaction: {
          type: 'command',
          command_type: 'set_payroll_period_salary_data_received',
          payload: { ...p, enabled: !row.salary_data_received },
        },
      },
      {
        key: 'sent_to_employer',
        label_he: 'משכורות נשלחו למעסיק',
        label_key: CO_UI.obligations.salariesSentToEmployer,
        is_checked: row.sent_to_employer,
        interaction: {
          type: 'command',
          command_type: 'set_payroll_period_sent_to_employer',
          payload: { ...p, enabled: !row.sent_to_employer },
        },
      },
      {
        key: 'no_salaries_this_month',
        label_he: 'אין משכורות החודש',
        label_key: CO_UI.obligations.noPayrollThisMonth,
        is_checked: row.no_salaries_this_month,
        interaction: {
          type: 'command',
          command_type: 'set_payroll_period_no_salaries',
          payload: { ...p, enabled: !row.no_salaries_this_month },
        },
      },
    ],
    actions: [
      {
        action_key: 'close',
        action_label_he: 'שמירה',
        action_label_key: CO_UI.obligations.save,
        interaction: { type: 'close_modal' },
      },
      {
        action_key: 'not_relevant',
        action_label_he: 'לא רלוונטי',
        action_label_key: CO_UI.obligations.notRelevant,
        interaction: { type: 'command', command_type: 'mark_payroll_period_not_relevant', payload: p },
      },
    ],
  };
}

function defaultNiDeductionsRow(): NiDeductionsPeriodRow {
  return {
    reported_102: false,
    reported_100: false,
    paid: false,
    payroll_in_progress: false,
    reminder_suppressed: false,
    not_relevant: false,
    auto_reminder_last_shown_at: null,
    all_completed_at: null,
  };
}

function niDeductionsRowFromDb(r: Record<string, unknown> | null): NiDeductionsPeriodRow {
  if (!r) return defaultNiDeductionsRow();
  return {
    reported_102: Boolean(r.reported_102),
    reported_100: Boolean(r.reported_100),
    paid: Boolean(r.paid),
    payroll_in_progress: Boolean(r.payroll_in_progress),
    reminder_suppressed: Boolean(r.reminder_suppressed),
    not_relevant: Boolean(r.not_relevant),
    auto_reminder_last_shown_at: (r.auto_reminder_last_shown_at as string | null) ?? null,
    all_completed_at: (r.all_completed_at as string | null) ?? null,
  };
}

function computeNiDeductionsState(
  row: NiDeductionsPeriodRow,
  periodKey: string,
  now: Date,
  sentToEmployer: boolean
): NiDeductionsState {
  if (row.not_relevant) return 'not_relevant';
  const closed = isNiDeductionsPeriodClosed(now, periodKey);
  const S = sentToEmployer;
  const { reported_102: A, reported_100: B, paid: P } = row;
  if (P) {
    const doneAt = row.all_completed_at ? new Date(row.all_completed_at) : now;
    const doneDay = businessDayOfMonth(doneAt);
    return doneDay <= 15 ? 'paid_on_time' : 'paid_late';
  }
  if (closed) return 'not_paid';
  if (S && A && B && !P) return 'ready';
  if (row.payroll_in_progress) return 'in_progress';
  const c = Number(S) + Number(A) + Number(B) + Number(P);
  if (c === 0) return 'not_started';
  return 'in_progress';
}

function niDeductionsPresentation(state: NiDeductionsState): {
  display_value: string;
  status_label_he: string;
  status_label_key: string;
  status_tone: 'critical' | 'warning' | 'ok' | 'blocked' | 'neutral';
  icon_key: string;
} {
  switch (state) {
    case 'not_relevant':
      return {
        display_value: 'לא רלוונטי',
        status_label_he: 'לא רלוונטי',
        status_label_key: CO_UI.obligations.notRelevant,
        status_tone: 'neutral',
        icon_key: 'gray_dot',
      };
    case 'not_started':
      return {
        display_value: 'לא התחיל',
        status_label_he: 'לא התחיל',
        status_label_key: CO_UI.obligations.notStarted,
        status_tone: 'blocked',
        icon_key: 'black_dot',
      };
    case 'in_progress':
      return {
        display_value: 'בטיפול',
        status_label_he: 'בטיפול',
        status_label_key: CO_UI.obligations.inProgress,
        status_tone: 'warning',
        icon_key: 'yellow_dot',
      };
    case 'ready':
      return {
        display_value: 'מוכן לתשלום',
        status_label_he: 'מוכן לתשלום',
        status_label_key: CO_UI.obligations.readyToPay,
        status_tone: 'warning',
        icon_key: 'yellow_dot',
      };
    case 'paid_on_time':
    case 'paid_late':
      return {
        display_value: 'שולם',
        status_label_he: 'שולם',
        status_label_key: CO_UI.obligations.paid,
        status_tone: 'ok',
        icon_key: 'green_dot',
      };
    case 'not_paid':
      return {
        display_value: 'לא שולם',
        status_label_he: 'לא שולם',
        status_label_key: CO_UI.obligations.unpaid,
        status_tone: 'critical',
        icon_key: 'red_dot',
      };
    default:
      return { display_value: '—', status_label_he: '—', status_label_key: '', status_tone: 'neutral', icon_key: 'gray_dot' };
  }
}

async function fetchNiDeductionsPeriodRow(
  orgId: string,
  clientId: string,
  periodKey: string
): Promise<NiDeductionsPeriodRow & { id?: string }> {
  const peekedFacts = peekCaseWorkspaceFacts<{
    obligations?: { niDeductionsPeriod?: Record<string, unknown>[] } | null;
  }>(orgId, clientId);
  if (peekedFacts && peekedFacts.obligations !== undefined) {
    const peeked = peekedFacts.obligations?.niDeductionsPeriod ?? [];
    const data = peeked.find((item) => String(item.period_key ?? '') === periodKey) ?? null;
    const base = niDeductionsRowFromDb(data);
    return data ? { ...base, id: String(data.id ?? '') } : base;
  }
  const { data, error } = await supabaseAdmin
    .from('client_ni_deductions_period')
    .select('*')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('period_key', periodKey)
    .maybeSingle();
  if (error) throw new AppError(500, error.message ?? 'client_ni_deductions_period read failed', 'SUPABASE_ERROR');
  const base = niDeductionsRowFromDb((data ?? null) as Record<string, unknown> | null);
  return data ? { ...base, id: String((data as Record<string, unknown>).id) } : base;
}

async function persistNiDeductionsRow(
  orgId: string,
  clientId: string,
  periodKey: string,
  next: NiDeductionsPeriodRow,
  nowIso: string
): Promise<void> {
  const { error } = await supabaseAdmin.from('client_ni_deductions_period').upsert(
    {
      organization_id: orgId,
      client_id: clientId,
      period_key: periodKey,
      reported_102: next.reported_102,
      reported_100: next.reported_100,
      paid: next.paid,
      payroll_in_progress: next.payroll_in_progress,
      reminder_suppressed: next.reminder_suppressed,
      not_relevant: next.not_relevant,
      auto_reminder_last_shown_at: next.auto_reminder_last_shown_at,
      all_completed_at: next.all_completed_at,
      updated_at: nowIso,
    },
    { onConflict: 'organization_id,client_id,period_key' }
  );
  if (error) throw new AppError(500, error.message ?? 'client_ni_deductions_period upsert failed', 'SUPABASE_ERROR');
}

/** After payroll profile flags טופס 102/100 — mirror into ניכויים flags (same payroll_period_key = previous month, Asia/Jerusalem). */
export async function syncNiDeductionsReportingFromPayrollProfile(orgId: string, clientId: string): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const mm = businessPreviousMonthKey(now);
  const { data: taxRow } = await supabaseAdmin
    .from('client_tax_settings')
    .select('income_tax_deductions_enabled, national_insurance_deductions_file_number')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  const t = (taxRow ?? null) as Record<string, unknown> | null;
  const niTaxApplicable =
    Boolean(t?.income_tax_deductions_enabled) && String(t?.national_insurance_deductions_file_number ?? '').trim() !== '';
  if (!niTaxApplicable) return;

  const { data: prof } = await supabaseAdmin
    .from('client_payroll_profiles')
    .select('form_102_reported, form_100_reported')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  const p = (prof ?? null) as Record<string, unknown> | null;
  const f102 = Boolean(p?.form_102_reported);
  const f100 = Boolean(p?.form_100_reported);
  if (!f102 && !f100) return;

  const cur = await fetchNiDeductionsPeriodRow(orgId, clientId, mm);
  if (cur.not_relevant) return;

  const next: NiDeductionsPeriodRow = { ...cur };
  let changed = false;
  if (f102 && !next.reported_102) {
    next.reported_102 = true;
    changed = true;
  }
  if (f100 && !next.reported_100) {
    next.reported_100 = true;
    changed = true;
  }
  if (!changed) return;

  const payrollRow = await fetchPayrollPeriodState(orgId, clientId, mm);
  const S = payrollRow.sent_to_employer;
  const allFour = S && next.reported_102 && next.reported_100 && next.paid;
  if (!allFour) {
    next.all_completed_at = null;
  } else {
    next.payroll_in_progress = false;
    const wasAllFour = S && cur.reported_102 && cur.reported_100 && cur.paid;
    if (!wasAllFour) next.all_completed_at = nowIso;
  }
  await persistNiDeductionsRow(orgId, clientId, mm, next, nowIso);
}

async function touchNiDeductionsAutoReminderShown(orgId: string, clientId: string, periodKey: string, now: Date): Promise<void> {
  const day = businessDayOfMonth(now);
  if (day <= 15) return;
  const nowIso = now.toISOString();
  const { data: ex, error: rErr } = await supabaseAdmin
    .from('client_ni_deductions_period')
    .select('id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('period_key', periodKey)
    .maybeSingle();
  if (rErr) throw new AppError(500, rErr.message ?? 'client_ni_deductions_period read failed', 'SUPABASE_ERROR');
  if (ex) {
    const { error: uErr } = await supabaseAdmin
      .from('client_ni_deductions_period')
      .update({ auto_reminder_last_shown_at: nowIso, updated_at: nowIso })
      .eq('id', String((ex as Record<string, unknown>).id));
    if (uErr) throw new AppError(500, uErr.message ?? 'client_ni_deductions_period update failed', 'SUPABASE_ERROR');
  } else {
    const { error: iErr } = await supabaseAdmin.from('client_ni_deductions_period').insert({
      organization_id: orgId,
      client_id: clientId,
      period_key: periodKey,
      auto_reminder_last_shown_at: nowIso,
      updated_at: nowIso,
    });
    if (iErr) throw new AppError(500, iErr.message ?? 'client_ni_deductions_period insert failed', 'SUPABASE_ERROR');
  }
}

function niDeductionsCheckboxDefs(
  periodKey: string,
  row: NiDeductionsPeriodRow,
  payrollRow: PayrollPeriodStateRow
): Array<{
  key: 'sent_to_employer' | 'reported_102' | 'reported_100' | 'paid';
  label_he: string;
  label_key?: string;
  is_checked: boolean;
  interaction:
    | { type: 'command'; command_type: 'set_ni_deductions_step'; payload: Record<string, unknown> }
    | { type: 'open_modal'; modal_key: 'payroll_manual_modal' };
}> {
  const p = { period_key: periodKey };
  return [
    {
      key: 'sent_to_employer' as const,
      label_he: 'משכורות נשלחו למעסיק',
      label_key: CO_UI.obligations.salariesSentToEmployer,
      is_checked: payrollRow.sent_to_employer,
      interaction: { type: 'open_modal' as const, modal_key: 'payroll_manual_modal' as const },
    },
    {
      key: 'reported_102' as const,
      label_he: 'טופס 102 דווח',
      label_key: CO_UI.obligations.form102Reported,
      is_checked: row.reported_102,
      interaction: {
        type: 'command' as const,
        command_type: 'set_ni_deductions_step' as const,
        payload: { ...p, step: 'reported_102', enabled: !row.reported_102 },
      },
    },
    {
      key: 'reported_100' as const,
      label_he: 'טופס 100 דווח',
      label_key: CO_UI.obligations.form100Reported,
      is_checked: row.reported_100,
      interaction: {
        type: 'command' as const,
        command_type: 'set_ni_deductions_step' as const,
        payload: { ...p, step: 'reported_100', enabled: !row.reported_100 },
      },
    },
    {
      key: 'paid' as const,
      label_he: 'ביטוח לאומי ניכויים שולם',
      label_key: CO_UI.obligations.niDeductionsPaid,
      is_checked: row.paid,
      interaction: {
        type: 'command' as const,
        command_type: 'set_ni_deductions_step' as const,
        payload: { ...p, step: 'paid', enabled: !row.paid },
      },
    },
  ];
}

function niDeductionsModalActions(
  periodKey: string,
  ndState: NiDeductionsState
): Array<{
  action_key: string;
  action_label_he: string;
  action_label_key?: string;
  interaction: { type: 'command'; command_type: ClientObligationsCommandBody['type']; payload: Record<string, unknown> };
}> {
  if (ndState === 'paid_on_time' || ndState === 'paid_late') return [];
  const p = { period_key: periodKey };
  return [
    {
      action_key: 'payroll_in_progress',
      action_label_he: 'משכורות בטיפול',
      action_label_key: CO_UI.obligations.payrollInProgress,
      interaction: { type: 'command', command_type: 'mark_ni_deductions_payroll_in_progress', payload: p },
    },
    {
      action_key: 'reported_and_paid',
      action_label_he: 'דווח ושולם',
      action_label_key: CO_UI.obligations.reportedAndPaid,
      interaction: { type: 'command', command_type: 'mark_ni_deductions_reported_and_paid', payload: p },
    },
    {
      action_key: 'not_relevant',
      action_label_he: 'לא רלוונטי',
      action_label_key: CO_UI.obligations.notRelevant,
      interaction: { type: 'command', command_type: 'mark_ni_deductions_not_relevant', payload: p },
    },
  ];
}

function shiftUtcMonth(year: number, month1to12: number, delta: number): { year: number; month: number } {
  const dt = new Date(Date.UTC(year, month1to12 - 1, 1));
  dt.setUTCMonth(dt.getUTCMonth() + delta);
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
}

function isNiDeductionsPeriodClosed(now: Date, periodKey: string): boolean {
  return businessMonthKey(now) > periodKey;
}

function vatReportingPeriodMonthly(now: Date): { period_key: string; reporting_end_year: number; reporting_end_month: number } {
  const curYear = now.getUTCFullYear();
  const curMonth = now.getUTCMonth() + 1;
  const prev = shiftUtcMonth(curYear, curMonth, -1);
  return {
    period_key: `${prev.year}-${String(prev.month).padStart(2, '0')}`,
    reporting_end_year: prev.year,
    reporting_end_month: prev.month,
  };
}

function vatReportingPeriodBiMonthly(now: Date): {
  period_key: string;
  reporting_end_year: number;
  reporting_end_month: number;
} {
  const curYear = now.getUTCFullYear();
  const curMonth = now.getUTCMonth() + 1;
  const prev = shiftUtcMonth(curYear, curMonth, -1);
  const end = prev.month % 2 === 0 ? { year: prev.year, month: prev.month } : shiftUtcMonth(prev.year, prev.month, -1);
  const start = shiftUtcMonth(end.year, end.month, -1);
  return {
    period_key: `${start.year}-${String(start.month).padStart(2, '0')}-${String(end.month).padStart(2, '0')}`,
    reporting_end_year: end.year,
    reporting_end_month: end.month,
  };
}

function vatPeriodDisplayHe(periodKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(periodKey);
  if (!m) return periodKey;
  return `${m[2]}–${m[3]}/${m[1]}`;
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d.getTime());
  out.setUTCDate(out.getUTCDate() + n);
  return out;
}

function statusLabelHe(status: ObligationStatus): string {
  switch (status) {
    case 'not_relevant':
      return 'לא רלוונטי';
    case 'waiting_for_material':
      return 'ממתין לחומר';
    case 'waiting_for_salary_data':
      return 'ממתין לנתוני שכר';
    case 'waiting_for_income_data':
      return 'ממתין להכנסות';
    case 'waiting_client_response':
      return 'ממתין לתשובת לקוח';
    case 'missing_data':
      return 'חסר נתונים';
    case 'ready_to_report':
      return 'מוכן לדיווח';
    case 'ready_to_process':
      return 'מוכן לטיפול';
    case 'pending_payment_confirmation':
      return 'ממתין לאישור תשלום';
    case 'not_reported':
      return 'לא דווח';
    case 'reported':
      return 'דווח';
    case 'reported_late':
      return 'הוגש באיחור';
    case 'reported_and_paid':
      return 'דווח ושולם';
    case 'not_paid':
      return 'לא שולם';
    case 'paid_on_time':
      return 'תקין';
    case 'paid_late':
      return 'באיחור';
    default:
      return '—';
  }
}

function statusLabelKey(status: ObligationStatus): string {
  switch (status) {
    case 'not_relevant':
      return CO_UI.obligations.notRelevant;
    case 'waiting_for_material':
      return CO_UI.obligations.waitingForMaterial;
    case 'waiting_for_salary_data':
      return CO_UI.obligations.waitingForSalaryData;
    case 'waiting_for_income_data':
      return CO_UI.obligations.waitingForIncomeData;
    case 'waiting_client_response':
      return CO_UI.obligations.waitingClientResponse;
    case 'missing_data':
      return CO_UI.obligations.missingData;
    case 'ready_to_report':
      return CO_UI.obligations.readyToReport;
    case 'ready_to_process':
      return CO_UI.obligations.readyToProcess;
    case 'pending_payment_confirmation':
      return CO_UI.obligations.pendingPayment;
    case 'not_reported':
      return CO_UI.obligations.notReported;
    case 'reported':
      return CO_UI.obligations.reported;
    case 'reported_late':
      return CO_UI.obligations.reportedLate;
    case 'reported_and_paid':
      return CO_UI.obligations.reportedAndPaid;
    case 'not_paid':
      return CO_UI.obligations.unpaid;
    case 'paid_on_time':
      return CO_UI.obligations.ok;
    case 'paid_late':
      return CO_UI.obligations.overdue;
    default:
      return '';
  }
}

function computePriorityScore(status: ObligationStatus, obligationType: string, hasMissingData: boolean): number {
  void obligationType;
  if (status === 'not_reported' || status === 'reported_late') return 100;
  if (status === 'not_paid') return 92;
  if (status === 'missing_data') return hasMissingData ? 95 : 80;
  if (status === 'paid_late') return 98;
  if (status === 'paid_on_time') return 20;
  if (status === 'pending_payment_confirmation') return 75;
  if (status === 'waiting_client_response' || status.startsWith('waiting_for_')) return 65;
  if (status === 'ready_to_report' || status === 'ready_to_process') return 55;
  if (status === 'reported' || status === 'reported_and_paid') return 20;
  return 10;
}

function scoreToLevel(score: number): PriorityLevel {
  if (score >= 80) return 'high';
  if (score >= 50) return 'medium';
  return 'low';
}

function statusTone(status: ObligationStatus): 'critical' | 'warning' | 'ok' | 'blocked' | 'neutral' {
  if (status === 'missing_data') return 'blocked';
  if (status === 'not_reported' || status === 'reported_late' || status === 'not_paid' || status === 'paid_late') return 'critical';
  if (status === 'waiting_client_response' || status.startsWith('waiting_for_') || status === 'pending_payment_confirmation') return 'warning';
  if (status === 'reported' || status === 'reported_and_paid' || status === 'ready_to_report' || status === 'ready_to_process' || status === 'paid_on_time') return 'ok';
  return 'neutral';
}

function statusIconKey(status: ObligationStatus): string {
  if (status === 'missing_data') return 'black_dot';
  if (status === 'not_reported' || status === 'reported_late' || status === 'not_paid' || status === 'paid_late') return 'red_dot';
  if (status === 'waiting_client_response' || status.startsWith('waiting_for_') || status === 'pending_payment_confirmation') return 'yellow_dot';
  if (status === 'reported' || status === 'reported_and_paid' || status === 'ready_to_report' || status === 'ready_to_process' || status === 'paid_on_time')
    return 'green_dot';
  return 'gray_dot';
}

function cellsToPriorityState(states: ObligationStatus[]): {
  code: PriorityCode;
  label_he: string;
  label_key: string;
  tone: 'critical' | 'warning' | 'ok';
  icon_key: string;
} {
  if (states.some((s) => s === 'not_reported' || s === 'reported_late' || s === 'missing_data' || s === 'not_paid' || s === 'paid_late')) {
    return {
      code: 'high_today',
      label_he: 'דחוף היום',
      label_key: CO_UI.obligations.urgentToday,
      tone: 'critical',
      icon_key: 'red_dot',
    };
  }
  if (states.some((s) => s === 'waiting_client_response' || s.startsWith('waiting_for_') || s === 'pending_payment_confirmation')) {
    return {
      code: 'warning',
      label_he: 'לטיפול בקרוב',
      label_key: CO_UI.obligations.handleSoon,
      tone: 'warning',
      icon_key: 'yellow_dot',
    };
  }
  return { code: 'ok', label_he: 'תקין', label_key: CO_UI.obligations.ok, tone: 'ok', icon_key: 'green_dot' };
}

function isVatBiMonthlyReportingMonth(now: Date): boolean {
  const m = now.getUTCMonth() + 1;
  return m === 1 || m === 3 || m === 5 || m === 7 || m === 9 || m === 11;
}

function requestPriorityForMissingData(
  checkboxKey: 'vat' | 'income_advances' | 'payroll',
  dayOfMonth: number
): 'info' | 'warning' | 'critical' | null {
  if (dayOfMonth < 1) return null;
  if (checkboxKey === 'payroll') {
    if (dayOfMonth >= 10) return 'critical';
    if (dayOfMonth >= 4) return 'warning';
    return 'info';
  }
  if (checkboxKey === 'vat') {
    if (dayOfMonth >= 10) return 'critical';
    if (dayOfMonth >= 4) return 'warning';
    return 'info';
  }
  if (dayOfMonth >= 10) return 'critical';
  if (dayOfMonth >= 8) return 'warning';
  return 'info';
}

function requestStageForMissingData(dayOfMonth: number): 'day_1' | 'day_4' | 'day_8' | 'day_10_plus' | null {
  if (dayOfMonth >= 10) return 'day_10_plus';
  if (dayOfMonth >= 8) return 'day_8';
  if (dayOfMonth >= 4) return 'day_4';
  if (dayOfMonth >= 1) return 'day_1';
  return null;
}

function requestTextHe(
  checkboxKey: 'vat' | 'income_advances' | 'payroll',
  stage: 'day_1' | 'day_4' | 'day_8' | 'day_10_plus'
): string {
  if (checkboxKey === 'payroll') {
    if (stage === 'day_1') return 'נא לשלוח נתוני שכר';
    if (stage === 'day_4') return 'תזכורת: חסרים נתוני שכר';
    if (stage === 'day_8') return 'דחוף: יש לשלוח נתוני שכר היום';
    return 'קריטי: נתוני שכר באיחור';
  }
  if (checkboxKey === 'vat') {
    if (stage === 'day_1') return 'נא להעביר חומר למע"מ';
    if (stage === 'day_4') return 'תזכורת: חסר חומר למע"מ';
    if (stage === 'day_8') return 'דחוף: חסר חומר למע"מ';
    return 'סיכון איחור: מע"מ ללא חומר';
  }
  if (stage === 'day_1') return 'נא לעדכן האם היו הכנסות';
  if (stage === 'day_4') return 'תזכורת: עדכון הכנסות נדרש';
  if (stage === 'day_8') return 'בדיקה: היו הכנסות החודש?';
  return 'דחוף: חסרים נתוני הכנסות';
}

function isVatReportingPipelineStatus(status: ObligationStatus): boolean {
  return (
    status === 'ready_to_report' ||
    status === 'reported' ||
    status === 'reported_late' ||
    status === 'reported_and_paid' ||
    status === 'not_reported' ||
    status === 'pending_payment_confirmation'
  );
}

function isVatBlockedByMaterialPrerequisite(status: ObligationStatus): boolean {
  return status === 'waiting_for_material' || status === 'waiting_client_response' || status === 'missing_data';
}

function isNationalInsuranceSelfEmployedObligation(obligationType: string): boolean {
  return obligationType === 'national_insurance_self_employed_payment';
}

type ObligationRowView = {
  obligation_id: string;
  obligation_type: string;
  period_key: string;
  period_display_he: string;
  due_date: string;
  due_date_display_he: string;
  status_code: ObligationStatus;
  status_label_he: string;
  status_label_key?: string;
  blocking_reason_he: string | null;
  related_module: string;
  priority_score: number;
  priority_level: PriorityLevel;
  suggested_actions: Array<{ action_key: string; label_he: string; label_key?: string }>;
  can_mark_reported: boolean;
  can_mark_reported_and_paid: boolean;
  can_mark_not_reported: boolean;
};

function cellInteractionForObligation(
  obligation: ObligationRowView,
  columnKey: string
): {
  type: 'command' | 'open_module' | 'open_modal' | 'none';
  action_key?: string;
  modal_key?: 'ni_manual_modal' | 'ni_deductions_manual_modal' | 'income_tax_deductions_manual_modal';
  command_type?: ClientObligationsCommandBody['type'];
  payload?: Record<string, unknown>;
} {
  if (columnKey === 'payroll') return { type: 'open_module', action_key: 'open_payroll' };
  if (columnKey === 'ni' && isNationalInsuranceSelfEmployedObligation(obligation.obligation_type)) {
    return { type: 'open_modal', modal_key: 'ni_manual_modal' };
  }
  if (columnKey === 'vat' && isVatBlockedByMaterialPrerequisite(obligation.status_code)) {
    return { type: 'open_module', action_key: 'report_vat' };
  }
  if (obligation.can_mark_reported) {
    return {
      type: 'command',
      action_key: columnKey === 'material' ? 'request_documents' : 'report_vat',
      command_type: 'mark_obligation_reported',
      payload: { obligation_id: obligation.obligation_id },
    };
  }
  if (obligation.can_mark_reported_and_paid) {
    return {
      type: 'command',
      action_key: 'mark_reported_and_paid',
      command_type: 'mark_obligation_reported_and_paid',
      payload: { obligation_id: obligation.obligation_id },
    };
  }
  if (columnKey === 'material') return { type: 'open_module', action_key: 'request_documents' };
  if (columnKey === 'vat') return { type: 'open_module', action_key: 'report_vat' };
  if (columnKey === 'income_advances') return { type: 'open_module', action_key: 'open_income_tax' };
  if (columnKey === 'ni') return { type: 'open_module', action_key: 'open_national_insurance' };
  if (columnKey === 'income_tax_deductions') return { type: 'open_module', action_key: 'open_income_tax_deductions' };
  return { type: 'none' };
}

function availableActionsForCell(
  columnKey: string,
  obligation: ObligationRowView | null
): NonNullable<ClientObligationsTabResponse['table']['rows'][number]['cells'][number]['available_actions']> {
  const out: NonNullable<ClientObligationsTabResponse['table']['rows'][number]['cells'][number]['available_actions']> = [];
  if (!obligation) return out;
  if (columnKey === 'ni' && isNationalInsuranceSelfEmployedObligation(obligation.obligation_type)) return out;

  const obIdPayload = { obligation_id: obligation.obligation_id };
  if (columnKey === 'material') {
    out.push(
      {
        action_key: 'request_data',
        action_label_he: 'בקש מסמכים מהלקוח',
        action_label_key: CO_UI.obligations.requestDocumentsFromClient,
        interaction: {
          type: 'command',
          action_key: 'request_data',
          command_type: 'send_docflow_request',
          payload: { ...obIdPayload, type: 'material' },
        },
      },
      {
        action_key: 'mark_received',
        action_label_he: 'סמן חומר כהתקבל',
        action_label_key: CO_UI.obligations.markMaterialReceived,
        interaction: { type: 'command', action_key: 'mark_received', command_type: 'mark_material_received', payload: obIdPayload },
      },
      {
        action_key: 'mark_not_relevant',
        action_label_he: 'סמן לא רלוונטי',
        action_label_key: CO_UI.obligations.markNotRelevantAction,
        interaction: { type: 'command', action_key: 'mark_not_relevant', command_type: 'mark_material_not_relevant', payload: obIdPayload },
      }
    );
  } else if (columnKey === 'payroll') {
    out.push(
      {
        action_key: 'request_data',
        action_label_he: 'בקש נתוני שכר',
        action_label_key: CO_UI.obligations.requestSalaryData,
        interaction: {
          type: 'command',
          action_key: 'request_data',
          command_type: 'send_docflow_request',
          payload: { ...obIdPayload, type: 'salary' },
        },
      },
      {
        action_key: 'mark_received',
        action_label_he: 'סמן נתוני שכר כהתקבלו',
        action_label_key: CO_UI.obligations.markSalaryReceived,
        interaction: { type: 'command', action_key: 'mark_received', command_type: 'mark_salary_data_received', payload: obIdPayload },
      },
      {
        action_key: 'mark_not_relevant',
        action_label_he: 'סמן לא רלוונטי',
        action_label_key: CO_UI.obligations.markNotRelevantAction,
        interaction: { type: 'command', action_key: 'mark_not_relevant', command_type: 'mark_salary_data_not_relevant', payload: obIdPayload },
      }
    );
  } else if (columnKey === 'income_advances') {
    out.push(
      {
        action_key: 'request_data',
        action_label_he: 'בקש הכנסות',
        action_label_key: CO_UI.obligations.requestIncome,
        interaction: {
          type: 'command',
          action_key: 'request_data',
          command_type: 'send_docflow_request',
          payload: { ...obIdPayload, type: 'income' },
        },
      },
      {
        action_key: 'mark_received',
        action_label_he: 'סמן הכנסות כהתקבלו',
        action_label_key: CO_UI.obligations.markIncomeReceived,
        interaction: { type: 'command', action_key: 'mark_received', command_type: 'mark_income_data_received', payload: obIdPayload },
      },
      {
        action_key: 'mark_not_relevant',
        action_label_he: 'סמן לא רלוונטי',
        action_label_key: CO_UI.obligations.markNotRelevantAction,
        interaction: { type: 'command', action_key: 'mark_not_relevant', command_type: 'mark_income_data_not_relevant', payload: obIdPayload },
      }
    );
  } else if (columnKey === 'vat') {
    if (isVatBlockedByMaterialPrerequisite(obligation.status_code)) return out;
    out.push(
      {
        action_key: 'mark_reported',
        action_label_he: 'סמן כהוגש',
        action_label_key: CO_UI.obligations.markSubmitted,
        interaction: { type: 'command', action_key: 'mark_reported', command_type: 'mark_obligation_reported', payload: obIdPayload },
      },
      {
        action_key: 'mark_reported_and_paid',
        action_label_he: 'סמן כהוגש ושולם',
        action_label_key: CO_UI.obligations.markSubmittedAndPaid,
        interaction: {
          type: 'command',
          action_key: 'mark_reported_and_paid',
          command_type: 'mark_obligation_reported_and_paid',
          payload: obIdPayload,
        },
      },
      {
        action_key: 'mark_not_reported',
        action_label_he: 'סמן כלא דווח',
        action_label_key: CO_UI.obligations.markNotReported,
        interaction: { type: 'command', action_key: 'mark_not_reported', command_type: 'mark_obligation_not_reported', payload: obIdPayload },
      }
    );
    if (obligation.status_code === 'reported' || obligation.status_code === 'reported_late') {
      out.push({
        action_key: 'notify_payment',
        action_label_he: 'עדכן סכום לתשלום',
        action_label_key: CO_UI.obligations.updateAmount,
        interaction: { type: 'command', action_key: 'notify_payment', command_type: 'notify_client_payment_amount', payload: obIdPayload },
      });
    }
  } else if (columnKey === 'ni' && isNationalInsuranceSelfEmployedObligation(obligation.obligation_type)) {
    out.push(
      {
        action_key: 'mark_paid',
        action_label_he: 'שולם',
        action_label_key: CO_UI.obligations.paid,
        interaction: { type: 'command', action_key: 'mark_paid', command_type: 'mark_ni_paid', payload: obIdPayload },
      },
      {
        action_key: 'mark_not_paid',
        action_label_he: 'עדיין לא שולם',
        action_label_key: CO_UI.obligations.stillUnpaid,
        interaction: { type: 'command', action_key: 'mark_not_paid', command_type: 'mark_ni_not_paid', payload: obIdPayload },
      },
      {
        action_key: 'update_amount',
        action_label_he: 'לעדכן סכום לתשלום',
        action_label_key: CO_UI.obligations.updateAmount,
        interaction: { type: 'open_module', action_key: 'open_national_insurance' },
      },
      {
        action_key: 'mark_not_relevant',
        action_label_he: 'לא רלוונטי',
        action_label_key: CO_UI.obligations.notRelevant,
        interaction: { type: 'command', action_key: 'mark_not_relevant', command_type: 'mark_ni_not_relevant', payload: obIdPayload },
      }
    );
  }
  return out;
}

function niDeductionsStateToPriorityStatus(s: NiDeductionsState): ObligationStatus {
  switch (s) {
    case 'not_paid':
      return s;
    case 'paid_late':
    case 'paid_on_time':
    case 'not_relevant':
      return 'paid_on_time';
    case 'ready':
      return 'ready_to_process';
    case 'in_progress':
    case 'not_started':
      return 'waiting_client_response';
    default:
      return 'not_relevant';
  }
}

function niSelfEmployedPriorityStatus(ob: ObligationRowView, todayYmd: string): ObligationStatus {
  if (ob.status_code === 'not_paid' && ob.due_date && todayYmd > ob.due_date) return 'paid_late';
  return ob.status_code;
}

function nationalInsuranceSelfEmployedCellPresentation(
  ob: ObligationRowView,
  todayYmd: string
): {
  display_value: string;
  status_label_he: string;
  status_label_key: string;
  status_tone: ReturnType<typeof statusTone>;
  icon_key: string;
} {
  if (ob.status_code === 'paid_on_time' || ob.status_code === 'paid_late') {
    return {
      display_value: 'שולם',
      status_label_he: 'שולם',
      status_label_key: CO_UI.obligations.paid,
      status_tone: 'ok',
      icon_key: 'green_dot',
    };
  }
  if (ob.status_code === 'not_paid' && ob.due_date && todayYmd > ob.due_date) {
    return {
      display_value: 'באיחור',
      status_label_he: 'באיחור',
      status_label_key: CO_UI.obligations.overdue,
      status_tone: 'critical',
      icon_key: 'red_dot',
    };
  }
  return {
    display_value: statusLabelHe(ob.status_code),
    status_label_he: statusLabelHe(ob.status_code),
    status_label_key: statusLabelKey(ob.status_code),
    status_tone: statusTone(ob.status_code),
    icon_key: statusIconKey(ob.status_code),
  };
}

/** ביטוח לאומי עצמאים — אותו period_key כמו ב-buildRelevantObligations (מועבר מהאגרגט). */
function pickNiSelfEmployedObligation(
  obligations: ObligationRowView[],
  now: Date,
  preferredPeriodKey: string | null
): ObligationRowView | null {
  const pk = (preferredPeriodKey ?? '').trim() || monthKey(now);
  return (
    obligations.find((o) => o.obligation_type === 'national_insurance_self_employed_payment' && o.period_key === pk) ??
    obligations.find((o) => o.obligation_type === 'national_insurance_self_employed_payment') ??
    null
  );
}

function buildObligationsTable(
  obligations: ObligationRowView[],
  taxSnapshot:
    | {
        national_insurance_type: string | null;
        national_insurance_monthly_amount: number | null;
        national_insurance_deductions_file_number: string | null;
        income_tax_deductions_enabled: boolean | null;
        income_tax_deductions_file_number: string | null;
        income_tax_deductions_frequency: string | null;
        income_tax_deductions_handling?: string | null;
        vat_frequency: string | null;
        income_tax_advance_enabled: boolean | null;
        national_insurance_standing_order_until: string | null;
      }
    | null,
  profileSnapshot:
    | {
        material_brought_flag: boolean | null;
        salary_data_received_flag: boolean | null;
        income_data_received_flag: boolean | null;
      }
    | null,
  now: Date,
  niDeductionsCtx: { periodKey: string; payrollReady: boolean; row: NiDeductionsPeriodRow; sentToEmployer: boolean } | null,
  payrollProcessCtx: { payrollPeriodKey: string; payrollProcess: PayrollProcessStatus } | null,
  niSelfEmployedPeriodKey: string | null,
  incomeTaxDeductionsCtx: {
    requirement: IncomeTaxDeductionsRequirement;
    payrollReady: boolean;
    row: IncomeTaxDeductionsPeriodRow;
  } | null
): ClientObligationsTabResponse['table'] {
  const columns: ClientObligationsTabResponse['table']['columns'] = [
    { key: 'payroll', label_he: 'שכר', label_key: obligationColumnLabelKey('payroll'), kind: 'status', order: 1 },
    { key: 'material', label_he: 'הביא חומר', label_key: obligationColumnLabelKey('material'), kind: 'multi_checkbox', order: 2 },
    { key: 'vat', label_he: 'מע״מ', label_key: obligationColumnLabelKey('vat'), kind: 'status', order: 3 },
    { key: 'vat_due_day', label_he: 'יום יעד דיווח מע״מ', label_key: obligationColumnLabelKey('vat_due_day'), kind: 'date', order: 4 },
    { key: 'income_advances', label_he: 'מקדמות מס הכנסה', label_key: obligationColumnLabelKey('income_advances'), kind: 'status', order: 5 },
    { key: 'ni', label_he: 'ביטוח לאומי', label_key: obligationColumnLabelKey('ni'), kind: 'status', order: 6 },
    { key: 'ni_deductions', label_he: 'ביטוח לאומי ניכויים', label_key: obligationColumnLabelKey('ni_deductions'), kind: 'status', order: 7 },
    { key: 'income_tax_deductions', label_he: 'מס הכנסה ניכויים', label_key: obligationColumnLabelKey('income_tax_deductions'), kind: 'status', order: 8 },
    { key: 'priority', label_he: 'עדיפות', label_key: obligationColumnLabelKey('priority'), kind: 'status', order: 9 },
  ];
  const pick = (pred: (o: ObligationRowView) => boolean): ObligationRowView | null => obligations.find(pred) ?? null;
  const vat = pick((o) => o.obligation_type === 'vat_report');
  const payroll = pick((o) => o.obligation_type === 'payroll_data' || o.obligation_type === 'payroll_submission');
  const incomeAdvances = pick((o) => o.obligation_type === 'income_tax_advance');
  const niSelf = pickNiSelfEmployedObligation(obligations, now, niSelfEmployedPeriodKey);
  const todayYmd = ymd(now);
  const rowPeriod = vat ?? obligations[0] ?? null;
  const fallbackDisplayByColumn = (columnKey: string): string => {
    if (columnKey === 'payroll') return 'אין עובדים';
    if (columnKey === 'material') return 'לא נדרש';
    return 'לא רלוונטי';
  };
  const fallbackDisplayKeyByColumn = (columnKey: string): string => {
    if (columnKey === 'payroll') return CO_UI.obligations.noEmployees;
    if (columnKey === 'material') return CO_UI.obligations.notRequired;
    return CO_UI.obligations.notRelevant;
  };
  const statusCell = (columnKey: string, ob: ObligationRowView | null): ClientObligationsTabResponse['table']['rows'][number]['cells'][number] => {
    if (!ob) {
      const interactionByColumn: Record<string, { type: 'command' | 'open_module' | 'none'; action_key?: string }> = {
        payroll: { type: 'open_module', action_key: 'open_payroll' },
        material: { type: 'open_module', action_key: 'request_documents' },
        vat: { type: 'open_module', action_key: 'report_vat' },
        income_advances: { type: 'open_module', action_key: 'open_income_tax' },
        ni: { type: 'open_module', action_key: 'open_national_insurance' },
        ni_deductions: { type: 'open_module', action_key: 'open_national_insurance_deductions' },
        income_tax_deductions: { type: 'open_module', action_key: 'open_income_tax_deductions' },
        priority: { type: 'open_module', action_key: 'open_tasks' },
      };
      return {
        column_key: columnKey,
        kind: 'status',
        display_value: fallbackDisplayByColumn(columnKey),
        display_value_key: fallbackDisplayKeyByColumn(columnKey),
        status_code: 'not_relevant',
        status_label_he: fallbackDisplayByColumn(columnKey),
        status_label_key: fallbackDisplayKeyByColumn(columnKey),
        status_tone: 'neutral',
        icon_key: 'gray_dot',
        action_label_he: 'פתח מודול',
        action_label_key: CO_UI.obligations.openModule,
        interaction: interactionByColumn[columnKey] ?? { type: 'none' },
        available_actions: [],
      };
    }
    const interaction = cellInteractionForObligation(ob, columnKey);
    const availableActions = availableActionsForCell(columnKey, ob);
    const vatBlockedByMaterial = columnKey === 'vat' && isVatBlockedByMaterialPrerequisite(ob.status_code);
    const niSelfCell = columnKey === 'ni' && isNationalInsuranceSelfEmployedObligation(ob.obligation_type);
    const amountNum = Number(taxSnapshot?.national_insurance_monthly_amount ?? 0);
    const amountDisplay = Number.isFinite(amountNum) && amountNum > 0 ? `${amountNum.toLocaleString('he-IL')} ₪` : 'לא הוגדר סכום';
    const standingOrderUntil = String(taxSnapshot?.national_insurance_standing_order_until ?? '');
    const standingOrderActive = Boolean(standingOrderUntil) && standingOrderUntil >= ymd(now);
    const niPres = niSelfCell ? nationalInsuranceSelfEmployedCellPresentation(ob, todayYmd) : null;
    const niDisplay = niPres?.display_value ?? statusLabelHe(ob.status_code);
    const fallbackActionKey = interaction.action_key
      ? interaction.type === 'command'
        ? CO_UI.obligations.performAction
        : CO_UI.obligations.openModule
      : null;
    return {
      column_key: columnKey,
      kind: 'status',
      display_value: niDisplay,
      display_value_key: niPres?.status_label_key ?? statusLabelKey(ob.status_code),
      status_code: ob.status_code,
      status_label_he: niPres?.status_label_he ?? statusLabelHe(ob.status_code),
      status_label_key: niPres?.status_label_key ?? statusLabelKey(ob.status_code),
      status_tone: niPres?.status_tone ?? statusTone(ob.status_code),
      icon_key: niPres?.icon_key ?? statusIconKey(ob.status_code),
      action_label_he: vatBlockedByMaterial
        ? null
        : niSelfCell
          ? null
          : availableActions[0]?.action_label_he ?? (interaction.action_key ? (interaction.type === 'command' ? 'בצע פעולה' : 'פתח מודול') : null),
      action_label_key: vatBlockedByMaterial || niSelfCell
        ? null
        : availableActions[0]?.action_label_key ?? fallbackActionKey,
      interaction,
      available_actions: niSelfCell ? undefined : availableActions,
    };
  };
  const dueDateCell = (columnKey: string, ob: ObligationRowView | null): ClientObligationsTabResponse['table']['rows'][number]['cells'][number] => ({
    column_key: columnKey,
    kind: 'date',
    display_value: ob ? ob.due_date_display_he || ob.due_date : 'לא נדרש',
    display_value_key: ob ? undefined : CO_UI.obligations.notRequired,
    action_label_he: 'פתח מע״מ',
    action_label_key: CO_UI.obligations.openVat,
    interaction: {
      type: 'open_module',
      action_key: ob ? 'report_vat' : 'open_vat',
    },
    available_actions: [],
  });

  const materialCell = (): ClientObligationsTabResponse['table']['rows'][number]['cells'][number] => {
    const vatFrequency = String(taxSnapshot?.vat_frequency ?? '');
    const vatActive = vatFrequency === 'bi_monthly' || vatFrequency === 'דו חודשי' ? isVatBiMonthlyReportingMonth(now) : true;
    const incomeAdvancesActive = Boolean(taxSnapshot?.income_tax_advance_enabled);
    const payrollActive =
      Boolean(taxSnapshot?.income_tax_deductions_enabled) || String(taxSnapshot?.national_insurance_deductions_file_number ?? '').trim() !== '';
    const materialChecked = Boolean(profileSnapshot?.material_brought_flag);
    const incomeChecked = Boolean(profileSnapshot?.income_data_received_flag);
    const salaryChecked = Boolean(profileSnapshot?.salary_data_received_flag);
    const dayOfMonth = businessDayOfMonth(now);
    const checkbox = (
      key: 'vat' | 'income_advances' | 'payroll',
      label_he: string,
      is_active: boolean,
      is_checked: boolean,
      obligation: ObligationRowView | null
    ) => {
      const payloadBase = { obligation_id: obligation?.obligation_id ?? null };
      const requestType = key === 'vat' ? 'material' : key === 'income_advances' ? 'income' : 'salary';
      const markReceivedCommand =
        key === 'vat'
          ? 'mark_material_received'
          : key === 'income_advances'
            ? 'mark_income_data_received'
            : 'mark_salary_data_received';
      const markNotRelevantCommand =
        key === 'vat'
          ? 'mark_material_not_relevant'
          : key === 'income_advances'
            ? 'mark_income_data_not_relevant'
            : 'mark_salary_data_not_relevant';
      const shouldShowRequestIcon = is_active && !is_checked;
      const reqPriority = shouldShowRequestIcon ? requestPriorityForMissingData(key, dayOfMonth) : null;
      const reqStage = shouldShowRequestIcon ? requestStageForMissingData(dayOfMonth) : null;
      return {
        key,
        label_he,
        label_key: obligationCheckboxLabelKey(key),
        is_active,
        is_checked,
        show_request_icon: shouldShowRequestIcon,
        request_priority: reqPriority ?? undefined,
        request_stage_code: reqStage ?? undefined,
        request_text_he: reqStage ? requestTextHe(key, reqStage) : undefined,
        request_interaction: shouldShowRequestIcon
          ? {
              type: 'command' as const,
              action_key: 'request_data',
              command_type: 'send_docflow_request' as const,
              payload: { ...payloadBase, type: requestType },
            }
          : { type: 'none' as const },
        interaction: !is_active
          ? { type: 'none' as const }
          : !is_checked
            ? {
                type: 'command' as const,
                action_key: 'mark_received',
                command_type: markReceivedCommand as ClientObligationsCommandBody['type'],
                payload: payloadBase,
              }
            : { type: 'none' as const },
        available_actions: !is_active
          ? []
          : [
              {
                action_key: 'request_data',
                action_label_he: 'בקש נתונים',
                action_label_key: CO_UI.obligations.requestData,
                interaction: {
                  type: 'command' as const,
                  action_key: 'request_data',
                  command_type: 'send_docflow_request' as const,
                  payload: { ...payloadBase, type: requestType },
                },
              },
              {
                action_key: 'mark_received',
                action_label_he: 'סמן כהתקבל',
                action_label_key: CO_UI.obligations.markReceived,
                interaction: {
                  type: 'command' as const,
                  action_key: 'mark_received',
                  command_type: markReceivedCommand as ClientObligationsCommandBody['type'],
                  payload: payloadBase,
                },
              },
              {
                action_key: 'mark_not_relevant',
                action_label_he: 'סמן לא רלוונטי',
        action_label_key: CO_UI.obligations.markNotRelevantAction,
                interaction: {
                  type: 'command' as const,
                  action_key: 'mark_not_relevant',
                  command_type: markNotRelevantCommand as ClientObligationsCommandBody['type'],
                  payload: payloadBase,
                },
              },
            ],
      };
    };
    return {
      column_key: 'material',
      kind: 'multi_checkbox',
      display_value: '',
      action_label_he: null,
      interaction: { type: 'none' },
      available_actions: [],
      checkboxes: [
        checkbox('vat', 'מע"מ', vatActive, materialChecked, vat),
        checkbox('income_advances', 'מקדמות', incomeAdvancesActive, incomeChecked, incomeAdvances),
        checkbox('payroll', 'שכר', payrollActive, salaryChecked, payroll),
      ],
    };
  };

  const payrollProcessCell = (): ClientObligationsTabResponse['table']['rows'][number]['cells'][number] => {
    if (!payroll || !payrollProcessCtx) {
      return statusCell('payroll', null);
    }
    const pres = payrollProcessPresentation(payrollProcessCtx.payrollProcess);
    return {
      column_key: 'payroll',
      kind: 'status',
      display_value: pres.display_value,
      display_value_key: pres.status_label_key,
      status_code: payrollProcessCtx.payrollProcess,
      status_label_he: pres.status_label_he,
      status_label_key: pres.status_label_key,
      status_tone: pres.status_tone,
      icon_key: pres.icon_key,
      action_label_he: 'עדכון',
      action_label_key: CO_UI.obligations.update,
      interaction: { type: 'open_modal', modal_key: 'payroll_manual_modal' },
      available_actions: [],
    };
  };

  const cells = [
    payrollProcessCell(),
    materialCell(),
    statusCell('vat', vat),
    dueDateCell('vat_due_day', vat),
    statusCell('income_advances', pick((o) => o.obligation_type === 'income_tax_advance')),
    statusCell('ni', niSelf),
    (() => {
      const incomeTaxDeductionsEnabled = Boolean(taxSnapshot?.income_tax_deductions_enabled);
      if (!incomeTaxDeductionsEnabled) {
        return {
          column_key: 'ni_deductions',
          kind: 'status' as const,
          display_value: 'לא רלוונטי',
          display_value_key: CO_UI.obligations.notRelevant,
          status_code: 'not_relevant' as const,
          status_label_he: 'לא רלוונטי',
          status_label_key: CO_UI.obligations.notRelevant,
          status_tone: 'neutral' as const,
          icon_key: 'gray_dot',
          action_label_he: 'פתח מיסים',
          action_label_key: CO_UI.obligations.openTaxes,
          interaction: { type: 'open_module' as const, action_key: 'open_national_insurance_deductions' },
          available_actions: [],
        };
      }
      const fileNumber = String(taxSnapshot?.national_insurance_deductions_file_number ?? '').trim();
      const hasFileNumber = fileNumber.length > 0;
      if (!hasFileNumber) {
      return {
        column_key: 'ni_deductions',
        kind: 'status' as const,
          display_value: 'ממתין',
          display_value_key: CO_UI.obligations.waiting,
          status_code: 'missing_data' as const,
          status_label_he: 'חסר נתונים',
          status_label_key: CO_UI.obligations.missingData,
          status_tone: 'blocked' as const,
          icon_key: 'yellow_dot',
        action_label_he: 'פתח מיסים',
        action_label_key: CO_UI.obligations.openTaxes,
        interaction: { type: 'open_module' as const, action_key: 'open_national_insurance_deductions' },
          available_actions: [],
        };
      }
      if (!niDeductionsCtx) {
        return {
          column_key: 'ni_deductions',
          kind: 'status' as const,
          display_value: 'ממתין לשכר',
          display_value_key: CO_UI.obligations.waitingForPayroll,
          status_code: 'waiting_for_salary_data' as const,
          status_label_he: 'ממתין לשכר',
          status_label_key: CO_UI.obligations.waitingForPayroll,
          status_tone: 'blocked' as const,
          icon_key: 'black_dot',
          action_label_he: null,
          interaction: { type: 'none' as const },
          available_actions: [],
        };
      }
      if (niDeductionsCtx.row.paid) {
        const ndStatePaid = computeNiDeductionsState(
          niDeductionsCtx.row,
          niDeductionsCtx.periodKey,
          now,
          niDeductionsCtx.sentToEmployer
        );
        const presPaid = niDeductionsPresentation(ndStatePaid);
        if (ndStatePaid === 'not_relevant') {
          return {
            column_key: 'ni_deductions',
            kind: 'status' as const,
            display_value: presPaid.display_value,
            display_value_key: presPaid.status_label_key,
            status_code: ndStatePaid,
            status_label_he: presPaid.status_label_he,
            status_label_key: presPaid.status_label_key,
            status_tone: presPaid.status_tone,
            icon_key: presPaid.icon_key,
            action_label_he: null,
            interaction: { type: 'none' as const },
            available_actions: [],
          };
        }
        return {
          column_key: 'ni_deductions',
          kind: 'status' as const,
          display_value: presPaid.display_value,
          display_value_key: presPaid.status_label_key,
          status_code: ndStatePaid,
          status_label_he: presPaid.status_label_he,
          status_label_key: presPaid.status_label_key,
          status_tone: presPaid.status_tone,
          icon_key: presPaid.icon_key,
          action_label_he: 'עדכון',
      action_label_key: CO_UI.obligations.update,
          interaction: { type: 'open_modal' as const, modal_key: 'ni_deductions_manual_modal' as const },
          available_actions: [],
        };
      }
      if (!niDeductionsCtx.payrollReady) {
        return {
          column_key: 'ni_deductions',
          kind: 'status' as const,
          display_value: 'ממתין לשכר',
          display_value_key: CO_UI.obligations.waitingForPayroll,
          status_code: 'waiting_for_salary_data' as const,
          status_label_he: 'ממתין לשכר',
          status_label_key: CO_UI.obligations.waitingForPayroll,
          status_tone: 'blocked' as const,
          icon_key: 'black_dot',
          action_label_he: null,
          interaction: { type: 'none' as const },
          available_actions: [],
        };
      }
      const ndState = computeNiDeductionsState(
        niDeductionsCtx.row,
        niDeductionsCtx.periodKey,
        now,
        niDeductionsCtx.sentToEmployer
      );
      const pres = niDeductionsPresentation(ndState);
      if (ndState === 'not_relevant') {
        return {
          column_key: 'ni_deductions',
          kind: 'status' as const,
          display_value: pres.display_value,
          display_value_key: pres.status_label_key,
          status_code: ndState,
          status_label_he: pres.status_label_he,
          status_label_key: pres.status_label_key,
          status_tone: pres.status_tone,
          icon_key: pres.icon_key,
          action_label_he: null,
          interaction: { type: 'none' as const },
          available_actions: [],
        };
      }
      return {
        column_key: 'ni_deductions',
        kind: 'status' as const,
        display_value: pres.display_value,
        display_value_key: pres.status_label_key,
        status_code: ndState,
        status_label_he: pres.status_label_he,
        status_label_key: pres.status_label_key,
        status_tone: pres.status_tone,
        icon_key: pres.icon_key,
        action_label_he: 'עדכון',
        action_label_key: CO_UI.obligations.update,
        interaction: { type: 'open_modal' as const, modal_key: 'ni_deductions_manual_modal' as const },
        available_actions: [],
      };
    })(),
    (() => {
      const enabled = Boolean(taxSnapshot?.income_tax_deductions_enabled);
      if (!enabled) {
        return {
          column_key: 'income_tax_deductions',
          kind: 'status' as const,
          display_value: 'לא רלוונטי',
          display_value_key: CO_UI.obligations.notRelevant,
          status_code: 'not_relevant' as const,
          status_label_he: 'לא רלוונטי',
          status_label_key: CO_UI.obligations.notRelevant,
          status_tone: 'neutral' as const,
          icon_key: 'gray_dot',
          action_label_he: 'פתח מיסים',
          action_label_key: CO_UI.obligations.openTaxes,
          interaction: { type: 'open_module' as const, action_key: 'open_income_tax_deductions' },
          available_actions: [],
        };
      }
      const fileNumber = String(taxSnapshot?.income_tax_deductions_file_number ?? '').trim();
      if (!fileNumber) {
      return {
        column_key: 'income_tax_deductions',
        kind: 'status' as const,
          display_value: 'ממתין',
          display_value_key: CO_UI.obligations.waiting,
          status_code: 'missing_data' as const,
          status_label_he: 'חסר נתונים',
          status_label_key: CO_UI.obligations.missingData,
          status_tone: 'blocked' as const,
          icon_key: 'yellow_dot',
        action_label_he: 'פתח מיסים',
        action_label_key: CO_UI.obligations.openTaxes,
        interaction: { type: 'open_module' as const, action_key: 'open_income_tax_deductions' },
          available_actions: [],
        };
      }
      if (!incomeTaxDeductionsCtx) {
        return {
          column_key: 'income_tax_deductions',
          kind: 'status' as const,
          display_value: 'ממתין',
          display_value_key: CO_UI.obligations.waiting,
          status_code: 'missing_data' as const,
          status_label_he: 'חסר תדירות דיווח',
          status_label_key: CO_UI.obligations.missingReportingFrequency,
          status_tone: 'blocked' as const,
          icon_key: 'yellow_dot',
          action_label_he: 'פתח מיסים',
          action_label_key: CO_UI.obligations.openTaxes,
          interaction: { type: 'open_module' as const, action_key: 'open_income_tax_deductions' },
          available_actions: [],
        };
      }
      const cell = resolveIncomeTaxDeductionsCell(incomeTaxDeductionsCtx);
      const openItdModal =
        incomeTaxDeductionsCtx.requirement.is_required && cell.state !== 'itd_not_required';
      return {
        column_key: 'income_tax_deductions',
        kind: 'status' as const,
        display_value: cell.display_value,
        display_value_key: cell.status_label_key,
        status_code: cell.state,
        status_label_he: cell.status_label_he,
        status_label_key: cell.status_label_key,
        status_tone: cell.status_tone,
        icon_key: cell.icon_key,
        action_label_he: openItdModal ? 'עדכון' : 'פתח מיסים',
        action_label_key: openItdModal ? CO_UI.obligations.update : CO_UI.obligations.openTaxes,
        interaction: openItdModal
          ? { type: 'open_modal' as const, modal_key: 'income_tax_deductions_manual_modal' as const }
          : { type: 'open_module' as const, action_key: 'open_income_tax_deductions' },
        available_actions: [],
      };
    })(),
    (() => {
      const ndState =
        niDeductionsCtx && (niDeductionsCtx.row.paid || niDeductionsCtx.payrollReady)
          ? computeNiDeductionsState(niDeductionsCtx.row, niDeductionsCtx.periodKey, now, niDeductionsCtx.sentToEmployer)
          : null;
      const priorityInputs: ObligationStatus[] = [
        pick((o) => o.obligation_type === 'vat_report')?.status_code ?? 'not_relevant',
        payrollProcessCtx ? payrollProcessToPriorityStatus(payrollProcessCtx.payrollProcess) : 'not_relevant',
        pick((o) => o.obligation_type === 'income_tax_advance')?.status_code ?? 'not_relevant',
      ];
      if (niSelf) priorityInputs.push(niSelfEmployedPriorityStatus(niSelf, todayYmd));
      if (ndState) priorityInputs.push(niDeductionsStateToPriorityStatus(ndState));
      const scoringStates = cellsToPriorityState(priorityInputs);
      return {
        column_key: 'priority',
        kind: 'status' as const,
        display_value: scoringStates.label_he,
        display_value_key: scoringStates.label_key,
        status_label_he: scoringStates.label_he,
        status_label_key: scoringStates.label_key,
        status_tone: scoringStates.tone,
        icon_key: scoringStates.icon_key,
        action_label_he: 'הצג משימות',
        action_label_key: CO_UI.obligations.showTasks,
        priority_code: scoringStates.code,
        interaction: { type: 'open_module' as const, action_key: 'open_tasks' },
        available_actions: [],
      };
    })(),
  ];

  return {
    columns,
    rows: [
      {
        row_key: rowPeriod ? `period:${rowPeriod.period_key}` : 'period:none',
        period_key: rowPeriod?.period_key ?? '',
        period_display_he: rowPeriod?.period_display_he ?? '—',
        cells,
      },
    ],
  };
}

function obligationActionList(obligationType: string): Array<{ action_key: string; label_he: string; label_key?: string }> {
  if (obligationType === 'vat_report') {
    return [
      { action_key: 'open_documents', label_he: 'פתח מסמכים', label_key: CO_UI.obligations.openDocuments },
      { action_key: 'request_documents', label_he: 'בקש מסמכים מהלקוח', label_key: CO_UI.obligations.requestDocumentsFromClient },
      { action_key: 'mark_reported', label_he: 'סמן כהוגש', label_key: CO_UI.obligations.markSubmitted },
    ];
  }
  if (obligationType === 'payroll_data') {
    return [
      { action_key: 'open_payroll', label_he: 'פתח שכר', label_key: CO_UI.obligations.openPayroll },
      { action_key: 'request_salary_data', label_he: 'בקש נתוני שכר', label_key: CO_UI.obligations.requestSalaryData },
    ];
  }
  return [{ action_key: 'open_related_module', label_he: 'פתח מודול קשור', label_key: CO_UI.obligations.openRelatedModule }];
}

function taskSuggestedActionByType(taskType: string): { action_key: string; label_he: string } | null {
  switch (taskType) {
    case 'verify_report_submitted':
      return { action_key: 'open_obligations', label_he: 'פתח התחייבויות' };
    case 'ask_why_no_salary_data':
      return { action_key: 'open_payroll', label_he: 'פתח שכר' };
    case 'recurring_missing_income_data':
      return { action_key: 'open_income_tax', label_he: 'בדוק הכנסות' };
    case 'call_client_missing_material':
      return { action_key: 'open_obligations', label_he: 'פתח התחייבויות' };
    default:
      return null;
  }
}

type RelevantObligationInput = {
  obligation_type: string;
  period_key: string;
  due_date: string | null;
  related_module: string;
  computed_status: ObligationStatus;
};

function vatDueDateFromPeriod(
  reportingEndYear: number,
  reportingEndMonth: number,
  vatDueType: string | null
): string {
  const dueDay = vatDueType === 'pcn' ? 23 : 19;
  const due = shiftUtcMonth(reportingEndYear, reportingEndMonth, 1);
  const dueMonth = due.month;
  const dueYear = due.year;
  return `${dueYear}-${String(dueMonth).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`;
}

function annualDueDate(now: Date): string {
  const y = Number(businessYmd(now).slice(0, 4));
  return `${y}-05-31`;
}

function parseDeductionFileClosureRows(
  rows: Array<{ file_kind?: string; from_period_key?: string; to_period_key?: string | null }> | null | undefined,
): Record<DeductionFileKind, DeductionFileClosureInterval[]> {
  const out: Record<DeductionFileKind, DeductionFileClosureInterval[]> = {
    income_tax_deductions: [],
    national_insurance_deductions: [],
  };
  for (const row of rows ?? []) {
    const kind = String(row.file_kind ?? '');
    const from = String(row.from_period_key ?? '');
    if (kind !== 'income_tax_deductions' && kind !== 'national_insurance_deductions') continue;
    if (!from) continue;
    out[kind].push({
      from_period_key: from,
      to_period_key: row.to_period_key ?? null,
    });
  }
  return out;
}

async function loadVatHandlingRevisionsForClient(
  orgId: string,
  clientId: string,
): Promise<VatHandlingRevision[]> {
  const { data, error } = await supabaseAdmin
    .from('client_vat_handling_revisions')
    .select('effective_from_period_key, handling')
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  if (error) {
    if (isSupabaseMissingTableError(error, 'client_vat_handling_revisions')) return [];
    throw new AppError(500, error.message ?? 'vat handling revisions read failed', 'SUPABASE_ERROR');
  }
  return ((data ?? []) as Array<{ effective_from_period_key?: string; handling?: string }>).map((row) => ({
    effective_from_period_key: String(row.effective_from_period_key ?? ''),
    handling: row.handling === 'external' ? 'external' : 'office',
  }));
}

async function buildRelevantObligations(orgId: string, clientId: string, now: Date): Promise<RelevantObligationInput[]> {
  const [{ data: profRow }, { data: taxRow }, { data: clientRow }, intervalRes, deductionClosureRes, vatHandlingRevisions] = await Promise.all([
    supabaseAdmin
      .from('client_operational_profiles')
      .select('business_type,payroll_flag,material_brought_flag,salary_data_received_flag,income_data_received_flag')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_tax_settings')
      .select(
        'vat_type,vat_frequency,vat_due_type,income_tax_advance_enabled,income_tax_advance_frequency,income_tax_advance_handling,income_tax_deductions_enabled,income_tax_deductions_file_number,income_tax_deductions_frequency,income_tax_deductions_handling,national_insurance_type,national_insurance_monthly_amount,national_insurance_standing_order_until,national_insurance_deductions_file_number'
      )
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('clients')
      .select('status, ended_at, is_archived')
      .eq('organization_id', orgId)
      .eq('id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_operations_office_inactivity_periods')
      .select('from_period_key, to_period_key')
      .eq('organization_id', orgId)
      .eq('client_id', clientId),
    supabaseAdmin
      .from('client_operations_deduction_file_closure_periods')
      .select('file_kind, from_period_key, to_period_key')
      .eq('organization_id', orgId)
      .eq('client_id', clientId),
    loadVatHandlingRevisionsForClient(orgId, clientId),
  ]);

  const p = (profRow ?? {}) as Record<string, unknown>;
  const t = (taxRow ?? {}) as Record<string, unknown>;
  const out: RelevantObligationInput[] = [];
  const dueLookups: Array<Promise<RelevantObligationInput | null>> = [];
  const mm = monthKey(now);
  const deductionClosures = deductionClosureRes.error
    ? parseDeductionFileClosureRows([])
    : parseDeductionFileClosureRows(
        (deductionClosureRes.data ?? []) as Array<{
          file_kind?: string;
          from_period_key?: string;
          to_period_key?: string | null;
        }>,
      );
  const itdClosedThisMonth = deductionFileClosedForPeriod(mm, deductionClosures.income_tax_deductions);
  const bothDeductionFilesClosedThisMonth =
    itdClosedThisMonth &&
    deductionFileClosedForPeriod(mm, deductionClosures.national_insurance_deductions);
  const day = businessDayOfMonth(now);
  const materialBrought = Boolean(p.material_brought_flag);
  const salaryReceived = Boolean(p.salary_data_received_flag);
  const incomeReceived = Boolean(p.income_data_received_flag);
  const businessType = String(p.business_type ?? '');

  if (String(t.vat_type ?? '') === 'yes') {
    const vatFrequency = String(t.vat_frequency ?? '');
    const operationalPeriodKey = businessPreviousMonthKey(now);
    if (
      shouldSkipVatOfficeWorkForHandling({
        periodKey: operationalPeriodKey,
        revisions: vatHandlingRevisions,
      }) ||
      !officeResponsibleForReportingFamilyInPeriod({
        family: 'vat',
        periodKey: operationalPeriodKey,
        openPeriodKey: operationalPeriodKey,
        vatRevisions: vatHandlingRevisions,
      })
    ) {
      // ADDITIVE: טיפול חיצוני for this period — do not invent office VAT work.
    } else {
    const identity = vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: vatFrequency,
      operational_period_key: operationalPeriodKey,
    });
    const calendarLookup = resolveVatCalendarLookupPeriodKey({
      vat_frequency: vatFrequency,
      operational_period_key: operationalPeriodKey,
    });
    if (identity) {
      const missingMaterialState: ObligationStatus = day > 6 ? 'missing_data' : 'waiting_for_material';
      const status: ObligationStatus = materialBrought ? 'ready_to_report' : missingMaterialState;
      dueLookups.push(
        (async () => {
          const due =
            calendarLookup
              ? await resolveOfficialFilingDueDateIso({
                  organizationId: orgId,
                  kind: 'vat',
                  reportingPeriodKey: calendarLookup,
                  vat_type: String(t.vat_type ?? ''),
                  vat_due_type: (t.vat_due_type as string | null) ?? null,
                  vat_frequency: vatFrequency,
                  asOfDate: businessYmd(now),
                })
              : null;
          return {
            obligation_type: 'vat_report',
            period_key: identity.period_key,
            due_date: due,
            related_module: 'vat',
            computed_status: status,
          };
        })(),
      );
    }
    }
  }

  if (isOsekPaturBusinessType(businessType) || String(t.vat_type ?? '') === 'patur') {
    const previousMonthKey = businessPreviousMonthKey(now);
    if (isVatPaturApplicableForOperationalPeriod(previousMonthKey)) {
      const taxYear = osekPaturDeclarationTaxYear(previousMonthKey);
      if (taxYear != null) {
        out.push({
          obligation_type: 'exempt_declaration',
          period_key: String(taxYear),
          due_date: null,
          related_module: 'vat',
          computed_status: 'ready_to_report',
        });
      }
    }
  }

  const hasDeductionsFile = String(t.income_tax_deductions_file_number ?? '').trim() !== '';
  if (
    (hasDeductionsFile || Boolean(p.payroll_flag)) &&
    (!bothDeductionFilesClosedThisMonth || Boolean(p.payroll_flag))
  ) {
    const due = `${mm}-10`;
    const status: ObligationStatus = salaryReceived ? 'ready_to_process' : day >= 10 ? 'missing_data' : 'waiting_for_salary_data';
    out.push({
      obligation_type: 'payroll_data',
      period_key: mm,
      due_date: due,
      related_module: 'payroll',
      computed_status: status,
    });
  }

  if (
    Boolean(t.income_tax_advance_enabled) &&
    !isIncomeTaxAdvanceExternalHandling(String(t.income_tax_advance_handling ?? '')) &&
    officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_advance',
      periodKey: mm,
      openPeriodKey: businessPreviousMonthKey(now),
      incomeTaxAdvance: {
        liveHandling: String(t.income_tax_advance_handling ?? ''),
        snapshotApplicable: null,
        configured: true,
        frequencyDue: true,
      },
    })
  ) {
    const status: ObligationStatus = incomeReceived ? 'ready_to_report' : day >= 10 ? 'missing_data' : 'waiting_for_income_data';
    dueLookups.push(
      (async () => {
        const due = await resolveOfficialFilingDueDateIso({
          organizationId: orgId,
          kind: 'income_tax_advance',
          reportingPeriodKey: mm,
          income_tax_advance_enabled: true,
          asOfDate: businessYmd(now),
        });
        if (!due) return null;
        return {
          obligation_type: 'income_tax_advance',
          period_key: mm,
          due_date: due,
          related_module: 'tax',
          computed_status: status,
        };
      })(),
    );
  }

  {
    const hasItdFile = String(t.income_tax_deductions_file_number ?? '').trim() !== '';
    if (
      Boolean(t.income_tax_deductions_enabled) &&
      hasItdFile &&
      !itdClosedThisMonth &&
      !isIncomeTaxDeductionsExternalHandling(String(t.income_tax_deductions_handling ?? '')) &&
      officeResponsibleForReportingFamilyInPeriod({
        family: 'income_tax_deductions',
        periodKey: mm,
        openPeriodKey: businessPreviousMonthKey(now),
        incomeTaxDeductionsLiveHandling: String(t.income_tax_deductions_handling ?? ''),
      })
    ) {
      const freq = normalizeIncomeTaxDeductionsFrequency(String(t.income_tax_deductions_frequency ?? ''));
      if (freq) {
        const req = resolveIncomeTaxDeductionsRequirement(now, freq);
        if (req.is_required) {
          const calendarPeriod = resolveIncomeTaxDeductionsOperationalReportingPeriodKey({
            frequency: freq,
            now,
          });
          if (calendarPeriod.applicable && calendarPeriod.reporting_period_key) {
            const reportingPeriodKey = calendarPeriod.reporting_period_key;
            const periodKey = req.period_key;
            dueLookups.push(
              (async () => {
                const due = await resolveOfficialFilingDueDateIso({
                  organizationId: orgId,
                  kind: 'income_tax_deductions',
                  reportingPeriodKey,
                  asOfDate: businessYmd(now),
                });
                if (!due) return null;
                return {
                  obligation_type: 'income_tax_deductions',
                  period_key: periodKey,
                  due_date: due,
                  related_module: 'tax',
                  computed_status: 'ready_to_process',
                };
              })(),
            );
          }
        }
      }
    }
  }

  const niType = String(t.national_insurance_type ?? '');
  const niEnabled = niType === 'yes' || niType === 'כן';
  if (niEnabled) {
    const due = `${mm}-15`;
    out.push({
      obligation_type: 'national_insurance_self_employed_payment',
      period_key: mm,
      due_date: due,
      related_module: 'tax',
      computed_status: 'not_paid',
    });
  }

  // annual_report: Owner Reporting Calendar has no annual obligation key.
  // Do not invent May 31. Gap is explicit not_configured on the annual tab.

  if (dueLookups.length) {
    for (const item of await Promise.all(dueLookups)) {
      if (item) out.push(item);
    }
  }
  const office = (clientRow ?? {}) as { status?: string | null; ended_at?: string | null; is_archived?: boolean };
  if (office.is_archived) return [];
  const intervals: OfficeInactivityInterval[] = [];
  if (intervalRes.error) {
    if (!isSupabaseMissingTableError(intervalRes.error, 'client_operations_office_inactivity_periods')) {
      throw new AppError(500, intervalRes.error.message ?? 'office inactivity read failed', 'SUPABASE_ERROR');
    }
  } else {
    for (const row of intervalRes.data ?? []) {
      const from = String((row as { from_period_key?: string }).from_period_key ?? '');
      if (!from) continue;
      intervals.push({
        from_period_key: from,
        to_period_key: (row as { to_period_key?: string | null }).to_period_key ?? null,
      });
    }
  }
  return out.filter(
    (item) =>
      !shouldSkipNewOfficeWorkForPeriod({
        periodKey: item.period_key,
        intervals,
        ended_at: office.ended_at ?? null,
        status: office.status ?? null,
      }),
  );
}

async function loadNiSelfEmployedRelevantObligation(
  orgId: string,
  clientId: string,
  now: Date
): Promise<RelevantObligationInput | null> {
  const relevant = await buildRelevantObligations(orgId, clientId, now);
  return relevant.find((r) => r.obligation_type === 'national_insurance_self_employed_payment') ?? null;
}

async function upsertNiSelfEmployedRowFromRelevant(
  orgId: string,
  clientId: string,
  niRel: RelevantObligationInput,
  status: ObligationStatus,
  nowIso: string
): Promise<void> {
  const { data: row } = await supabaseAdmin
    .from('client_obligations')
    .select('docflow_message_sent_at, last_reported_at')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('obligation_type', niRel.obligation_type)
    .eq('period_key', niRel.period_key)
    .maybeSingle();
  const r = row as Record<string, unknown> | null;
  const closeNow = status === 'reported_and_paid';
  const { error: upErr } = await supabaseAdmin.from('client_obligations').upsert(
    {
      organization_id: orgId,
      client_id: clientId,
      obligation_type: niRel.obligation_type,
      period_key: niRel.period_key,
      due_date: niRel.due_date,
      status,
      blocking_reason: null,
      docflow_message_sent_at: (r?.docflow_message_sent_at as string | null) ?? null,
      last_reported_at: (r?.last_reported_at as string | null) ?? null,
      related_module: niRel.related_module,
      is_active: true,
      closed_at: closeNow ? nowIso : null,
      updated_at: nowIso,
    },
    { onConflict: 'organization_id,client_id,obligation_type,period_key' }
  );
  if (upErr) throw new AppError(500, upErr.message ?? 'client_obligations upsert failed', 'SUPABASE_ERROR');
}

export async function recomputeClientObligationsAndTasks(
  ctx: RequestContext,
  clientId: string,
  now: Date = new Date(),
  effectiveOperationalPeriodKey?: string | null,
): Promise<void> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  await recomputeClientObligationsAndTasksForOrg(
    ctx,
    orgId,
    clientId,
    now,
    effectiveOperationalPeriodKey,
  );
}

async function recomputeClientObligationsAndTasksForOrg(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  now: Date,
  effectiveOperationalPeriodKey?: string | null,
): Promise<void> {
  const profileP = supabaseAdmin
    .from('client_operational_profiles')
    .select('material_brought_flag')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  const currentP = supabaseAdmin
    .from('client_obligations')
    .select('*')
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  const relevant = await patchIncomeTaxDeductionsComputedStatuses(
    orgId,
    clientId,
    now,
    await buildRelevantObligations(orgId, clientId, now),
  );
  const [{ data: profileRow }, { data: currentRows, error }] = await Promise.all([profileP, currentP]);
  const materialBrought = Boolean((profileRow as Record<string, unknown> | null)?.material_brought_flag);
  if (error) throw new AppError(500, error.message ?? 'client_obligations read failed', 'SUPABASE_ERROR');
  const current = (currentRows ?? []) as Array<Record<string, unknown>>;
  const keyOf = (o: { obligation_type: string; period_key: string }) => `${o.obligation_type}::${o.period_key}`;
  const currentByKey = new Map<string, Record<string, unknown>>(current.map((r) => [keyOf({ obligation_type: String(r.obligation_type), period_key: String(r.period_key) }), r]));
  // HISTORICAL_OBLIGATION_PRESERVATION: upsert only the current relevant set.
  // Previous period identities stay untouched — do not deactivate, delete, or
  // overwrite them merely because a newer period is now current.

  const upsertPayloads: Array<Record<string, unknown>> = [];
  const workEngineEmits: Array<() => Promise<void>> = [];
  for (const rel of relevant) {
    const row = currentByKey.get(keyOf(rel));
    const existingStatus = row ? (String(row.status) as ObligationStatus) : null;
    const commandOwned =
      existingStatus === 'reported' ||
      existingStatus === 'reported_late' ||
      existingStatus === 'reported_and_paid' ||
      existingStatus === 'not_reported' ||
      existingStatus === 'pending_payment_confirmation' ||
      existingStatus === 'paid_on_time' ||
      existingStatus === 'paid_late' ||
      existingStatus === 'not_paid' ||
      existingStatus === 'not_relevant';
    const vatPrerequisiteMissing = rel.obligation_type === 'vat_report' && !materialBrought;
    const keepCommandOwned =
      commandOwned && existingStatus ? !(vatPrerequisiteMissing && isVatReportingPipelineStatus(existingStatus)) : false;
    let status = keepCommandOwned && existingStatus ? existingStatus : rel.computed_status;
    const docflowSentAt = (row?.docflow_message_sent_at as string | null) ?? null;
    if (
      !keepCommandOwned &&
      (status === 'waiting_for_material' || status === 'waiting_for_salary_data' || status === 'waiting_for_income_data') &&
      docflowSentAt
    ) {
      status = 'waiting_client_response';
    }
    if (vatPrerequisiteMissing && isVatReportingPipelineStatus(status)) {
      status = docflowSentAt ? 'waiting_client_response' : rel.computed_status;
    }
    const closeNow = status === 'reported_and_paid';
    const nextBlockingReason = status === 'missing_data' ? 'חסר חומר מהלקוח' : null;

    upsertPayloads.push({
      organization_id: orgId,
      client_id: clientId,
      obligation_type: rel.obligation_type,
      period_key: rel.period_key,
      due_date: rel.due_date,
      status,
      blocking_reason: nextBlockingReason,
      docflow_message_sent_at: docflowSentAt,
      last_reported_at: (row?.last_reported_at as string | null) ?? null,
      related_module: rel.related_module,
      is_active: true,
      closed_at: closeNow ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    });

    // Stage 3C — Work Engine bridge.
    // Emit ONLY on transition into `missing_data` for an allowlisted
    // obligation_type. The bridge maps obligation_type → Stage 3B event_type
    // and routes through `intakeWorkEvent`. The bridge is fire-and-forget:
    // any failure is logged but does NOT affect the obligations/tasks flow.
    if (status === 'missing_data' && existingStatus !== 'missing_data') {
      const obligationType = rel.obligation_type;
      const periodKey = rel.period_key;
      const dueDate = rel.due_date ?? null;
      workEngineEmits.push(async () => {
        await emitObligationDocumentsMissingIfMapped({
          ctx,
          orgId,
          clientId,
          obligationType,
          periodKey,
          dueDate,
          blockingReason: nextBlockingReason,
        });
        if (obligationType === 'payroll_data' && periodKey) {
          await syncPayrollMaterialWorkEvent(ctx, orgId, clientId, periodKey);
        }
        if (obligationType === 'vat_report' && periodKey) {
          await syncVatMaterialWorkEvent(ctx, orgId, clientId, periodKey);
        }
      });
    }
  }

  if (upsertPayloads.length) {
    const { error: upErr } = await supabaseAdmin
      .from('client_obligations')
      .upsert(upsertPayloads, { onConflict: 'organization_id,client_id,obligation_type,period_key' });
    if (upErr) throw new AppError(500, upErr.message ?? 'client_obligations upsert failed', 'SUPABASE_ERROR');
  }
  if (workEngineEmits.length) {
    await Promise.all(workEngineEmits.map((run) => run()));
  }

  await excludeIncomeTaxDeductionsOfficeObligationForExternalHandling({
    ctx,
    orgId,
    clientId,
    now,
  });
  await excludeIncomeTaxAdvanceOfficeObligationForExternalHandling({
    ctx,
    orgId,
    clientId,
    now,
    operationalPeriodKey: effectiveOperationalPeriodKey,
  });
  await syncTasksFromObligations(orgId, clientId, now);
}

function taskTypeByState(
  status: ObligationStatus,
  obligationType: string
): { task_type: string; title_he: string; action: string } {
  if (status === 'missing_data') {
    if (obligationType === 'payroll_data') return { task_type: 'missing_salary_data', title_he: 'חסרים נתוני שכר', action: 'פתח שכר' };
    if (obligationType === 'income_tax_advance') return { task_type: 'missing_income_data', title_he: 'חסרות הכנסות למקדמות', action: 'בדוק הכנסות' };
    return { task_type: 'missing_material', title_he: 'חסר חומר מהלקוח', action: 'פתח מסמכים' };
  }
  if (status === 'not_reported') return { task_type: 'not_reported', title_he: 'לא דווח', action: 'פתח התחייבויות' };
  if (status === 'reported_late') return { task_type: 'reported_late', title_he: 'הוגש באיחור', action: 'פתח התחייבויות' };
  if (status === 'not_paid') return { task_type: 'ni_not_paid', title_he: 'ביטוח לאומי לא שולם', action: 'בדוק עם הלקוח' };
  if (status === 'paid_late') return { task_type: 'ni_not_paid', title_he: 'ביטוח לאומי לא שולם (באיחור)', action: 'בדוק עם הלקוח' };
  if (status === 'pending_payment_confirmation') return { task_type: 'payment_pending_confirmation', title_he: 'ממתין לאישור תשלום', action: 'בדוק תשלום' };
  if (status === 'waiting_client_response' || status.startsWith('waiting_for_')) {
    return { task_type: 'waiting_client_response', title_he: 'ממתין לתשובת לקוח', action: 'בצע מעקב לקוח' };
  }
  return { task_type: 'none', title_he: 'ללא פעולה', action: '—' };
}

async function syncTasksFromObligations(orgId: string, clientId: string, now: Date): Promise<void> {
  const [{ data: obligations }, { data: profile }, { data: tasks }] = await Promise.all([
    supabaseAdmin
      .from('client_obligations')
      .select('id,obligation_type,due_date,status,blocking_reason,is_active')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('is_active', true),
    supabaseAdmin
      .from('client_operational_profiles')
      .select('assigned_handler_user_id,material_brought_flag,salary_data_received_flag,income_data_received_flag')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_tasks')
      .select('id,source_id,task_type,status')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('source_type', 'obligation'),
  ]);

  const p = (profile ?? {}) as Record<string, unknown>;
  const existingTasks = (tasks ?? []) as Array<{ id: string; source_id: string | null; task_type: string; status: string }>;
  const obligationsRows = (obligations ?? []) as Array<Record<string, unknown>>;
  const taskByProblem = new Map<string, { id: string; status: string }>();
  for (const t of existingTasks) {
    if (!t.source_id) continue;
    const k = `${t.source_id}::${t.task_type}`;
    if (!taskByProblem.has(k)) taskByProblem.set(k, { id: t.id, status: t.status });
  }

  const nowIso = now.toISOString();
  const resolvedAt = new Date().toISOString();
  const resolveIds: string[] = [];
  const fieldUpdates: Array<{
    id: string;
    title_he: string;
    description_he: string | null;
    priority_score: number;
    priority_level: string;
    due_at: string | null;
  }> = [];
  const inserts: Array<Record<string, unknown>> = [];
  const insertedSourceActionPatches: Array<{ source_id: string; action: string }> = [];

  for (const ob of obligationsRows) {
    const obId = String(ob.id);
    const status = String(ob.status) as ObligationStatus;
    const actionable =
      status === 'missing_data' ||
      status === 'not_reported' ||
      status === 'reported_late' ||
      status === 'not_paid' ||
      status === 'paid_late' ||
      status === 'pending_payment_confirmation' ||
      status === 'waiting_client_response' ||
      status.startsWith('waiting_for_');
    const hasMissingData =
      !Boolean(p.material_brought_flag) || !Boolean(p.salary_data_received_flag) || !Boolean(p.income_data_received_flag);
    const priorityScore = computePriorityScore(status, String(ob.obligation_type), hasMissingData);
    const priorityLevel = scoreToLevel(priorityScore);
    const dueDay = isoDateOnlyOrNull(ob.due_date);
    const due_at = dueDay ? `${dueDay}T00:00:00.000Z` : null;
    const { task_type, title_he, action } = taskTypeByState(status, String(ob.obligation_type));
    const key = `${obId}::${task_type}`;
    const existing = taskByProblem.get(key);

    if (!actionable) {
      for (const [k, ex] of taskByProblem.entries()) {
        if (!k.startsWith(`${obId}::`)) continue;
        if (ex.status !== 'open' && ex.status !== 'snoozed') continue;
        resolveIds.push(ex.id);
      }
      continue;
    }

    if (existing && (existing.status === 'open' || existing.status === 'snoozed')) {
      fieldUpdates.push({
        id: existing.id,
        title_he,
        description_he: (ob.blocking_reason as string | null) ?? null,
        priority_score: priorityScore,
        priority_level: priorityLevel,
        due_at,
      });
      continue;
    }

    inserts.push({
      organization_id: orgId,
      assignee_user_id: (p.assigned_handler_user_id as string | null) ?? null,
      client_id: clientId,
      source_type: 'obligation',
      source_id: obId,
      task_type,
      title_he,
      description_he: action,
      priority_score: priorityScore,
      priority_level: priorityLevel,
      due_at,
      status: 'open',
      resolved_at: null,
    });
    insertedSourceActionPatches.push({ source_id: obId, action });
  }

  const writes: Array<PromiseLike<unknown>> = [];
  if (resolveIds.length) {
    writes.push(
      supabaseAdmin
        .from('client_tasks')
        .update({ status: 'resolved', resolved_at: resolvedAt, updated_at: resolvedAt })
        .in('id', resolveIds)
        .eq('organization_id', orgId)
        .then((res) => {
          if (res.error) throw new AppError(500, res.error.message ?? 'client_tasks resolve failed', 'SUPABASE_ERROR');
        }),
    );
  }
  for (const patch of fieldUpdates) {
    writes.push(
      supabaseAdmin
        .from('client_tasks')
        .update({
          title_he: patch.title_he,
          description_he: patch.description_he,
          priority_score: patch.priority_score,
          priority_level: patch.priority_level,
          due_at: patch.due_at,
          updated_at: resolvedAt,
        })
        .eq('id', patch.id)
        .eq('organization_id', orgId)
        .then((res) => {
          if (res.error) throw new AppError(500, res.error.message ?? 'client_tasks update failed', 'SUPABASE_ERROR');
        }),
    );
  }
  if (inserts.length) {
    writes.push(
      supabaseAdmin
        .from('client_tasks')
        .insert(inserts)
        .then((res) => {
          if (res.error) throw new AppError(500, res.error.message ?? 'client_tasks insert failed', 'SUPABASE_ERROR');
        }),
    );
  }
  await Promise.all(writes);
  if (insertedSourceActionPatches.length) {
    await Promise.all(
      insertedSourceActionPatches.map((patch) =>
        supabaseAdmin
          .from('client_tasks')
          .update({ updated_at: nowIso, description_he: patch.action })
          .eq('organization_id', orgId)
          .eq('client_id', clientId)
          .eq('source_type', 'obligation')
          .eq('source_id', patch.source_id)
          .eq('status', 'open')
          .then((res) => {
            if (res.error) {
              throw new AppError(500, res.error.message ?? 'client_tasks action patch failed', 'SUPABASE_ERROR');
            }
          }),
      ),
    );
  }
}

export type EnsurePeriodVatObligationResult = {
  obligation_id: string | null;
  period_key: string | null;
  created: boolean;
  updated: boolean;
};

/**
 * Named command: VAT obligation for one explicit operational period.
 * Independent of previous/next tabs. Does not run recompute (wall-clock previous month).
 * Does not deactivate or overwrite other identities, filed statuses, or payments.
 * Due date comes only from Reporting Calendar filing_due_date — never invented 19/23.
 */
export async function ensureClientOperationsPeriodVatObligation(
  ctx: RequestContext,
  input: { clientId: string; operationalPeriodKey: string; now?: Date },
): Promise<EnsurePeriodVatObligationResult> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, input.clientId);
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const empty: EnsurePeriodVatObligationResult = {
    obligation_id: null,
    period_key: null,
    created: false,
    updated: false,
  };

  const [{ data: taxRow }, { data: profileRow }] = await Promise.all([
    supabaseAdmin
      .from('client_tax_settings')
      .select('vat_type,vat_frequency,vat_due_type')
      .eq('organization_id', orgId)
      .eq('client_id', input.clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_operational_profiles')
      .select('material_brought_flag, business_type')
      .eq('organization_id', orgId)
      .eq('client_id', input.clientId)
      .maybeSingle(),
  ]);
  const tax = (taxRow ?? {}) as Record<string, unknown>;
  const canonicalVat = canonicalVatFromBusinessType({
    business_type: (profileRow as { business_type?: string | null } | null)?.business_type,
    vat_type: (tax.vat_type as string | null) ?? null,
    vat_frequency: (tax.vat_frequency as string | null) ?? null,
  });
  if (canonicalVat.vat_type === 'patur') {
    const taxYear = osekPaturDeclarationTaxYear(input.operationalPeriodKey);
    if (taxYear == null) return empty;
    const periodKey = String(taxYear);
    const { data: existingExempt, error: existingExemptError } = await supabaseAdmin
      .from('client_obligations')
      .select('id')
      .eq('organization_id', orgId)
      .eq('client_id', input.clientId)
      .eq('obligation_type', 'exempt_declaration')
      .eq('period_key', periodKey)
      .maybeSingle();
    if (existingExemptError) {
      throw new AppError(500, existingExemptError.message ?? 'client_obligations read failed', 'SUPABASE_ERROR');
    }
    if (existingExempt) {
      return {
        obligation_id: String((existingExempt as { id: string }).id),
        period_key: periodKey,
        created: false,
        updated: false,
      };
    }
    if (!isVatPaturApplicableForOperationalPeriod(input.operationalPeriodKey)) {
      return { ...empty, period_key: periodKey };
    }
    const { data: insertedExempt, error: insertExemptError } = await supabaseAdmin
      .from('client_obligations')
      .insert({
        organization_id: orgId,
        client_id: input.clientId,
        obligation_type: 'exempt_declaration',
        period_key: periodKey,
        due_date: null,
        status: 'ready_to_report',
        blocking_reason: null,
        docflow_message_sent_at: null,
        last_reported_at: null,
        related_module: 'vat',
        is_active: true,
        closed_at: null,
        updated_at: nowIso,
      })
      .select('id')
      .single();
    if (insertExemptError?.code === '23505') {
      const raced = await supabaseAdmin
        .from('client_obligations')
        .select('id')
        .eq('organization_id', orgId)
        .eq('client_id', input.clientId)
        .eq('obligation_type', 'exempt_declaration')
        .eq('period_key', periodKey)
        .maybeSingle();
      if (raced.data) {
        return {
          obligation_id: String((raced.data as { id: string }).id),
          period_key: periodKey,
          created: false,
          updated: false,
        };
      }
    }
    if (insertExemptError) {
      throw new AppError(500, insertExemptError.message ?? 'client_obligations insert failed', 'SUPABASE_ERROR');
    }
    const exemptId = insertedExempt ? String((insertedExempt as { id: string }).id) : null;
    if (!exemptId) return { ...empty, period_key: periodKey };
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_obligations',
      entityId: exemptId,
      action: AUDIT_ACTIONS.CLIENT_OPERATIONS_PERIOD_VAT_OBLIGATION_ENSURED,
      payload: {
        client_id: input.clientId,
        operational_period_key: input.operationalPeriodKey,
        period_key: periodKey,
        obligation_type: 'exempt_declaration',
        created: true,
        updated: false,
      },
    });
    return {
      obligation_id: exemptId,
      period_key: periodKey,
      created: true,
      updated: false,
    };
  }
  if (String(canonicalVat.vat_type ?? '') !== 'yes') return empty;

  const vatFrequency = String(canonicalVat.vat_frequency ?? '');
  const identity = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: vatFrequency,
    operational_period_key: input.operationalPeriodKey,
    vat_type: canonicalVat.vat_type,
  });
  if (!identity) return empty;

  const loadExisting = async () =>
    supabaseAdmin
      .from('client_obligations')
      .select('id, status, is_active, due_date, last_reported_at, closed_at')
      .eq('organization_id', orgId)
      .eq('client_id', input.clientId)
      .eq('obligation_type', 'vat_report')
      .eq('period_key', identity.period_key)
      .maybeSingle();

  const { data: existing, error: existingError } = await loadExisting();
  if (existingError) {
    throw new AppError(500, existingError.message ?? 'client_obligations read failed', 'SUPABASE_ERROR');
  }

  const finishExisting = (
    row: Record<string, unknown>,
  ): EnsurePeriodVatObligationResult => {
    // INACTIVE_OBLIGATION_PRESERVED: legacy recompute deactivated identities that
    // left the wall-clock relevant set. Do not auto-reactivate; do not mutate
    // filed status, payments, or documents.
    return {
      obligation_id: String(row.id),
      period_key: identity.period_key,
      created: false,
      updated: false,
    };
  };

  if (existing) return finishExisting(existing as Record<string, unknown>);

  const calendarLookup = resolveVatCalendarLookupPeriodKey({
    vat_frequency: vatFrequency,
    operational_period_key: input.operationalPeriodKey,
  });
  const due = calendarLookup
    ? await resolveOfficialFilingDueDateIso({
        organizationId: orgId,
        kind: 'vat',
        reportingPeriodKey: calendarLookup,
        vat_type: String(tax.vat_type ?? ''),
        vat_due_type: (tax.vat_due_type as string | null) ?? null,
        vat_frequency: vatFrequency,
        asOfDate: businessYmd(now),
      })
    : null;
  // PERIOD_VAT_ENSURE_NULL_DUE_ALLOWED: missing Reporting Calendar filing_due_date
  // must not block creation. Store NULL. Overdue stays false without a calendar date.

  const materialBrought = Boolean((profileRow as Record<string, unknown> | null)?.material_brought_flag);
  const day = businessDayOfMonth(now);
  const missingMaterialState: ObligationStatus = day > 6 ? 'missing_data' : 'waiting_for_material';
  const status: ObligationStatus = materialBrought ? 'ready_to_report' : missingMaterialState;
  const { data: inserted, error: insErr } = await supabaseAdmin
    .from('client_obligations')
    .insert({
      organization_id: orgId,
      client_id: input.clientId,
      obligation_type: 'vat_report',
      period_key: identity.period_key,
      due_date: due,
      status,
      blocking_reason: status === 'missing_data' ? 'חסר חומר מהלקוח' : null,
      docflow_message_sent_at: null,
      last_reported_at: null,
      related_module: 'vat',
      is_active: true,
      closed_at: null,
      updated_at: nowIso,
    })
    .select('id')
    .single();
  if (insErr?.code === '23505') {
    const raced = await loadExisting();
    if (raced.error) {
      throw new AppError(500, raced.error.message ?? 'client_obligations read failed', 'SUPABASE_ERROR');
    }
    if (raced.data) return finishExisting(raced.data as Record<string, unknown>);
  }
  if (insErr) throw new AppError(500, insErr.message ?? 'client_obligations insert failed', 'SUPABASE_ERROR');
  const obligationId = inserted ? String((inserted as { id: string }).id) : null;
  if (!obligationId) return { ...empty, period_key: identity.period_key };
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_obligations',
    entityId: obligationId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_PERIOD_VAT_OBLIGATION_ENSURED,
    payload: {
      client_id: input.clientId,
      operational_period_key: input.operationalPeriodKey,
      period_key: identity.period_key,
      created: true,
      updated: false,
    },
  });
  return {
    obligation_id: obligationId,
    period_key: identity.period_key,
    created: true,
    updated: false,
  };
}

export type FilePeriodVatObligationResult = {
  obligation_id: string;
  period_key: string;
  obligation_type: string;
  created: boolean;
  filed: boolean;
  paid: boolean;
  audited?: boolean;
  work_event_id: string | null;
  previous_status: string | null;
  previous_is_active: boolean | null;
  previous_last_reported_at: string | null;
};

function mapVatPeriodFileRpcResult(
  data: unknown,
  fallbackPeriodKey: string,
  fallbackType = 'vat_report',
): FilePeriodVatObligationResult {
  const row = (data ?? {}) as Record<string, unknown>;
  const obligationId = String(row.obligation_id ?? '').trim();
  if (!obligationId) throw badRequest('cannot create VAT obligation for this period', 'VAT_PERIOD_NOT_FILEABLE');
  return {
    obligation_id: obligationId,
    period_key: String(row.period_key ?? fallbackPeriodKey),
    obligation_type: String(row.obligation_type ?? fallbackType),
    created: row.created === true,
    filed: row.filed === true,
    paid: row.paid === true,
    audited: row.audited === true,
    work_event_id: String(row.work_event_id ?? '').trim() || null,
    previous_status: row.previous_status == null ? null : String(row.previous_status),
    previous_is_active:
      typeof row.previous_is_active === 'boolean' ? row.previous_is_active : row.previous_is_active == null ? null : row.previous_is_active !== false,
    previous_last_reported_at:
      row.previous_last_reported_at == null ? null : String(row.previous_last_reported_at),
  };
}

function throwVatPeriodFileRpcError(error: { code?: string; message?: string; details?: string }): never {
  if (isMissingVatPeriodFileRpc(error) || error.code === '42P01' || error.code === 'PGRST205') {
    throw serviceUnavailable(
      'VAT period file RPC is not migrated',
      'FILE_VAT_PERIOD_RPC_PENDING_MIGRATION',
    );
  }
  const business = vatPeriodFileRpcBusinessError(`${error.message ?? ''} ${error.details ?? ''}`);
  if (business) throw badRequest(business.httpMessage, business.code);
  throw new AppError(500, error.message ?? 'VAT period file failed', 'SUPABASE_ERROR');
}

function throwItaPeriodFileRpcError(error: { code?: string; message?: string; details?: string }): never {
  if (isMissingItaPeriodFileRpc(error) || error.code === '42P01' || error.code === 'PGRST205') {
    throw serviceUnavailable(
      'income-tax advance period file RPC is not migrated',
      'FILE_ITA_PERIOD_RPC_PENDING_MIGRATION',
    );
  }
  const business = itaPeriodFileRpcBusinessError(`${error.message ?? ''} ${error.details ?? ''}`);
  if (business) throw badRequest(business.httpMessage, business.code);
  throw new AppError(500, error.message ?? 'income-tax advance period file failed', 'SUPABASE_ERROR');
}

const MARK_REPORTED_WITH_FILED_EVENT_RPC = 'mark_client_obligation_reported_with_filed_event';

function canonicalVatFromRows(input: {
  business_type?: string | null;
  vat_type?: string | null;
  vat_frequency?: string | null;
  vat_due_type?: string | null;
}): {
  vat_type: string | null;
  vat_frequency: string | null;
  vat_due_type: string | null;
} {
  const canonical = canonicalVatFromBusinessType({
    business_type: input.business_type,
    vat_type: input.vat_type ?? null,
    vat_frequency: input.vat_frequency ?? null,
  });
  return {
    vat_type: canonical.vat_type,
    vat_frequency: canonical.vat_frequency,
    vat_due_type:
      canonical.vat_type === 'patur' ? 'not_relevant' : (input.vat_due_type ?? null),
  };
}

async function loadCanonicalVatForClient(
  orgId: string,
  clientId: string,
): Promise<{
  vat_type: string | null;
  vat_frequency: string | null;
  vat_due_type: string | null;
}> {
  const peeked = peekCaseWorkspaceFacts<{
    client?: { id?: string } | null;
    profile?: { business_type?: string | null } | null;
    tax?: { tax?: { vat_type?: string | null; vat_frequency?: string | null; vat_due_type?: string | null } | null };
  }>(orgId, clientId);
  if (peeked?.client && peeked.tax !== undefined) {
    const tax = peeked.tax?.tax ?? {};
    return canonicalVatFromRows({
      business_type: peeked.profile?.business_type,
      vat_type: tax.vat_type,
      vat_frequency: tax.vat_frequency,
      vat_due_type: tax.vat_due_type,
    });
  }

  const { data, error } = await supabaseAdmin
    .from('clients')
    .select(
      'id, client_tax_settings(vat_type,vat_frequency,vat_due_type), client_operational_profiles(business_type)',
    )
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  if (error) {
    throw new AppError(500, error.message ?? 'canonical VAT facts read failed', 'SUPABASE_ERROR');
  }
  if (!data) throw forbidden('Client not found');
  const taxRel = (data as { client_tax_settings?: unknown }).client_tax_settings;
  const profileRel = (data as { client_operational_profiles?: unknown }).client_operational_profiles;
  const taxRow = (Array.isArray(taxRel) ? taxRel[0] : taxRel) as {
    vat_type?: string | null;
    vat_frequency?: string | null;
    vat_due_type?: string | null;
  } | null;
  const profileRow = (Array.isArray(profileRel) ? profileRel[0] : profileRel) as {
    business_type?: string | null;
  } | null;
  return canonicalVatFromRows({
    business_type: profileRow?.business_type,
    vat_type: taxRow?.vat_type,
    vat_frequency: taxRow?.vat_frequency,
    vat_due_type: taxRow?.vat_due_type,
  });
}

async function fileClientOperationsPeriodExemptDeclaration(
  ctx: RequestContext,
  input: {
    clientId: string;
    operationalPeriodKey: string;
    obligationId?: string | null;
    now?: Date;
    pay?: { canonicalId: string; classification: string } | null;
  },
): Promise<FilePeriodVatObligationResult> {
  const orgId = assertOrg(ctx);
  if (input.pay) {
    throw badRequest('payment does not apply to הצהרת עוסק פטור');
  }
  const taxYear = osekPaturDeclarationTaxYear(input.operationalPeriodKey);
  if (taxYear == null) {
    throw badRequest('cannot create VAT obligation for this period', 'VAT_PERIOD_NOT_FILEABLE');
  }
  const periodKey = String(taxYear);
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const reportDate = businessYmd(now);
  const aliasKeys = vatObligationPeriodKeysForOperationalPeriod('not_relevant', input.operationalPeriodKey, 'patur');

  const requestedId = String(input.obligationId ?? '').trim() || null;
  const { data, error } = await supabaseAdmin.rpc(
    'file_client_operations_period_exempt_declaration_with_filed_event',
    {
      p_organization_id: orgId,
      p_client_id: input.clientId,
      p_actor_user_id: ctx.user.id,
      p_period_key: periodKey,
      p_operational_period_key: input.operationalPeriodKey,
      p_obligation_id: requestedId,
      p_alias_period_keys: aliasKeys.length ? aliasKeys : [periodKey],
      p_report_date: reportDate,
      p_now: nowIso,
      p_work_event: buildObligationFiledWorkEventEnvelope({
        clientId: input.clientId,
        obligationId: requestedId,
        obligationType: 'exempt_declaration',
        periodKey,
        canonicalId: `exempt_declaration::${periodKey}`,
      }),
    },
  );
  if (isSupabaseMissingRpcError(error, 'file_client_operations_period_exempt_declaration_with_filed_event')) {
    throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'OBLIGATION_FILED_EVENT_RPC_UNAVAILABLE');
  }
  if (error) throwVatPeriodFileRpcError(error);
  const result = mapVatPeriodFileRpcResult(data, periodKey, 'exempt_declaration');
  if (result.filed) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_obligations',
      entityId: result.obligation_id,
      action: AUDIT_ACTIONS.CLIENT_OPERATIONS_PERIOD_VAT_OBLIGATION_FILED,
      payload: {
        client_id: input.clientId,
        operational_period_key: input.operationalPeriodKey,
        period_key: result.period_key,
        obligation_type: result.obligation_type,
        created: result.created,
      },
    });
    const workEventId = String((data as Record<string, unknown> | null)?.work_event_id ?? '').trim();
    if (workEventId) {
      scheduleFiledWorkEventMapping({
        orgId,
        clientId: input.clientId,
        workEventId,
      });
    }
  }
  return result;
}

/**
 * Named VAT filing for one explicit operational period. Create-as-reported and
 * optional paid_in_full attestation run inside one DB function/transaction.
 * Does not recompute other periods. due_date is calendar-or-null (PERIOD_VAT_FILE_NULL_DUE_ALLOWED).
 */
export async function fileClientOperationsPeriodVatObligation(
  ctx: RequestContext,
  input: {
    clientId: string;
    operationalPeriodKey: string;
    obligationId?: string | null;
    now?: Date;
    pay?: { canonicalId: string; classification: string } | null;
  },
): Promise<FilePeriodVatObligationResult> {
  const orgId = assertOrg(ctx);
  // PERIOD_VAT_FILE_NULL_DUE_ALLOWED: calendar filing_due_date or null, never invented 19/23.
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const reportDate = businessYmd(now);
  const pay = input.pay ?? null;
  const payCanonicalId = String(pay?.canonicalId ?? '').trim();
  const payClassification = String(pay?.classification ?? '').trim();
  const pPay = Boolean(pay);
  if (pPay && (!payCanonicalId || payClassification !== 'paid_in_full')) {
    throw badRequest(payCanonicalId ? 'payment_classification required' : 'canonical_id required');
  }

  const tax = await loadCanonicalVatForClient(orgId, input.clientId);
  if (tax.vat_type === 'patur') {
    return fileClientOperationsPeriodExemptDeclaration(ctx, input);
  }
  if (String(tax.vat_type ?? '') !== 'yes') {
    throw badRequest('cannot create VAT obligation for this period', 'VAT_PERIOD_NOT_FILEABLE');
  }
  const vatFrequency = String(tax.vat_frequency ?? '');
  const identity = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: vatFrequency,
    operational_period_key: input.operationalPeriodKey,
    vat_type: tax.vat_type,
  });
  if (!identity) throw badRequest('cannot create VAT obligation for this period', 'VAT_PERIOD_NOT_FILEABLE');

  const calendarLookup = resolveVatCalendarLookupPeriodKey({
    vat_frequency: vatFrequency,
    operational_period_key: input.operationalPeriodKey,
  });
  const due = calendarLookup
    ? await resolveOfficialFilingDueDateIso({
        organizationId: orgId,
        kind: 'vat',
        reportingPeriodKey: calendarLookup,
        vat_type: String(tax.vat_type ?? ''),
        vat_due_type: (tax.vat_due_type as string | null) ?? null,
        vat_frequency: vatFrequency,
        asOfDate: reportDate,
      })
    : null;

  const requestedId = String(input.obligationId ?? '').trim() || null;
  const { data, error } = await supabaseAdmin.rpc('file_client_operations_period_vat_obligation_filed_audit', {
    p_organization_id: orgId,
    p_client_id: input.clientId,
    p_actor_user_id: ctx.user.id,
    p_period_key: identity.period_key,
    p_operational_period_key: input.operationalPeriodKey,
    p_due_date: due,
    p_obligation_id: requestedId,
    p_report_date: reportDate,
    p_now: nowIso,
    p_pay: pPay,
    p_canonical_id: pPay ? payCanonicalId : null,
    p_payment_classification: pPay ? payClassification : null,
    p_work_event: buildObligationFiledWorkEventEnvelope({
      clientId: input.clientId,
      obligationId: requestedId,
      obligationType: 'vat_report',
      periodKey: identity.period_key,
      canonicalId: `vat_report::${identity.period_key}`,
    }),
  });
  if (isSupabaseMissingRpcError(error, 'file_client_operations_period_vat_obligation_filed_audit')) {
    throw serviceUnavailable(
      'VAT period file requires atomic audit RPC 291. Do not apply a partial fallback.',
      'VAT_ATOMIC_AUDIT_RPC_REQUIRED',
    );
  }
  if (error) throwVatPeriodFileRpcError(error);
  const result = mapVatPeriodFileRpcResult(data, identity.period_key);
  if (result.filed && result.audited !== true) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_obligations',
      entityId: result.obligation_id,
      action: AUDIT_ACTIONS.CLIENT_OPERATIONS_PERIOD_VAT_OBLIGATION_FILED,
      payload: {
        client_id: input.clientId,
        operational_period_key: input.operationalPeriodKey,
        period_key: identity.period_key,
        created: result.created,
        paid: result.paid,
        previous_status: result.previous_status,
        previous_is_active: result.previous_is_active,
      },
    });
  }
  if (result.filed && result.work_event_id) {
    scheduleFiledWorkEventMapping({
      orgId,
      clientId: input.clientId,
      workEventId: result.work_event_id,
    });
  }
  return result;
}

/**
 * Named income-tax advance filing for one explicit operational period.
 * Create-as-reported and optional paid_in_full attestation run inside one DB
 * function/transaction. Uses YYYY-MM identity, not VAT pair keys.
 * due_date is calendar-or-null (PERIOD_ITA_FILE_NULL_DUE_ALLOWED).
 */
export async function fileClientOperationsPeriodIncomeTaxAdvanceObligation(
  ctx: RequestContext,
  input: {
    clientId: string;
    operationalPeriodKey: string;
    obligationId?: string | null;
    now?: Date;
    pay?: { canonicalId: string; classification: string } | null;
  },
): Promise<FilePeriodVatObligationResult> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, input.clientId);
  // PERIOD_ITA_FILE_NULL_DUE_ALLOWED: calendar filing_due_date or null, never invented 19/23.
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const reportDate = businessYmd(now);
  const pay = input.pay ?? null;
  const payCanonicalId = String(pay?.canonicalId ?? '').trim();
  const payClassification = String(pay?.classification ?? '').trim();
  const pPay = Boolean(pay);
  if (pPay && (!payCanonicalId || payClassification !== 'paid_in_full')) {
    throw badRequest(payCanonicalId ? 'payment_classification required' : 'canonical_id required');
  }

  const { data: taxRow, error: taxError } = await supabaseAdmin
    .from('client_tax_settings')
    .select('income_tax_advance_enabled,income_tax_advance_frequency,income_tax_advance_handling')
    .eq('organization_id', orgId)
    .eq('client_id', input.clientId)
    .maybeSingle();
  if (taxError) {
    throw new AppError(500, taxError.message ?? 'client_tax_settings read failed', 'SUPABASE_ERROR');
  }
  const tax = (taxRow ?? {}) as Record<string, unknown>;
  const identity = incomeTaxAdvanceFilingPeriodIdentity({
    enabled: tax.income_tax_advance_enabled === true,
    frequency: (tax.income_tax_advance_frequency as string | null) ?? null,
    handling: (tax.income_tax_advance_handling as string | null) ?? null,
    operational_period_key: input.operationalPeriodKey,
  });
  if (!identity) throw badRequest('cannot create income-tax advance obligation for this period', 'ITA_PERIOD_NOT_FILEABLE');

  const due = await resolveOfficialFilingDueDateIso({
    organizationId: orgId,
    kind: 'income_tax_advance',
    reportingPeriodKey: identity.period_key,
    income_tax_advance_enabled: true,
    asOfDate: reportDate,
  });

  const requestedId = String(input.obligationId ?? '').trim() || null;
  const fileArgs = {
    p_organization_id: orgId,
    p_client_id: input.clientId,
    p_actor_user_id: ctx.user.id,
    p_period_key: identity.period_key,
    p_operational_period_key: input.operationalPeriodKey,
    p_due_date: due,
    p_obligation_id: requestedId,
    p_report_date: reportDate,
    p_now: nowIso,
    p_pay: pPay,
    p_canonical_id: pPay ? payCanonicalId : null,
    p_payment_classification: pPay ? payClassification : null,
  };
  let { data, error } = await supabaseAdmin.rpc(
    'file_client_operations_period_income_tax_advance_obligation_with_filed_event',
    {
      ...fileArgs,
      p_work_event: buildObligationFiledWorkEventEnvelope({
        clientId: input.clientId,
        obligationId: requestedId,
        obligationType: 'income_tax_advance',
        periodKey: identity.period_key,
        canonicalId: `income_tax_advance::${identity.period_key}`,
      }),
    },
  );
  if (shouldFallbackItaPeriodFileToLegacyRpc(error)) {
    const legacy = await supabaseAdmin.rpc(
      'file_client_operations_period_income_tax_advance_obligation',
      fileArgs,
    );
    data = legacy.data;
    error = legacy.error;
  }
  if (error) throwItaPeriodFileRpcError(error);
  const result = mapVatPeriodFileRpcResult(data, identity.period_key, 'income_tax_advance');
  if (result.filed) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_obligations',
      entityId: result.obligation_id,
      action: AUDIT_ACTIONS.CLIENT_OPERATIONS_PERIOD_ITA_OBLIGATION_FILED,
      payload: {
        client_id: input.clientId,
        operational_period_key: input.operationalPeriodKey,
        period_key: identity.period_key,
        created: result.created,
        paid: result.paid,
        previous_status: result.previous_status,
        previous_is_active: result.previous_is_active,
      },
    });
    if (result.work_event_id) {
      scheduleFiledWorkEventMapping({
        orgId,
        clientId: input.clientId,
        workEventId: result.work_event_id,
      });
    }
  }
  return result;
}

export async function compensateClientOperationsPeriodVatFiling(
  ctx: RequestContext,
  input: {
    clientId: string;
    created: boolean;
    filed: boolean;
    obligation_id: string;
    previous_status: string | null;
    previous_is_active: boolean | null;
    previous_last_reported_at: string | null;
  },
): Promise<void> {
  const orgId = assertOrg(ctx);
  const plan = vatFilingCompensationPlan({
    created: input.created,
    filed: input.filed,
    obligation_id: input.obligation_id,
    previous_status: input.previous_status,
    previous_is_active: input.previous_is_active,
    previous_last_reported_at: input.previous_last_reported_at,
  });
  if (plan.kind === 'none') return;
  if (plan.kind === 'delete_created') {
    const { error } = await supabaseAdmin
      .from('client_obligations')
      .delete()
      .eq('organization_id', orgId)
      .eq('client_id', input.clientId)
      .eq('id', plan.obligation_id)
      .eq('obligation_type', 'vat_report')
      .in('status', ['reported', 'reported_late']);
    if (error) throw new AppError(500, error.message ?? 'filing compensation delete failed', 'SUPABASE_ERROR');
  } else {
    const { error } = await supabaseAdmin
      .from('client_obligations')
      .update({
        status: plan.previous_status,
        is_active: plan.previous_is_active,
        last_reported_at: plan.previous_last_reported_at,
        updated_at: new Date().toISOString(),
      })
      .eq('organization_id', orgId)
      .eq('client_id', input.clientId)
      .eq('id', plan.obligation_id);
    if (error) throw new AppError(500, error.message ?? 'filing compensation revert failed', 'SUPABASE_ERROR');
  }
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_obligations',
    entityId: input.obligation_id,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_PERIOD_VAT_OBLIGATION_FILING_COMPENSATED,
    payload: {
      client_id: input.clientId,
      compensation: plan.kind,
      obligation_id: input.obligation_id,
    },
  });
}

export async function getClientObligationsTabReadModel(ctx: RequestContext, clientId: string): Promise<ClientObligationsTabResponse | null> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);

  const now = new Date();
  const obligationFacts = await loadObligationsTabFactsRpc(orgId, clientId);
  const [{ data: rows, error }, { data: taxRow }, { data: profileRow }] = obligationFacts
    ? ([
        { data: obligationFacts.obligations, error: null },
        { data: obligationFacts.tax, error: null },
        { data: obligationFacts.profile, error: null },
      ] as [
        { data: Record<string, unknown>[]; error: null },
        { data: Record<string, unknown> | null; error: null },
        { data: Record<string, unknown> | null; error: null },
      ])
    : await Promise.all([
    supabaseAdmin
      .from('client_obligations')
      .select('*')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('is_active', true)
      .order('due_date', { ascending: true }),
    supabaseAdmin
      .from('client_tax_settings')
      .select(
        'national_insurance_type,national_insurance_monthly_amount,national_insurance_deductions_file_number,income_tax_deductions_enabled,income_tax_deductions_file_number,income_tax_deductions_frequency,income_tax_deductions_handling,vat_frequency,income_tax_advance_enabled,national_insurance_standing_order_until'
      )
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_operational_profiles')
      .select('material_brought_flag,salary_data_received_flag,income_data_received_flag')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
  ]);
  if (error) throw new AppError(500, error.message ?? 'obligations read failed', 'SUPABASE_ERROR');
  const all = (rows ?? []) as Array<Record<string, unknown>>;
  const taxSnapshot = (taxRow ?? null) as
    | {
        national_insurance_type: string | null;
        national_insurance_monthly_amount: number | null;
        national_insurance_deductions_file_number: string | null;
        income_tax_deductions_enabled: boolean | null;
        income_tax_deductions_file_number: string | null;
        income_tax_deductions_frequency: string | null;
        income_tax_deductions_handling?: string | null;
        vat_frequency: string | null;
        income_tax_advance_enabled: boolean | null;
        national_insurance_standing_order_until: string | null;
      }
    | null;
  const profileSnapshot = (profileRow ?? null) as
    | {
        material_brought_flag: boolean | null;
        salary_data_received_flag: boolean | null;
        income_data_received_flag: boolean | null;
      }
    | null;

  const obligations: ObligationRowView[] = all.map((r) => {
    const status = String(r.status) as ObligationStatus;
    const blockingReason = (r.blocking_reason as string | null) ?? null;
    const hasMissingData = Boolean(r.blocking_reason);
    const priorityScore = computePriorityScore(status, String(r.obligation_type), hasMissingData);
    const priorityLevel = scoreToLevel(priorityScore);
    return {
      obligation_id: String(r.id),
      obligation_type: String(r.obligation_type),
      period_key: String(r.period_key),
      period_display_he:
        String(r.obligation_type) === 'vat_report'
          ? vatPeriodDisplayHe(String(r.period_key))
          : String(r.obligation_type) === 'income_tax_deductions'
            ? incomeTaxDeductionsPeriodDisplayHe(String(r.period_key))
            : String(r.period_key),
      due_date: String(r.due_date),
      due_date_display_he: fmtDateHe(String(r.due_date)) ?? String(r.due_date),
      status_code: status,
      status_label_he: statusLabelHe(status),
      status_label_key: statusLabelKey(status),
      blocking_reason_he: blockingReason,
      related_module: String(r.related_module ?? ''),
      priority_score: priorityScore,
      priority_level: priorityLevel,
      suggested_actions: obligationActionList(String(r.obligation_type)),
      can_mark_reported: status !== 'reported_and_paid',
      can_mark_reported_and_paid: status !== 'reported_and_paid',
      can_mark_not_reported: true,
    };
  });

  const mm = businessPreviousMonthKey(now);
  const payrollOblForScope =
    obligations.find((o) => o.obligation_type === 'payroll_data' || o.obligation_type === 'payroll_submission') ?? null;
  let payrollRowForPeriod = await fetchPayrollPeriodState(orgId, clientId, mm);
  const profileSalaryFlagForPayroll = Boolean(profileSnapshot?.salary_data_received_flag);
  if (
    payrollOblForScope &&
    shouldPersistPayrollSalaryReceivedFromProfileFlag(profileSalaryFlagForPayroll, payrollRowForPeriod)
  ) {
    payrollRowForPeriod = {
      ...payrollRowForPeriod,
      not_relevant: false,
      salary_data_received: true,
      no_salaries_this_month: false,
    };
  }
  const payrollProcessForPeriod = computePayrollProcessStatus(payrollRowForPeriod);
  let niDeductionsRow = await fetchNiDeductionsPeriodRow(orgId, clientId, mm);
  const payrollReadyForNi = isPayrollReadyForNiDeductionsFlow(payrollProcessForPeriod);
  const niTaxApplicable =
    Boolean(taxSnapshot?.income_tax_deductions_enabled) &&
    String(taxSnapshot?.national_insurance_deductions_file_number ?? '').trim() !== '';
  const { data: niDedClosureRows } = await supabaseAdmin
    .from('client_operations_deduction_file_closure_periods')
    .select('file_kind, from_period_key, to_period_key')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('file_kind', 'national_insurance_deductions');
  const niDedClosedThisPeriod = deductionFileClosedForPeriod(
    mm,
    parseDeductionFileClosureRows(
      (niDedClosureRows ?? []) as Array<{
        file_kind?: string;
        from_period_key?: string;
        to_period_key?: string | null;
      }>,
    ).national_insurance_deductions,
  );
  const niFlowActive = niTaxApplicable && payrollReadyForNi && !niDedClosedThisPeriod;

  let niDeductionsAutoReminderModal: ClientObligationsTabResponse['ni_deductions_auto_reminder_modal'] = null;
  let niDeductionsManualModal: ClientObligationsTabResponse['ni_deductions_manual_modal'] = null;

  if (niFlowActive) {
    const ndStateLive = computeNiDeductionsState(niDeductionsRow, mm, now, payrollRowForPeriod.sent_to_employer);
    const dayBiz = businessDayOfMonth(now);
    let autoVisible = false;
    if (
      ndStateLive !== 'paid_on_time' &&
      ndStateLive !== 'paid_late' &&
      ndStateLive !== 'not_relevant' &&
      !niDeductionsRow.reminder_suppressed &&
      dayBiz >= 11 &&
      dayBiz <= 31
    ) {
      if (dayBiz <= 15) {
        autoVisible = true;
      } else {
        const last = niDeductionsRow.auto_reminder_last_shown_at ? new Date(niDeductionsRow.auto_reminder_last_shown_at) : null;
        if (!last || ymd(last) !== ymd(now)) {
          autoVisible = true;
        }
      }
    }
    if (autoVisible) {
      niDeductionsAutoReminderModal = {
        is_visible: true,
        modal_key: 'ni_deductions_auto_reminder_modal',
        title_he: 'תזכורת — ביטוח לאומי ניכויים',
        title_key: CO_UI.obligations.niDeductionsReminder,
        message_he: 'יש להשלים דיווח ותשלום ניכויים עד ה-15 לחודש.',
        message_key: CO_UI.obligations.niDeductionsDueBy15,
        period_key: mm,
        checkboxes: niDeductionsCheckboxDefs(mm, niDeductionsRow, payrollRowForPeriod),
        suppress_checkbox: {
          is_visible: true,
          is_checked: niDeductionsRow.reminder_suppressed,
          interaction: {
            type: 'command',
            command_type: 'set_ni_deductions_reminder_suppressed',
            payload: { period_key: mm, enabled: !niDeductionsRow.reminder_suppressed },
          },
        },
        actions: niDeductionsModalActions(mm, ndStateLive),
      };
    }
    const ndManualState = computeNiDeductionsState(niDeductionsRow, mm, now, payrollRowForPeriod.sent_to_employer);
    if (ndManualState !== 'not_relevant') {
      niDeductionsManualModal = {
        modal_key: 'ni_deductions_manual_modal',
        title_he: 'עדכון ביטוח לאומי ניכויים',
        title_key: CO_UI.obligations.updateNiDeductions,
        message_he: 'מעקב אחר שלבי משכורות, טפסים 100/102 ותשלום ניכויים.',
        message_key: CO_UI.obligations.niDeductionsFollowSteps,
        period_key: mm,
        status_label_he: niDeductionsPresentation(ndManualState).status_label_he,
        status_label_key: niDeductionsPresentation(ndManualState).status_label_key,
        checkboxes: niDeductionsCheckboxDefs(mm, niDeductionsRow, payrollRowForPeriod),
        actions: niDeductionsModalActions(mm, ndManualState),
      };
    }
  }

  const niDeductionsCtxForTable = niTaxApplicable
    ? {
        periodKey: mm,
        payrollReady: payrollReadyForNi,
        row: niDeductionsRow,
        sentToEmployer: payrollRowForPeriod.sent_to_employer,
      }
    : null;
  const payrollProcessCtxForTable = payrollOblForScope
    ? { payrollPeriodKey: mm, payrollProcess: payrollProcessForPeriod }
    : null;

  let incomeTaxDeductionsManualModal: ClientObligationsTabResponse['income_tax_deductions_manual_modal'] = null;
  let incomeTaxDeductionsCtxForTable: {
    requirement: IncomeTaxDeductionsRequirement;
    payrollReady: boolean;
    row: IncomeTaxDeductionsPeriodRow;
  } | null = null;
  if (
    Boolean(taxSnapshot?.income_tax_deductions_enabled) &&
    String(taxSnapshot?.income_tax_deductions_file_number ?? '').trim() &&
    !isIncomeTaxDeductionsExternalHandling(taxSnapshot?.income_tax_deductions_handling)
  ) {
    const freqItd = normalizeIncomeTaxDeductionsFrequency(String(taxSnapshot?.income_tax_deductions_frequency ?? ''));
    if (freqItd) {
      const reqItd = resolveIncomeTaxDeductionsRequirement(now, freqItd);
      const rowItd = reqItd.is_required
        ? await fetchIncomeTaxDeductionsPeriodRow(orgId, clientId, reqItd.period_key)
        : defaultIncomeTaxDeductionsPeriodRow();
      incomeTaxDeductionsCtxForTable = {
        requirement: reqItd,
        payrollReady: payrollReadyForNi,
        row: rowItd,
      };
      if (reqItd.is_required) {
        const cellItd = resolveIncomeTaxDeductionsCell(incomeTaxDeductionsCtxForTable);
        incomeTaxDeductionsManualModal = buildIncomeTaxDeductionsManualModal(
          reqItd,
          rowItd,
          cellItd,
          payrollReadyForNi
        );
      }
    }
  }

  const vatObForLabels = obligations.find((o) => o.obligation_type === 'vat_report') ?? null;
  const payrollManualModal: ClientObligationsTabResponse['payroll_manual_modal'] = payrollOblForScope
    ? buildPayrollManualModal(mm, payrollRowForPeriod)
    : null;

  const annual = obligations.find((o) => o.obligation_type === 'annual_report') ?? null;
  const today = ymd(now);
  const soonBorder = ymd(addDays(new Date(now.getTime()), 3));
  const overdueCount = obligations.filter(
    (o) =>
      o.status_code === 'not_reported' ||
      o.status_code === 'reported_late' ||
      o.status_code === 'paid_late' ||
      (o.status_code === 'not_paid' && Boolean(o.due_date) && today > o.due_date)
  ).length;
  const dueTodayCount = obligations.filter(
    (o) =>
      (o.status_code === 'waiting_client_response' ||
        o.status_code === 'waiting_for_material' ||
        o.status_code === 'waiting_for_salary_data' ||
        o.status_code === 'waiting_for_income_data' ||
        o.status_code === 'ready_to_report' ||
        o.status_code === 'ready_to_process' ||
        o.status_code === 'not_paid') &&
      o.due_date === today
  ).length;
  const dueSoonCount = obligations.filter(
    (o) =>
      (o.status_code === 'waiting_client_response' ||
        o.status_code === 'waiting_for_material' ||
        o.status_code === 'waiting_for_salary_data' ||
        o.status_code === 'waiting_for_income_data' ||
        o.status_code === 'ready_to_report' ||
        o.status_code === 'ready_to_process' ||
        o.status_code === 'not_paid') &&
      o.due_date > today &&
      o.due_date <= soonBorder
  ).length;

  const niRelSpec = await loadNiSelfEmployedRelevantObligation(orgId, clientId, now);
  const niObFromDb = niRelSpec
    ? obligations.find(
        (o) => o.obligation_type === 'national_insurance_self_employed_payment' && o.period_key === niRelSpec.period_key
      ) ?? null
    : null;
  const niPlaceholderObligationId = '00000000-0000-0000-0000-000000000001';
  const niOb: ObligationRowView | null = (() => {
    if (niObFromDb) return niObFromDb;
    if (!niRelSpec) return null;
    const st = niRelSpec.computed_status;
    return {
      obligation_id: niPlaceholderObligationId,
      obligation_type: niRelSpec.obligation_type,
      period_key: niRelSpec.period_key,
      period_display_he: niRelSpec.period_key,
      due_date: niRelSpec.due_date ?? '',
      due_date_display_he: fmtDateHe(niRelSpec.due_date) ?? niRelSpec.due_date ?? '',
      status_code: st,
      status_label_he: statusLabelHe(st),
      status_label_key: statusLabelKey(st),
      blocking_reason_he: null,
      related_module: niRelSpec.related_module,
      priority_score: 0,
      priority_level: 'low',
      suggested_actions: obligationActionList(niRelSpec.obligation_type),
      can_mark_reported: false,
      can_mark_reported_and_paid: false,
      can_mark_not_reported: true,
    };
  })();
  const niAmountNum = Number(taxSnapshot?.national_insurance_monthly_amount ?? 0);
  const niAmount =
    Number.isFinite(niAmountNum) && niAmountNum > 0 ? niAmountNum : null;
  const niAmountDisplayHe = niAmount != null ? `${niAmount.toLocaleString('he-IL')} ₪` : 'לא הוגדר סכום';
  const niMonthSettings = niOb
    ? ((
        await loadSelfEmployedNiMonthSettings({
          organizationId: orgId,
          clientIds: [clientId],
          throughPeriodKey: niOb.period_key,
        })
      ).get(clientId) ?? [])
    : [];
  const niHandling = resolveSelfEmployedNiHandlingMethod({
    periodKey: niOb?.period_key ?? '',
    standingOrderUntil: taxSnapshot?.national_insurance_standing_order_until ?? null,
    monthSettings: niMonthSettings,
  });
  const standingOrderActive = niHandling.method === 'standing_order';
  const niRelevant = Boolean(niRelSpec) && (niObFromDb == null || niObFromDb.status_code !== 'not_relevant');

  const niAutoReminderModal: ClientObligationsTabResponse['ni_auto_reminder_modal'] = null;

  const niManualModal: ClientObligationsTabResponse['ni_manual_modal'] = niRelevant && niOb
    ? {
        title_he: 'תשלום לביטוח לאומי',
        title_key: CO_UI.obligations.niPaymentTitle,
        status_label_he: nationalInsuranceSelfEmployedCellPresentation(niOb, ymd(now)).status_label_he,
        status_label_key: nationalInsuranceSelfEmployedCellPresentation(niOb, ymd(now)).status_label_key,
        monthly_amount: niAmount,
        monthly_amount_display_he: niAmountDisplayHe,
        standing_order_checkbox: {
          is_visible: true,
          is_checked: standingOrderActive,
          interaction: {
            type: 'command',
            action_key: 'set_standing_order',
            command_type: 'set_ni_standing_order',
            payload: { enabled: true, obligation_id: niOb.obligation_id },
          },
        },
        actions: [
          {
            action_key: 'mark_paid',
            action_label_he: 'שולם',
            action_label_key: CO_UI.obligations.paid,
            interaction: { type: 'command', action_key: 'mark_paid', command_type: 'mark_ni_paid', payload: { obligation_id: niOb.obligation_id } },
          },
          {
            action_key: 'mark_not_paid',
            action_label_he: 'עדיין לא שולם',
            action_label_key: CO_UI.obligations.stillUnpaid,
            interaction: { type: 'command', action_key: 'mark_not_paid', command_type: 'mark_ni_not_paid', payload: { obligation_id: niOb.obligation_id } },
          },
          {
            action_key: 'update_amount',
            action_label_he: 'עדכן סכום לתשלום',
            action_label_key: CO_UI.obligations.updateAmount,
            interaction: { type: 'open_module', action_key: 'open_national_insurance', payload: { mode: 'update_amount' } },
          },
          {
            action_key: 'mark_not_relevant',
            action_label_he: 'לא רלוונטי',
            action_label_key: CO_UI.obligations.notRelevant,
            interaction: { type: 'command', action_key: 'mark_not_relevant', command_type: 'mark_ni_not_relevant', payload: { obligation_id: niOb.obligation_id } },
          },
        ],
      }
    : null;

  return {
    tab_key: 'client_obligations',
    read_model_version: 1,
    summary: {
      overdue_count: overdueCount,
      due_today_count: dueTodayCount,
      due_soon_count: dueSoonCount,
    },
    period_labels: {
      payroll_salary_period: { period_key: mm, display_he: periodKeyToDisplayHe(mm) },
      vat_reporting_period: {
        period_key: vatObForLabels?.period_key ?? '',
        display_he: vatObForLabels?.period_display_he ?? '—',
      },
    },
    payroll_ready_for_ni_deductions: payrollReadyForNi,
    payroll_manual_modal: payrollManualModal,
    ni_auto_reminder_modal: niAutoReminderModal,
    ni_manual_modal: niManualModal,
    ni_deductions_auto_reminder_modal: niDeductionsAutoReminderModal,
    ni_deductions_manual_modal: niDeductionsManualModal,
    income_tax_deductions_manual_modal: incomeTaxDeductionsManualModal,
    table: buildObligationsTable(
    obligations,
      taxSnapshot,
      profileSnapshot,
      now,
      niDeductionsCtxForTable,
      payrollProcessCtxForTable,
      niRelSpec?.period_key ?? null,
      incomeTaxDeductionsCtxForTable
    ),
    obligations,
    period_summary: (() => {
      const base = obligations.slice(0, 12).map((o) => {
        if (o.obligation_type === 'national_insurance_self_employed_payment') {
          const periodKey = 'תקופת דיווח - ביטוח לאומי עצמאים';
          if (o.status_code === 'paid_late') {
            return {
              period_key: periodKey,
              period_label_key: CO_UI.obligations.niSelfEmployedPeriod,
              status_label_he: 'שולם עם איחור',
              status_label_key: CO_UI.obligations.paidLate,
            };
          }
          if (o.status_code === 'paid_on_time') {
            return {
              period_key: periodKey,
              period_label_key: CO_UI.obligations.niSelfEmployedPeriod,
              status_label_he: 'שולם במועד',
              status_label_key: CO_UI.obligations.paidOnTime,
            };
          }
        }
        return {
          period_key: o.period_display_he || o.period_key,
          status_label_he: o.status_label_he,
          status_label_key: o.status_label_key ?? statusLabelKey(o.status_code),
        };
      });
      if (niTaxApplicable && payrollReadyForNi) {
        const stNi = computeNiDeductionsState(niDeductionsRow, mm, now, payrollRowForPeriod.sent_to_employer);
        if (stNi === 'paid_on_time' || stNi === 'paid_late') {
          return [
            ...base,
            {
              period_key: `תקופת משכורת נוכחית — ${periodKeyToDisplayHe(mm)}`,
              period_label_key: CO_UI.obligations.currentPayrollPeriod,
              period_label_vars: { period: periodKeyToDisplayHe(mm) },
              status_label_he:
                stNi === 'paid_on_time' ? 'שולם ודווח במועד' : 'שולם עם איחור',
              status_label_key:
                stNi === 'paid_on_time' ? CO_UI.obligations.paidAndReportedOnTime : CO_UI.obligations.paidLate,
            },
          ];
        }
        if (isNiDeductionsPeriodClosed(now, mm) && stNi === 'not_paid') {
          return [
            ...base,
            {
              period_key: `${periodKeyToDisplayHe(mm)} — ביטוח לאומי ניכויים`,
              period_label_key: CO_UI.obligations.niDeductionsForPeriod,
              period_label_vars: { period: periodKeyToDisplayHe(mm) },
              status_label_he: 'לא שולם',
              status_label_key: CO_UI.obligations.unpaid,
            },
          ];
        }
      }
      return base;
    })(),
    annual_report_summary: annual
      ? {
          period_display_he: annual.period_display_he,
          due_date_display_he: annual.due_date_display_he,
          status_code: annual.status_code,
          status_label_he: annual.status_label_he,
          status_label_key: annual.status_label_key ?? statusLabelKey(annual.status_code),
          status_tone: statusTone(annual.status_code),
          icon_key: statusIconKey(annual.status_code),
        }
      : null,
    labels: { tab_title_he: 'התחייבויות', tab_title_key: CO_UI.obligations.title },
  };
}

export async function getClientTasksTabReadModel(ctx: RequestContext, clientId: string): Promise<ClientTasksTabResponse | null> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);

  const taskFacts = await loadTasksTabFactsRpc(orgId, clientId);
  const [{ data: tasksRows, error }, { data: client }] = taskFacts
    ? ([
        { data: taskFacts.tasks, error: null },
        { data: taskFacts.client, error: null },
      ] as [
        { data: Record<string, unknown>[]; error: null },
        { data: { display_name: string | null }; error: null },
      ])
    : await Promise.all([
    supabaseAdmin
      .from('client_tasks')
      .select('*')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .order('priority_score', { ascending: false })
      .order('due_at', { ascending: true }),
    supabaseAdmin.from('clients').select('display_name').eq('organization_id', orgId).eq('id', clientId).maybeSingle(),
  ]);
  if (error) throw new AppError(500, error.message ?? 'tasks read failed', 'SUPABASE_ERROR');
  const rows = (tasksRows ?? []) as Array<Record<string, unknown>>;
  const clientName = ((client as Record<string, unknown> | null)?.display_name as string | null) ?? null;

  const tasks = rows.map((r) => ({
    task_id: String(r.id),
    title_he: String(r.title_he ?? ''),
    description_he: (r.description_he as string | null) ?? null,
    client_display_name: clientName,
    priority_level: (String(r.priority_level) as PriorityLevel) ?? 'low',
    priority_score: Number(r.priority_score ?? 0),
    task_type: String(r.task_type ?? ''),
    status: String(r.status ?? ''),
    suggested_action: taskSuggestedActionByType(String(r.task_type ?? '')),
    due_at: (r.due_at as string | null) ?? null,
    due_display_he: r.due_at ? new Date(String(r.due_at)).toLocaleDateString('he-IL') : null,
  }));

  return {
    tab_key: 'client_tasks',
    read_model_version: 1,
    summary: {
      high: tasks.filter((t) => t.priority_level === 'high').length,
      medium: tasks.filter((t) => t.priority_level === 'medium').length,
      low: tasks.filter((t) => t.priority_level === 'low').length,
    },
    tasks,
    labels: { tab_title_he: 'משימות' },
  };
}

function readObligationId(payload: Record<string, unknown>): string {
  const id = String(payload.obligation_id ?? '').trim();
  if (!id) throw badRequest('obligation_id required');
  return id;
}

function readTaskId(payload: Record<string, unknown>): string {
  const id = String(payload.task_id ?? '').trim();
  if (!id) throw badRequest('task_id required');
  return id;
}

function readPeriodKey(payload: Record<string, unknown>): string {
  const p = String(payload.period_key ?? '').trim();
  if (!p) throw badRequest('period_key required');
  return p;
}

function readPayrollPeriodKey(payload: Record<string, unknown>): string {
  const p = String(payload.payroll_period_key ?? payload.period_key ?? '').trim();
  if (!p) throw badRequest('payroll_period_key required');
  return p;
}

export async function executeClientObligationsCommand(
  ctx: RequestContext,
  clientId: string,
  body: ClientObligationsCommandBody
): Promise<void> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  const payload = (body.payload ?? {}) as Record<string, unknown>;
  const commandNow = new Date();
  const nowIso = commandNow.toISOString();
  let skipRecomputeAfterCommand = false;
  let obligationAuditExtra: Record<string, unknown> = {};

  switch (body.type) {
    case 'mark_obligation_reported': {
      const id = readObligationId(payload);
      const [{ data: ob }, { data: profile }] = await Promise.all([
        supabaseAdmin
          .from('client_obligations')
          .select('due_date,obligation_type,status,is_active,period_key')
          .eq('organization_id', orgId)
          .eq('client_id', clientId)
          .eq('id', id)
          .maybeSingle(),
        supabaseAdmin
          .from('client_operational_profiles')
          .select('material_brought_flag,salary_data_received_flag,income_data_received_flag')
          .eq('organization_id', orgId)
          .eq('client_id', clientId)
          .maybeSingle(),
      ]);
      const obRow = (ob ?? null) as Record<string, unknown> | null;
      if (!obRow) throw badRequest('obligation not found');
      const currentState = String(obRow.status ?? '') as ObligationStatus;
      if (obRow.is_active === false || !canManuallyConfirmFiling(currentState)) {
        throw badRequest('obligation is not ready to report');
      }
      const obligationType = String(obRow.obligation_type ?? '');
      const periodKey = String(obRow.period_key ?? '');
      if (!periodKey) throw badRequest('obligation period_key required');
      const p = (profile ?? {}) as Record<string, unknown>;
      if (obligationType === 'payroll_data' && !Boolean(p.salary_data_received_flag)) {
        throw badRequest('cannot report payroll without salary data');
      }
      const dueDate = String(obRow.due_date ?? '');
      const reportDate = businessYmd(new Date(nowIso));
      const nextStatus: ObligationStatus = dueDate && reportDate > dueDate ? 'reported_late' : 'reported';
      const marked = await supabaseAdmin.rpc(MARK_REPORTED_WITH_FILED_EVENT_RPC, {
        p_organization_id: orgId,
        p_actor_user_id: ctx.user.id,
        p_client_id: clientId,
        p_obligation_id: id,
        p_expected_status: currentState,
        p_next_status: nextStatus,
        p_now: nowIso,
        p_work_event: buildObligationFiledWorkEventEnvelope({
          clientId,
          obligationId: id,
          obligationType,
          periodKey,
          canonicalId: `${obligationType}::${periodKey}`,
        }),
      });
      if (isSupabaseMissingRpcError(marked.error, MARK_REPORTED_WITH_FILED_EVENT_RPC)) {
        throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'OBLIGATION_FILED_EVENT_RPC_UNAVAILABLE');
      }
      if (marked.error) {
        const message = String(marked.error.message ?? '');
        if (marked.error.code === '42501' || /not an active member/i.test(message)) {
          throw forbidden('Obligation filing was rejected by tenant checks');
        }
        if (marked.error.code === 'P0001' && /TENANT_MISMATCH/i.test(message)) {
          throw forbidden('Client not found');
        }
        if (marked.error.code === 'P0001' && /NOT_RECORDED|not found|not ready/i.test(message)) {
          throw badRequest('obligation filing was not recorded', 'OBLIGATION_FILING_NOT_RECORDED');
        }
        throw new AppError(500, PUBLIC_DATABASE_ERROR_MESSAGE, 'OBLIGATION_FILING_FAILED');
      }
      const workEventId = String(
        (marked.data as { work_event_id?: unknown } | null)?.work_event_id ?? '',
      ).trim();
      if (workEventId) {
        scheduleFiledWorkEventMapping({ orgId, clientId, workEventId });
      } else {
        await emitObligationFiledWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId: id,
          obligationType,
          periodKey,
          canonicalId: `${obligationType}::${periodKey}`,
        });
      }
      break;
    }
    case 'mark_obligation_reported_and_paid': {
      const id = readObligationId(payload);
      const updated = await supabaseAdmin
        .from('client_obligations')
        .update({ status: 'reported_and_paid', closed_at: nowIso, last_reported_at: nowIso, updated_at: nowIso })
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('id', id)
        .select('id');
      if (!obligationWritePersisted({ error: updated.error, rowCount: updated.data?.length ?? 0 })) {
        throw badRequest('obligation filing was not recorded', 'OBLIGATION_FILING_NOT_RECORDED');
      }
      break;
    }
    case 'mark_obligation_not_reported': {
      const id = readObligationId(payload);
      const updated = await supabaseAdmin
        .from('client_obligations')
        .update({ status: 'not_reported', updated_at: nowIso })
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('id', id)
        .select('id');
      if (!obligationWritePersisted({ error: updated.error, rowCount: updated.data?.length ?? 0 })) {
        throw badRequest('obligation filing was not recorded', 'OBLIGATION_FILING_NOT_RECORDED');
      }
      break;
    }
    case 'notify_client_payment_amount': {
      const id = readObligationId(payload);
      await supabaseAdmin
        .from('client_obligations')
        .update({ status: 'pending_payment_confirmation', updated_at: nowIso })
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('id', id);
      break;
    }
    case 'send_docflow_request':
    case 'approve_docflow_reminder_send':
    case 'dismiss_docflow_reminder': {
      const id = readObligationId(payload);
      await supabaseAdmin
        .from('client_obligations')
        .update({
          docflow_message_sent_at: body.type === 'dismiss_docflow_reminder' ? null : nowIso,
          updated_at: nowIso,
        })
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('id', id);
      break;
    }
    case 'mark_material_received':
    case 'mark_material_not_relevant':
    case 'mark_material_received_not_relevant': {
      await supabaseAdmin
        .from('client_operational_profiles')
        .upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            material_brought_flag: true,
            updated_at: nowIso,
          },
          { onConflict: 'organization_id,client_id' }
        );
      break;
    }
    case 'mark_salary_data_received':
    case 'mark_salary_data_received_not_relevant': {
      await supabaseAdmin
        .from('client_operational_profiles')
        .upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            salary_data_received_flag: true,
            updated_at: nowIso,
          },
          { onConflict: 'organization_id,client_id' }
        );
      const pk = businessPreviousMonthKey(commandNow);
      const prev = await fetchPayrollPeriodState(orgId, clientId, pk);
      await persistPayrollSalaryReceivedWhenProfileSaysSo(orgId, clientId, pk, prev, commandNow);
      break;
    }
    case 'mark_salary_data_not_relevant': {
      await supabaseAdmin
        .from('client_operational_profiles')
        .upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            salary_data_received_flag: true,
            updated_at: nowIso,
          },
          { onConflict: 'organization_id,client_id' }
        );
      const pk = businessPreviousMonthKey(commandNow);
      const next: PayrollPeriodStateRow = {
        salary_data_received: false,
        sent_to_employer: false,
        no_salaries_this_month: false,
        not_relevant: true,
      };
      await persistPayrollPeriodState(orgId, clientId, pk, next, nowIso);
      await syncSalaryReceivedProfileFlagWithPayrollPeriodIfCurrent(orgId, clientId, pk, next, commandNow, nowIso);
      break;
    }
    case 'mark_income_data_received':
    case 'mark_income_data_not_relevant':
    case 'mark_income_data_received_not_relevant': {
      await supabaseAdmin
        .from('client_operational_profiles')
        .upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            income_data_received_flag: true,
            updated_at: nowIso,
          },
          { onConflict: 'organization_id,client_id' }
        );
      break;
    }
    case 'mark_ni_paid': {
      const niRel = await loadNiSelfEmployedRelevantObligation(orgId, clientId, commandNow);
      if (!niRel) throw badRequest('לא חל ביטוח לאומי לעצמאי ללקוח');
      const paidDayYmd = businessYmd(new Date(nowIso));
      const status: ObligationStatus =
        niRel.due_date && paidDayYmd > niRel.due_date ? 'paid_late' : 'paid_on_time';
      await upsertNiSelfEmployedRowFromRelevant(orgId, clientId, niRel, status, nowIso);
      break;
    }
    case 'mark_ni_not_paid': {
      const niRel = await loadNiSelfEmployedRelevantObligation(orgId, clientId, commandNow);
      if (!niRel) throw badRequest('לא חל ביטוח לאומי לעצמאי ללקוח');
      const todayYmd = businessYmd(new Date(nowIso));
      const status: ObligationStatus =
        niRel.due_date && todayYmd > niRel.due_date ? 'paid_late' : 'not_paid';
      await upsertNiSelfEmployedRowFromRelevant(orgId, clientId, niRel, status, nowIso);
      break;
    }
    case 'mark_ni_not_relevant': {
      const niRel = await loadNiSelfEmployedRelevantObligation(orgId, clientId, commandNow);
      if (!niRel) throw badRequest('לא חל ביטוח לאומי לעצמאי ללקוח');
      await upsertNiSelfEmployedRowFromRelevant(orgId, clientId, niRel, 'not_relevant', nowIso);
      break;
    }
    case 'set_ni_standing_order': {
      const enabled = payload.enabled !== false;
      const niRel = await loadNiSelfEmployedRelevantObligation(orgId, clientId, commandNow);
      if (!niRel) throw badRequest('לא חל ביטוח לאומי לעצמאי ללקוח');
      const { data: taxRow, error: taxError } = await supabaseAdmin
        .from('client_tax_settings')
        .select('national_insurance_standing_order_until')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .maybeSingle();
      if (taxError) throw new AppError(500, taxError.message ?? 'client_tax_settings read failed', 'SUPABASE_ERROR');
      await persistSelfEmployedNiMonthSetting({
        organizationId: orgId,
        clientId,
        periodKey: niRel.period_key,
        handlingMethod: enabled ? 'standing_order' : null,
        actorUserId: ctx.user.id,
        standingOrderUntil:
          (taxRow as { national_insurance_standing_order_until?: string | null } | null)
            ?.national_insurance_standing_order_until ?? null,
      });
      obligationAuditExtra = {
        operational_period_key: niRel.period_key,
        handling_method: enabled ? 'standing_order' : null,
        standing_order_until_mutated: false,
      };
      break;
    }
    case 'update_ni_payment_amount': {
      const amount = Number(payload.amount ?? NaN);
      if (!Number.isFinite(amount) || amount <= 0) throw badRequest('invalid amount');
      await supabaseAdmin
        .from('client_tax_settings')
        .upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            national_insurance_monthly_amount: amount,
            updated_at: nowIso,
          },
          { onConflict: 'organization_id,client_id' }
        );
      break;
    }
    case 'set_ni_deductions_reminder_suppressed': {
      const periodKey = readPeriodKey(payload);
      const enabled = payload.enabled !== false;
      const cur = await fetchNiDeductionsPeriodRow(orgId, clientId, periodKey);
      await persistNiDeductionsRow(orgId, clientId, periodKey, { ...cur, reminder_suppressed: enabled }, nowIso);
      break;
    }
    case 'set_ni_deductions_step': {
      const periodKey = readPeriodKey(payload);
      const step = String(payload.step ?? '');
      const enabled = payload.enabled !== false;
      if (!['reported_102', 'reported_100', 'paid'].includes(step)) throw badRequest('invalid ni_deductions step');
      const cur = await fetchNiDeductionsPeriodRow(orgId, clientId, periodKey);
      if (cur.not_relevant) throw badRequest('ni_deductions marked not relevant for period');
      const payrollSt = await fetchPayrollPeriodState(orgId, clientId, periodKey);
      if (step === 'paid' && enabled) {
        const missingSteps: Array<'sent_to_employer' | 'reported_102' | 'reported_100'> = [];
        if (!payrollSt.sent_to_employer) missingSteps.push('sent_to_employer');
        if (!cur.reported_102) missingSteps.push('reported_102');
        if (!cur.reported_100) missingSteps.push('reported_100');
        if (missingSteps.length) {
          throw new AppError(
            400,
            'נדרשים משכורות וטפסי 100/102 לפני סימון תשלום ניכויים',
            'NI_DEDUCTIONS_NOT_READY_FOR_PAYMENT',
            { missing_steps: missingSteps }
          );
        }
      }
      const next: NiDeductionsPeriodRow = { ...cur };
      if (step === 'reported_102') next.reported_102 = enabled;
      if (step === 'reported_100') next.reported_100 = enabled;
      if (step === 'paid') next.paid = enabled;
      if (!enabled && (step === 'reported_102' || step === 'reported_100')) {
        next.paid = false;
      }
      const allFour = payrollSt.sent_to_employer && next.reported_102 && next.reported_100 && next.paid;
      if (!allFour) {
        next.all_completed_at = null;
      } else {
        next.payroll_in_progress = false;
        const wasAllFour = payrollSt.sent_to_employer && cur.reported_102 && cur.reported_100 && cur.paid;
        if (!wasAllFour) next.all_completed_at = nowIso;
      }
      await persistNiDeductionsRow(orgId, clientId, periodKey, next, nowIso);
      break;
    }
    case 'mark_ni_deductions_payroll_in_progress': {
      const periodKey = businessPreviousMonthKey(commandNow);
      const cur = await fetchNiDeductionsPeriodRow(orgId, clientId, periodKey);
      if (cur.not_relevant) throw badRequest('ni_deductions marked not relevant for period');
      await persistNiDeductionsRow(
        orgId,
        clientId,
        periodKey,
        { ...cur, payroll_in_progress: true },
        nowIso
      );
      break;
    }
    case 'mark_ni_deductions_reported_and_paid': {
      const periodKey = readPeriodKey(payload);
      const cur = await fetchNiDeductionsPeriodRow(orgId, clientId, periodKey);
      const payrollSt = await fetchPayrollPeriodState(orgId, clientId, periodKey);
      if (!(payrollSt.sent_to_employer && cur.reported_102 && cur.reported_100)) {
        throw badRequest('דווח ושולם — נדרשים שלבי משכורות וטפסי 100/102');
      }
      await persistNiDeductionsRow(
        orgId,
        clientId,
        periodKey,
        {
          ...cur,
          paid: true,
          reported_102: true,
          reported_100: true,
          payroll_in_progress: false,
          all_completed_at: nowIso,
          not_relevant: false,
        },
        nowIso
      );
      break;
    }
    case 'mark_ni_deductions_not_relevant': {
      const periodKey = readPeriodKey(payload);
      const cur = await fetchNiDeductionsPeriodRow(orgId, clientId, periodKey);
      await persistNiDeductionsRow(
        orgId,
        clientId,
        periodKey,
        {
          ...defaultNiDeductionsRow(),
          reminder_suppressed: cur.reminder_suppressed,
          auto_reminder_last_shown_at: cur.auto_reminder_last_shown_at,
          not_relevant: true,
        },
        nowIso
      );
      break;
    }
    case 'set_payroll_period_salary_data_received': {
      const pk = readPayrollPeriodKey(payload);
      const enabled = payload.enabled !== false;
      const { previous: prev, next } = await setPayrollPeriodSalaryDataReceived({
        organizationId: orgId,
        clientId,
        payrollPeriodKey: pk,
        enabled,
        now: commandNow,
      });
      obligationAuditExtra = {
        payroll_period_key: pk,
        previous_payroll_state: payrollStateSnapshot(prev),
        next_payroll_state: payrollStateSnapshot(next),
      };
      break;
    }
    case 'set_payroll_period_sent_to_employer': {
      const pk = readPayrollPeriodKey(payload);
      const enabled = payload.enabled !== false;
      const prev = await fetchPayrollPeriodState(orgId, clientId, pk);
      if (enabled && !prev.salary_data_received) throw badRequest('נדרשים נתוני שכר לפני סימון משכורות נשלחו');
      const next: PayrollPeriodStateRow = { ...prev };
      if (enabled) {
        next.not_relevant = false;
        next.sent_to_employer = true;
        next.no_salaries_this_month = false;
      } else {
        next.sent_to_employer = false;
      }
      obligationAuditExtra = {
        payroll_period_key: pk,
        previous_payroll_state: payrollStateSnapshot(prev),
        next_payroll_state: payrollStateSnapshot(next),
      };
      await persistPayrollPeriodState(orgId, clientId, pk, next, nowIso);
      await syncSalaryReceivedProfileFlagWithPayrollPeriodIfCurrent(orgId, clientId, pk, next, commandNow, nowIso);
      break;
    }
    case 'set_payroll_period_no_salaries': {
      const pk = readPayrollPeriodKey(payload);
      const enabled = payload.enabled !== false;
      const prev = await fetchPayrollPeriodState(orgId, clientId, pk);
      const next: PayrollPeriodStateRow = { ...prev };
      if (enabled) {
        next.not_relevant = false;
        next.no_salaries_this_month = true;
        next.salary_data_received = false;
        next.sent_to_employer = false;
      } else {
        next.no_salaries_this_month = false;
      }
      obligationAuditExtra = {
        payroll_period_key: pk,
        previous_payroll_state: payrollStateSnapshot(prev),
        next_payroll_state: payrollStateSnapshot(next),
      };
      await persistPayrollPeriodState(orgId, clientId, pk, next, nowIso);
      await syncSalaryReceivedProfileFlagWithPayrollPeriodIfCurrent(orgId, clientId, pk, next, commandNow, nowIso);
      break;
    }
    case 'mark_payroll_period_not_relevant': {
      const pk = readPayrollPeriodKey(payload);
      const prev = await fetchPayrollPeriodState(orgId, clientId, pk);
      const next: PayrollPeriodStateRow = {
        salary_data_received: false,
        sent_to_employer: false,
        no_salaries_this_month: false,
        not_relevant: true,
      };
      obligationAuditExtra = {
        payroll_period_key: pk,
        previous_payroll_state: payrollStateSnapshot(prev),
        next_payroll_state: payrollStateSnapshot(next),
      };
      await persistPayrollPeriodState(orgId, clientId, pk, next, nowIso);
      await syncSalaryReceivedProfileFlagWithPayrollPeriodIfCurrent(orgId, clientId, pk, next, commandNow, nowIso);
      break;
    }
    case 'touch_ni_deductions_auto_reminder_shown': {
      const periodKey = readPeriodKey(payload);
      await touchNiDeductionsAutoReminderShown(orgId, clientId, periodKey, new Date());
      skipRecomputeAfterCommand = true;
      break;
    }
    case 'mark_income_tax_deductions_reported': {
      const periodKey = readPeriodKey(payload);
      await loadIncomeTaxDeductionsCommandContext(orgId, clientId, commandNow, periodKey);
      const payrollMm = businessPreviousMonthKey(commandNow);
      const payrollSt = await fetchPayrollPeriodState(orgId, clientId, payrollMm);
      if (!isPayrollReadyForNiDeductionsFlow(computePayrollProcessStatus(payrollSt))) {
        throw badRequest('נדרש מצב שכר מתאים לפני דיווח ניכויים');
      }
      const cur = await fetchIncomeTaxDeductionsPeriodRow(orgId, clientId, periodKey);
      if (cur.not_relevant) throw badRequest('סומן לא רלוונטי לתקופה');
      await persistIncomeTaxDeductionsRow(
        orgId,
        clientId,
        periodKey,
        { reported: true, paid: cur.paid, not_relevant: false },
        nowIso
      );
      break;
    }
    case 'mark_income_tax_deductions_paid': {
      const periodKey = readPeriodKey(payload);
      await loadIncomeTaxDeductionsCommandContext(orgId, clientId, commandNow, periodKey);
      const payrollMm = businessPreviousMonthKey(commandNow);
      const payrollSt = await fetchPayrollPeriodState(orgId, clientId, payrollMm);
      if (!isPayrollReadyForNiDeductionsFlow(computePayrollProcessStatus(payrollSt))) {
        throw badRequest('נדרש מצב שכר מתאים לפני דיווח ניכויים');
      }
      const cur = await fetchIncomeTaxDeductionsPeriodRow(orgId, clientId, periodKey);
      if (cur.not_relevant) throw badRequest('סומן לא רלוונטי לתקופה');
      await persistIncomeTaxDeductionsRow(
        orgId,
        clientId,
        periodKey,
        { reported: true, paid: true, not_relevant: false },
        nowIso
      );
      break;
    }
    case 'mark_income_tax_deductions_not_relevant': {
      const periodKey = readPeriodKey(payload);
      await loadIncomeTaxDeductionsCommandContext(orgId, clientId, commandNow, periodKey);
      await persistIncomeTaxDeductionsRow(
        orgId,
        clientId,
        periodKey,
        { reported: false, paid: false, not_relevant: true },
        nowIso
        );
      break;
    }
    case 'recompute_obligations':
      break;
    default:
      throw badRequest('Unknown obligations command');
  }

  if (!skipRecomputeAfterCommand) {
  await recomputeClientObligationsAndTasksForOrg(ctx, orgId, clientId, new Date());
  }
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_obligations',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_OBLIGATION_COMMAND_EXECUTED,
    payload: {
      client_id: clientId,
      command: body.type,
      obligation_id: payload.obligation_id ?? null,
      obligation_type: payload.obligation_type ?? null,
      period_key: payload.period_key ?? null,
      payroll_period_key: payload.payroll_period_key ?? null,
      amount: payload.amount ?? null,
      ...obligationAuditExtra,
    },
  });
}

export async function executeClientTasksCommand(ctx: RequestContext, clientId: string, body: ClientTasksCommandBody): Promise<void> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  const payload = (body.payload ?? {}) as Record<string, unknown>;
  const taskId = readTaskId(payload);
  const nowIso = new Date().toISOString();

  if (body.type === 'resolve_task') {
    await supabaseAdmin
      .from('client_tasks')
      .update({ status: 'resolved', resolved_at: nowIso, updated_at: nowIso })
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('id', taskId);
  } else if (body.type === 'snooze_task') {
    const hours = Number(payload.hours ?? 24);
    const dueAt = new Date(Date.now() + Math.max(1, hours) * 60 * 60 * 1000).toISOString();
    await supabaseAdmin
      .from('client_tasks')
      .update({ status: 'snoozed', due_at: dueAt, updated_at: nowIso })
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('id', taskId);
  } else if (body.type === 'reopen_task') {
    await supabaseAdmin
      .from('client_tasks')
      .update({ status: 'open', resolved_at: null, updated_at: nowIso })
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('id', taskId);
  } else {
    throw badRequest('Unknown task command');
  }

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_tasks',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_TASK_COMMAND_EXECUTED,
    payload: { client_id: clientId, command: body.type, task_id: taskId },
  });
}

export async function runClientOperationsNightPass(
  ctx: RequestContext,
  asOfDate?: string
): Promise<{ processed_clients: number; organization_id: string; as_of_date: string }> {
  const orgId = assertOrg(ctx);
  const now = asOfDate ? new Date(`${asOfDate}T00:00:00.000Z`) : new Date();
  if (Number.isNaN(now.getTime())) throw badRequest('Invalid as_of_date');

  const { data: clients, error } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('organization_id', orgId)
    .eq('is_archived', false);
  if (error) throw new AppError(500, error.message ?? 'clients read failed', 'SUPABASE_ERROR');

  let processed = 0;
  for (const c of (clients ?? []) as Array<{ id: string }>) {
    await recomputeClientObligationsAndTasksForOrg(ctx, orgId, c.id, now);
    processed += 1;
  }

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_night_pass',
    entityId: orgId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_NIGHT_PASS_EXECUTED,
    payload: { processed_clients: processed, as_of_date: ymd(now) },
  });

  return { processed_clients: processed, organization_id: orgId, as_of_date: ymd(now) };
}

/**
 * טיפול חיצוני: current effective-period ITD leaves office work without delete/filed.
 * Previous-period identities and filing/payment history stay untouched.
 */
function officeExternalHandlingPeriodKey(
  now: Date,
  operationalPeriodKey?: string | null,
): string {
  const openPeriodKey = businessPreviousMonthKey(now);
  const selected = String(operationalPeriodKey ?? '').trim();
  if (isOperationalPeriodKey(selected) && selected >= openPeriodKey) return selected;
  return openPeriodKey;
}

async function excludeIncomeTaxDeductionsOfficeObligationForExternalHandling(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  now: Date;
}): Promise<void> {
  const { data: taxRow, error: taxErr } = await supabaseAdmin
    .from('client_tax_settings')
    .select('income_tax_deductions_handling')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .maybeSingle();
  if (taxErr) {
    throw new AppError(500, taxErr.message ?? 'client_tax_settings read failed', 'SUPABASE_ERROR');
  }
  const liveItdHandling = String(
    (taxRow as { income_tax_deductions_handling?: string } | null)?.income_tax_deductions_handling ??
      '',
  );
  const workingPeriodKey = businessPreviousMonthKey(input.now);
  if (
    !isIncomeTaxDeductionsExternalHandling(liveItdHandling) ||
    officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_deductions',
      periodKey: workingPeriodKey,
      openPeriodKey: workingPeriodKey,
      incomeTaxDeductionsLiveHandling: liveItdHandling,
    })
  ) {
    return;
  }
  const { data: rows, error } = await supabaseAdmin
    .from('client_obligations')
    .select('id, period_key, status, is_active')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('obligation_type', 'income_tax_deductions');
  if (error) {
    throw new AppError(500, error.message ?? 'client_obligations read failed', 'SUPABASE_ERROR');
  }
  const targets = (
    (rows ?? []) as Array<{
      id: string;
      period_key: string;
      status: string | null;
      is_active: boolean | null;
    }>
  ).filter((row) => {
    if (row.is_active === false) return false;
    if (incomeTaxDeductionsStatusPreservesFilingHistory(row.status)) return false;
    return incomeTaxDeductionsObligationCoversOperationalPeriod({
      obligationPeriodKey: row.period_key,
      operationalPeriodKey: workingPeriodKey,
    });
  });
  if (!targets.length) return;
  const ids = targets.map((row) => row.id);
  const nowIso = input.now.toISOString();
  const stillOfficeWork = false;
  const { error: upErr } = await supabaseAdmin
    .from('client_obligations')
    .update({ is_active: stillOfficeWork, updated_at: nowIso })
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .in('id', ids);
  if (upErr) {
    throw new AppError(
      500,
      upErr.message ?? 'client_obligations office-responsibility update failed',
      'SUPABASE_ERROR',
    );
  }
  const { error: taskErr } = await supabaseAdmin
    .from('client_tasks')
    .update({ status: 'resolved', resolved_at: nowIso, updated_at: nowIso })
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('source_type', 'obligation')
    .in('source_id', ids)
    .in('status', ['open', 'snoozed']);
  if (taskErr) {
    throw new AppError(500, taskErr.message ?? 'client_tasks office-responsibility resolve failed', 'SUPABASE_ERROR');
  }
  await Promise.all(
    targets.map((row) =>
      emitObligationOfficeResponsibilityEndedWorkEvent({
        ctx: input.ctx,
        orgId: input.orgId,
        clientId: input.clientId,
        obligationId: row.id,
        obligationType: 'income_tax_deductions',
        periodKey: row.period_key,
        reason: 'income_tax_deductions_external_handling',
      }),
    ),
  );
}

/**
 * טיפול חיצוני: current effective-period ITA leaves office work without delete/filed.
 * Previous-period identities and filing/payment history stay untouched.
 * Restore to a legal cadence reuses the same obligation identity (no duplicate rows).
 */
async function excludeIncomeTaxAdvanceOfficeObligationForExternalHandling(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  now: Date;
  operationalPeriodKey?: string | null;
}): Promise<void> {
  const { data: taxRow, error: taxErr } = await supabaseAdmin
    .from('client_tax_settings')
    .select('income_tax_advance_handling')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .maybeSingle();
  if (taxErr) {
    throw new AppError(500, taxErr.message ?? 'client_tax_settings read failed', 'SUPABASE_ERROR');
  }
  const liveItaHandling = String(
    (taxRow as { income_tax_advance_handling?: string } | null)?.income_tax_advance_handling ?? '',
  );
  const openPeriodKey = businessPreviousMonthKey(input.now);
  const workingPeriodKey = officeExternalHandlingPeriodKey(input.now, input.operationalPeriodKey);
  if (
    !isIncomeTaxAdvanceExternalHandling(liveItaHandling) ||
    officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_advance',
      periodKey: workingPeriodKey,
      openPeriodKey,
      incomeTaxAdvance: {
        liveHandling: liveItaHandling,
        snapshotApplicable: null,
        configured: true,
        frequencyDue: true,
      },
    })
  ) {
    return;
  }
  const { data: rows, error } = await supabaseAdmin
    .from('client_obligations')
    .select('id, period_key, status, is_active')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('obligation_type', 'income_tax_advance');
  if (error) {
    throw new AppError(500, error.message ?? 'client_obligations read failed', 'SUPABASE_ERROR');
  }
  const targets = (
    (rows ?? []) as Array<{
      id: string;
      period_key: string;
      status: string | null;
      is_active: boolean | null;
    }>
  ).filter((row) => {
    if (row.is_active === false) return false;
    if (incomeTaxAdvanceStatusPreservesFilingHistory(row.status)) return false;
    return incomeTaxAdvanceObligationCoversOperationalPeriod({
      obligationPeriodKey: row.period_key,
      operationalPeriodKey: workingPeriodKey,
    });
  });
  if (!targets.length) return;
  const ids = targets.map((row) => row.id);
  const nowIso = input.now.toISOString();
  const stillOfficeWork = false;
  const { error: upErr } = await supabaseAdmin
    .from('client_obligations')
    .update({ is_active: stillOfficeWork, updated_at: nowIso })
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .in('id', ids);
  if (upErr) {
    throw new AppError(
      500,
      upErr.message ?? 'client_obligations office-responsibility update failed',
      'SUPABASE_ERROR',
    );
  }
  const { error: taskErr } = await supabaseAdmin
    .from('client_tasks')
    .update({ status: 'resolved', resolved_at: nowIso, updated_at: nowIso })
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('source_type', 'obligation')
    .in('source_id', ids)
    .in('status', ['open', 'snoozed']);
  if (taskErr) {
    throw new AppError(500, taskErr.message ?? 'client_tasks office-responsibility resolve failed', 'SUPABASE_ERROR');
  }
  await Promise.all(
    targets.map((row) =>
      emitObligationOfficeResponsibilityEndedWorkEvent({
        ctx: input.ctx,
        orgId: input.orgId,
        clientId: input.clientId,
        obligationId: row.id,
        obligationType: 'income_tax_advance',
        periodKey: row.period_key,
        reason: 'income_tax_advance_external_handling',
      }),
    ),
  );
}

