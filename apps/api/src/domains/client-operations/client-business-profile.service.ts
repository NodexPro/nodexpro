import { supabaseAdmin } from '../../db/client.js';
import { AppError, badRequest, forbidden } from '../../shared/errors.js';
import { isCurrentAuthorizedClient } from './client-operations-authorized-client.js';
import { loadBusinessProfileFactsRpc } from './client-operations-tab-facts.rpc.js';
import type { RequestContext } from '../../shared/context.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import { projectBusinessProfileCanonicalDates } from './client-business-profile.pure.js';
import {
  BUSINESS_PROFILE_FIELD_LABEL_KEY,
  BUSINESS_PROFILE_GROUP_LABEL_KEY,
  CO_UI,
  businessProfileOptionLabelKey,
} from './client-operations-ui-labels.pure.js';

export type BusinessOperationMode = 'services' | 'trade' | 'online' | 'freelancer' | 'manufacturing' | 'mixed';
export type PrimaryCustomerType = 'private' | 'business' | 'mixed';

export type SectionFieldOption = {
  value: string | number | boolean;
  label: string;
  label_key?: string;
};

export type BusinessProfileFieldType = 'text' | 'textarea' | 'enum_single' | 'boolean' | 'multi_enum' | 'date';

export type ClientBusinessProfileSectionField = {
  key:
    | 'business_domain'
    | 'business_activity_description'
    | 'business_address'
    | 'private_address'
    | 'business_operation_mode'
    | 'primary_customer_type'
    | 'is_seasonal_business'
    | 'peak_months'
    | 'business_open_date'
    | 'business_close_date';
  label: string;
  label_key?: string;
  type: BusinessProfileFieldType;
  value: string | boolean | number[] | null;
  options?: SectionFieldOption[];
  required: boolean;
  editable: boolean;
  visible: boolean;
  max_length?: number;
  validation?: Array<{ rule_key: string; message_he: string; message_key?: string }>;
  group_key: 'business_scope' | 'address' | 'general_info';
  group_label: string;
  group_label_key?: string;
  group_order: number;
  row_order: number;
};

export type ClientBusinessProfileSectionResponse = {
  section_key: 'business_profile';
  section_label: string;
  section_label_key?: string;
  permissions: {
    can_view_business_profile: boolean;
    can_edit_business_profile: boolean;
  };
  version: number;
  fields: ClientBusinessProfileSectionField[];
};

export type ClientBusinessProfileSaveInput = {
  expected_version: number;
  business_domain: string | null;
  business_activity_description: string | null;
  business_address: string | null;
  private_address: string | null;
  business_operation_mode: BusinessOperationMode | null;
  primary_customer_type: PrimaryCustomerType | null;
  is_seasonal_business: boolean;
  peak_months: number[]; // empty when not seasonal
  business_open_date: string | null; // YYYY-MM-DD
  business_close_date: string | null; // YYYY-MM-DD
  /** נשמר רכבים בלוק נפרד; אופציונלי לתאימות לאחור — אם חסר, הערך ב-DB לא משתנה. */
  has_business_vehicles?: boolean;
};

type FieldError = { key: ClientBusinessProfileSectionField['key']; message_he: string; message_key?: string };

export type ClientBusinessProfileSaveResponse = {
  ok: true;
  section: ClientBusinessProfileSectionResponse;
} | {
  ok: false;
  code: 'VERSION_CONFLICT' | 'VALIDATION_ERROR' | 'NOT_FOUND';
  message_he: string;
  message_key?: string;
  field_errors?: FieldError[];
};

const BUSINESS_OPERATION_MODE_OPTIONS: Array<{ value: BusinessOperationMode; label: string; label_key: string }> = [
  { value: 'services', label: 'שירותים', label_key: businessProfileOptionLabelKey('business_operation_mode', 'services')! },
  { value: 'trade', label: 'מסחר', label_key: businessProfileOptionLabelKey('business_operation_mode', 'trade')! },
  { value: 'online', label: 'אונליין', label_key: businessProfileOptionLabelKey('business_operation_mode', 'online')! },
  { value: 'freelancer', label: 'פרילנס', label_key: businessProfileOptionLabelKey('business_operation_mode', 'freelancer')! },
  { value: 'manufacturing', label: 'ייצור', label_key: businessProfileOptionLabelKey('business_operation_mode', 'manufacturing')! },
  { value: 'mixed', label: 'מעורב', label_key: businessProfileOptionLabelKey('business_operation_mode', 'mixed')! },
];

const PRIMARY_CUSTOMER_TYPE_OPTIONS: Array<{ value: PrimaryCustomerType; label: string; label_key: string }> = [
  { value: 'private', label: 'פרטי', label_key: businessProfileOptionLabelKey('primary_customer_type', 'private')! },
  { value: 'business', label: 'עסקי', label_key: businessProfileOptionLabelKey('primary_customer_type', 'business')! },
  { value: 'mixed', label: 'מעורב', label_key: businessProfileOptionLabelKey('primary_customer_type', 'mixed')! },
];

const BUSINESS_PROFILE_DB_COMPARE_KEYS = [
  'business_domain',
  'business_activity_description',
  'business_address',
  'private_address',
  'business_operation_mode',
  'primary_customer_type',
  'is_seasonal_business',
  'peak_months',
  'business_close_date',
  'has_business_vehicles',
] as const;

const PEAK_MONTHS_OPTIONS: Array<{ value: number; label: string; label_key: string }> = [
  { value: 1, label: 'ינואר', label_key: 'clientOperations.months.m1' },
  { value: 2, label: 'פברואר', label_key: 'clientOperations.months.m2' },
  { value: 3, label: 'מרץ', label_key: 'clientOperations.months.m3' },
  { value: 4, label: 'אפריל', label_key: 'clientOperations.months.m4' },
  { value: 5, label: 'מאי', label_key: 'clientOperations.months.m5' },
  { value: 6, label: 'יוני', label_key: 'clientOperations.months.m6' },
  { value: 7, label: 'יולי', label_key: 'clientOperations.months.m7' },
  { value: 8, label: 'אוגוסט', label_key: 'clientOperations.months.m8' },
  { value: 9, label: 'ספטמבר', label_key: 'clientOperations.months.m9' },
  { value: 10, label: 'אוקטובר', label_key: 'clientOperations.months.m10' },
  { value: 11, label: 'נובמבר', label_key: 'clientOperations.months.m11' },
  { value: 12, label: 'דצמבר', label_key: 'clientOperations.months.m12' },
];

const BOOL_OPTIONS: Array<{ value: boolean; label: string; label_key: string }> = [
  { value: true, label: 'כן', label_key: CO_UI.yes },
  { value: false, label: 'לא', label_key: CO_UI.no },
];

const BUSINESS_PROFILE_GROUPS = {
  business_scope: { label: 'תחום העסק', order: 1, label_key: BUSINESS_PROFILE_GROUP_LABEL_KEY.business_scope },
  address: { label: 'כתובת', order: 2, label_key: BUSINESS_PROFILE_GROUP_LABEL_KEY.address },
  general_info: { label: 'מידע כללי', order: 3, label_key: BUSINESS_PROFILE_GROUP_LABEL_KEY.general_info },
} as const;

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  return orgId;
}

async function ensureClientInOrg(orgId: string, clientId: string): Promise<void> {
  if (isCurrentAuthorizedClient(orgId, clientId)) return;
  const { data } = await supabaseAdmin.from('clients').select('id').eq('organization_id', orgId).eq('id', clientId).maybeSingle();
  if (!data) throw forbidden('Client not found');
}

async function persistCoreBusinessOpenedOn(
  orgId: string,
  clientId: string,
  businessOpenedOn: string | null,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('clients')
    .update({ business_opened_on: businessOpenedOn, updated_at: new Date().toISOString() })
    .eq('organization_id', orgId)
    .eq('id', clientId);
  if (error) {
    throw new AppError(500, error.message ?? 'clients business_opened_on update failed', 'SUPABASE_ERROR');
  }
}

function parseDateOnlyOptional(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw badRequest('Invalid date');
  const s = v.trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw badRequest('Invalid date');
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) throw badRequest('Invalid date');
  return s;
}

function normalizeTextOptional(v: unknown, maxLen: number): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  if (s.length > maxLen) throw badRequest(`Text too long (max ${maxLen})`);
  return s;
}

function uniqueSortedMonths(months: number[]): number[] {
  const uniq = Array.from(new Set(months));
  uniq.sort((a, b) => a - b);
  return uniq;
}

export async function getClientBusinessProfileSection(
  ctx: RequestContext,
  clientId: string
): Promise<ClientBusinessProfileSectionResponse> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);

  const perms = ctx.membership?.permissions ?? [];
  // Backward compatible: client_operations.* implies access; dedicated business_profile.* is preferred.
  const canView = perms.includes('business_profile.view') || perms.includes('client_operations.view');
  const canEdit = perms.includes('business_profile.edit') || perms.includes('client_operations.edit');

  const businessFacts = await loadBusinessProfileFactsRpc(orgId, clientId);
  const [{ data: row, error }, { data: clientRow, error: clientErr }] = businessFacts
    ? [
        { data: businessFacts.accounting, error: null },
        { data: businessFacts.client, error: null },
      ]
    : await Promise.all([
    supabaseAdmin
      .from('client_accounting_settings')
      .select(
        'business_domain, business_activity_description, business_address, private_address, business_operation_mode, primary_customer_type, is_seasonal_business, peak_months, business_close_date, has_business_vehicles, version'
      )
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('clients')
      .select('business_opened_on, ended_at')
      .eq('organization_id', orgId)
      .eq('id', clientId)
      .maybeSingle(),
  ]);

  if (error) throw new AppError(500, error.message ?? 'client_accounting_settings read failed', 'SUPABASE_ERROR');
  if (clientErr) throw new AppError(500, clientErr.message ?? 'clients read failed', 'SUPABASE_ERROR');

  const r = (row ?? {}) as Record<string, unknown>;
  const peakMonthsRaw = (r.peak_months as number[] | null) ?? [];
  const peakMonths = uniqueSortedMonths(Array.isArray(peakMonthsRaw) ? peakMonthsRaw : []);
  const canonicalDates = projectBusinessProfileCanonicalDates({
    businessOpenedOn: (clientRow as { business_opened_on?: string | null } | null)?.business_opened_on ?? null,
    clientEndedAt: (clientRow as { ended_at?: string | null } | null)?.ended_at ?? null,
  });

  const version = typeof r.version === 'number' ? r.version : 0;

  // UI: hide "עסק עונתי" and "חודשי עומס" (stored values are preserved on save).
  // פתיחת עסק is editable Core identity (clients.business_opened_on), never created_at.
  const seasonalToggleVisible = false;
  const visiblePeakMonths = false;

  const section: ClientBusinessProfileSectionResponse = {
    section_key: 'business_profile',
    section_label: 'פרופיל עסקי',
    section_label_key: CO_UI.businessProfile.section,
    permissions: {
      can_view_business_profile: canView,
      can_edit_business_profile: canEdit,
    },
    version,
    fields: [
      {
        key: 'business_domain',
        label: 'תחום עיסוק',
        type: 'text',
        value: (r.business_domain as string | null) ?? null,
        options: undefined,
        required: false,
        editable: canEdit,
        visible: true,
        max_length: 200,
        group_key: 'business_scope',
        group_label: BUSINESS_PROFILE_GROUPS.business_scope.label,
        group_label_key: BUSINESS_PROFILE_GROUPS.business_scope.label_key,
        group_order: BUSINESS_PROFILE_GROUPS.business_scope.order,
        row_order: 1,
      },
      {
        key: 'business_open_date',
        label: 'פתיחת עסק',
        type: 'date',
        value: canonicalDates.business_open_date,
        required: false,
        editable: canEdit,
        visible: true,
        group_key: 'general_info',
        group_label: BUSINESS_PROFILE_GROUPS.general_info.label,
        group_label_key: BUSINESS_PROFILE_GROUPS.general_info.label_key,
        group_order: BUSINESS_PROFILE_GROUPS.general_info.order,
        row_order: 2,
      },
      {
        key: 'business_activity_description',
        label: 'תיאור קצר של הפעילות',
        type: 'textarea',
        value: (r.business_activity_description as string | null) ?? null,
        required: false,
        editable: canEdit,
        visible: true,
        max_length: 1000,
        group_key: 'business_scope',
        group_label: BUSINESS_PROFILE_GROUPS.business_scope.label,
        group_order: BUSINESS_PROFILE_GROUPS.business_scope.order,
        row_order: 3,
      },
      {
        key: 'business_address',
        label: 'כתובת עסקי',
        type: 'text',
        value: (r.business_address as string | null) ?? null,
        required: false,
        editable: canEdit,
        visible: true,
        max_length: 500,
        group_key: 'address',
        group_label: BUSINESS_PROFILE_GROUPS.address.label,
        group_order: BUSINESS_PROFILE_GROUPS.address.order,
        row_order: 1,
      },
      {
        key: 'private_address',
        label: 'כתובת פרטי',
        type: 'text',
        value: (r.private_address as string | null) ?? null,
        required: false,
        editable: canEdit,
        visible: true,
        max_length: 500,
        group_key: 'address',
        group_label: BUSINESS_PROFILE_GROUPS.address.label,
        group_order: BUSINESS_PROFILE_GROUPS.address.order,
        row_order: 2,
      },
      {
        key: 'business_operation_mode',
        label: 'אופן פעילות עיקרי',
        type: 'enum_single',
        value: (r.business_operation_mode as BusinessOperationMode | null) ?? null,
        options: BUSINESS_OPERATION_MODE_OPTIONS.map((o) => ({ value: o.value, label: o.label, label_key: o.label_key })),
        required: false,
        editable: canEdit,
        visible: true,
        group_key: 'business_scope',
        group_label: BUSINESS_PROFILE_GROUPS.business_scope.label,
        group_order: BUSINESS_PROFILE_GROUPS.business_scope.order,
        row_order: 4,
      },
      {
        key: 'primary_customer_type',
        label: 'קהל עיקרי',
        type: 'enum_single',
        value: (r.primary_customer_type as PrimaryCustomerType | null) ?? null,
        options: PRIMARY_CUSTOMER_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label, label_key: o.label_key })),
        required: false,
        editable: canEdit,
        visible: true,
        group_key: 'business_scope',
        group_label: BUSINESS_PROFILE_GROUPS.business_scope.label,
        group_order: BUSINESS_PROFILE_GROUPS.business_scope.order,
        row_order: 5,
      },
      {
        key: 'is_seasonal_business',
        label: 'עסק עונתי',
        type: 'boolean',
        value: Boolean((r.is_seasonal_business as boolean | null) ?? false),
        options: BOOL_OPTIONS.map((o) => ({ value: o.value, label: o.label, label_key: o.label_key })),
        required: false,
        editable: canEdit,
        visible: seasonalToggleVisible,
        group_key: 'general_info',
        group_label: BUSINESS_PROFILE_GROUPS.general_info.label,
        group_order: BUSINESS_PROFILE_GROUPS.general_info.order,
        row_order: 1,
      },
      {
        key: 'peak_months',
        label: 'חודשי עומס',
        type: 'multi_enum',
        value: peakMonths,
        options: PEAK_MONTHS_OPTIONS.map((o) => ({ value: o.value, label: o.label, label_key: o.label_key })),
        required: false,
        // Hidden from UI; stored value is preserved on save (not cleared).
        editable: false,
        visible: visiblePeakMonths,
        validation: [
          {
            rule_key: 'peak_months_infers_seasonal',
            message_he: 'בחירת חודשי עומס הופכת את העסק לעונתי (לוגיקה בשרת).',
            message_key: 'clientOperations.businessProfile.errors.peakMonthsSeasonal',
          },
        ],
        group_key: 'general_info',
        group_label: BUSINESS_PROFILE_GROUPS.general_info.label,
        group_order: BUSINESS_PROFILE_GROUPS.general_info.order,
        row_order: 1,
      },
      {
        key: 'business_close_date',
        label: 'סגירת עסק',
        type: 'date',
        value: canonicalDates.business_close_date,
        required: false,
        editable: false,
        visible: true,
        validation: [
          {
            rule_key: 'close_after_open',
            message_he: 'תאריך סגירת העסק לא יכול להיות לפני תאריך פתיחת העסק.',
            message_key: 'clientOperations.businessProfile.errors.closeBeforeOpen',
          },
        ],
        group_key: 'general_info',
        group_label: BUSINESS_PROFILE_GROUPS.general_info.label,
        group_order: BUSINESS_PROFILE_GROUPS.general_info.order,
        row_order: 3,
      },
    ],
  };

  section.fields = section.fields.map((field) => ({
    ...field,
    label_key: BUSINESS_PROFILE_FIELD_LABEL_KEY[field.key],
    group_label_key: BUSINESS_PROFILE_GROUP_LABEL_KEY[field.group_key] ?? field.group_label_key,
  }));

  return section;
}

export async function saveClientBusinessProfileSection(
  ctx: RequestContext,
  clientId: string,
  body: ClientBusinessProfileSaveInput
): Promise<ClientBusinessProfileSaveResponse> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);

  const perms = ctx.membership?.permissions ?? [];
  const canEdit = perms.includes('business_profile.edit') || perms.includes('client_operations.edit');
  if (!canEdit) {
    // Route should block; still keep backend authoritative for UI payload.
    const section = await getClientBusinessProfileSection(ctx, clientId);
    return { ok: true, section };
  }

  const validationErrors: FieldError[] = [];

  // Normalize/validate primitive values.
  let business_domain: string | null = null;
  let business_activity_description: string | null = null;
  let business_address: string | null = null;
  let private_address: string | null = null;
  let business_operation_mode: BusinessOperationMode | null = null;
  let primary_customer_type: PrimaryCustomerType | null = null;
  // peak_months / close stay preserved (not edited here). Open date is Core identity.
  let peak_months: number[] = [];
  let is_seasonal_business = false;
  let business_open_date: string | null = null;
  let business_close_date: string | null = null;

  try {
    business_domain = normalizeTextOptional(body.business_domain, 200);
  } catch {
    validationErrors.push({
      key: 'business_domain',
      message_he: 'תחום עיסוק ארוך מדי (מקסימום 200 תווים)',
      message_key: 'clientOperations.businessProfile.errors.domainTooLong',
    });
  }
  try {
    business_activity_description = normalizeTextOptional(body.business_activity_description, 1000);
  } catch {
    validationErrors.push({
      key: 'business_activity_description',
      message_he: 'תיאור קצר ארוך מדי (מקסימום 1000 תווים)',
      message_key: 'clientOperations.businessProfile.errors.activityTooLong',
    });
  }

  try {
    business_address = normalizeTextOptional(body.business_address, 500);
  } catch {
    validationErrors.push({
      key: 'business_address',
      message_he: 'כתובת עסקי ארוכה מדי (מקסימום 500 תווים)',
      message_key: 'clientOperations.businessProfile.errors.businessAddressTooLong',
    });
  }
  try {
    private_address = normalizeTextOptional(body.private_address, 500);
  } catch {
    validationErrors.push({
      key: 'private_address',
      message_he: 'כתובת פרטי ארוכה מדי (מקסימום 500 תווים)',
      message_key: 'clientOperations.businessProfile.errors.privateAddressTooLong',
    });
  }

  const allowedOpModes = new Set(BUSINESS_OPERATION_MODE_OPTIONS.map((o) => o.value));
  if (body.business_operation_mode !== null) {
    if (!allowedOpModes.has(body.business_operation_mode)) {
      validationErrors.push({
        key: 'business_operation_mode',
        message_he: 'אופן פעילות לא חוקי',
        message_key: 'clientOperations.businessProfile.errors.invalidOperationMode',
      });
    } else {
      business_operation_mode = body.business_operation_mode;
    }
  }

  const allowedCustomerTypes = new Set(PRIMARY_CUSTOMER_TYPE_OPTIONS.map((o) => o.value));
  if (body.primary_customer_type !== null) {
    if (!allowedCustomerTypes.has(body.primary_customer_type)) {
      validationErrors.push({
        key: 'primary_customer_type',
        message_he: 'קהל עיקרי לא חוקי',
        message_key: 'clientOperations.businessProfile.errors.invalidCustomerType',
      });
    } else {
      primary_customer_type = body.primary_customer_type;
    }
  }

  if (validationErrors.length) {
    const section = await getClientBusinessProfileSection(ctx, clientId);
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message_he: 'נא לתקן את השדות המסומנים',
      message_key: 'clientOperations.businessProfile.errors.fixMarkedFields',
      field_errors: validationErrors,
    };
  }

  const [{ data: existing, error: readErr }, { data: coreClient, error: coreReadErr }] = await Promise.all([
    supabaseAdmin
      .from('client_accounting_settings')
      .select(
        'id, version, has_business_vehicles, peak_months, is_seasonal_business, business_close_date'
      )
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('clients')
      .select('business_opened_on')
      .eq('organization_id', orgId)
      .eq('id', clientId)
      .maybeSingle(),
  ]);

  if (readErr) throw new AppError(500, readErr.message ?? 'client_accounting_settings read failed', 'SUPABASE_ERROR');
  if (coreReadErr) throw new AppError(500, coreReadErr.message ?? 'clients business_opened_on read failed', 'SUPABASE_ERROR');

  const existingRec = (existing ?? null) as {
    id?: string;
    version?: number;
    has_business_vehicles?: boolean | null;
    peak_months?: number[] | null;
    is_seasonal_business?: boolean | null;
    business_close_date?: string | null;
  } | null;
  const prevCoreOpenedOn =
    (coreClient as { business_opened_on?: string | null } | null)?.business_opened_on ?? null;

  let has_business_vehicles: boolean;
  if (body.has_business_vehicles !== undefined) {
    has_business_vehicles = Boolean(body.has_business_vehicles);
  } else if (existingRec) {
    has_business_vehicles = Boolean(existingRec.has_business_vehicles);
  } else {
    has_business_vehicles = false;
  }

  const preservedPeakRaw = existingRec?.peak_months;
  peak_months = uniqueSortedMonths(Array.isArray(preservedPeakRaw) ? preservedPeakRaw : []);
  is_seasonal_business = Boolean(existingRec?.is_seasonal_business ?? peak_months.length > 0);
  try {
    business_open_date = parseDateOnlyOptional(body.business_open_date);
  } catch {
    const section = await getClientBusinessProfileSection(ctx, clientId);
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message_he: 'תאריך פתיחת עסק לא חוקי',
      message_key: 'clientOperations.businessProfile.errors.invalidOpenDate',
      field_errors: [
        {
          key: 'business_open_date',
          message_he: 'תאריך פתיחת עסק לא חוקי',
          message_key: 'clientOperations.businessProfile.errors.invalidOpenDate',
        },
      ],
    };
  }
  business_close_date = existingRec?.business_close_date ?? null;

  const actorUserId = ctx.user.id;

  if (!existing) {
    // Create path: expected_version must be 0 for new rows.
    if (body.expected_version !== 0) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        message_he: 'המידע עודכן מאז שפתחת את הטופס. טען מחדש ונסה שוב.',
        message_key: 'clientOperations.businessProfile.errors.staleForm',
      };
    }

    const { error: insErr } = await supabaseAdmin.from('client_accounting_settings').insert({
      organization_id: orgId,
      client_id: clientId,
      business_domain,
      business_activity_description,
      business_address,
      private_address,
      business_operation_mode,
      primary_customer_type,
      is_seasonal_business,
      peak_months: is_seasonal_business ? peak_months : null,
      business_close_date,
      has_business_vehicles,
      version: 1,
      created_by: actorUserId,
      updated_by: actorUserId,
    });
    if (insErr) throw new AppError(500, insErr.message ?? 'client_accounting_settings insert failed', 'SUPABASE_ERROR');
    await persistCoreBusinessOpenedOn(orgId, clientId, business_open_date);

    await writeAudit({
      organizationId: orgId,
      actorUserId,
      moduleCode: 'client-operations',
      entityType: 'client_accounting_business_profile',
      entityId: clientId,
      action: AUDIT_ACTIONS.CLIENT_ACCOUNTING_BUSINESS_PROFILE_CREATED,
      payload: {
        client_id: clientId,
        created: true,
        changed_fields: [
          'business_domain',
          'business_activity_description',
          'business_address',
          'private_address',
          'business_operation_mode',
          'primary_customer_type',
          'is_seasonal_business',
          'peak_months',
          'business_open_date',
          'business_close_date',
          'has_business_vehicles',
        ],
        version_from: 0,
        version_to: 1,
      },
    });

    const section = await getClientBusinessProfileSection(ctx, clientId);
    return { ok: true, section };
  }

  const existingVersion = Number(existing.version ?? 0);
  if (body.expected_version !== existingVersion) {
    return {
      ok: false,
      code: 'VERSION_CONFLICT',
      message_he: 'המידע עודכן מאז שפתחת את הטופס. טען מחדש ונסה שוב.',
      message_key: 'clientOperations.businessProfile.errors.staleForm',
    };
  }

  const changedFields: string[] = [];
  const normalizedNew = {
    business_domain,
    business_activity_description,
    business_address,
    private_address,
    business_operation_mode,
    primary_customer_type,
    is_seasonal_business,
    peak_months: is_seasonal_business ? peak_months : [],
    business_close_date,
    has_business_vehicles,
  };

  const fieldsToCompare = [...BUSINESS_PROFILE_DB_COMPARE_KEYS];

  // Load old row to compute changed fields summary.
  const { data: oldRow } = await supabaseAdmin
    .from('client_accounting_settings')
    .select(
      'business_domain, business_activity_description, business_address, private_address, business_operation_mode, primary_customer_type, is_seasonal_business, peak_months, business_close_date, has_business_vehicles'
    )
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();

  for (const fieldKey of fieldsToCompare as readonly string[]) {
    const oldVal = (oldRow as Record<string, unknown> | null)?.[fieldKey];
    const newVal = (normalizedNew as Record<string, unknown>)[fieldKey];

    const normOld = fieldKey === 'peak_months' ? uniqueSortedMonths(Array.isArray(oldVal) ? oldVal : []) : oldVal ?? null;
    const normNew = fieldKey === 'peak_months' ? uniqueSortedMonths(Array.isArray(newVal) ? newVal : []) : newVal ?? null;

    if (JSON.stringify(normOld) !== JSON.stringify(normNew)) changedFields.push(fieldKey);
  }
  if ((prevCoreOpenedOn ?? null) !== (business_open_date ?? null)) {
    changedFields.push('business_open_date');
  }

  const { error: updErr } = await supabaseAdmin
    .from('client_accounting_settings')
    .update({
      business_domain,
      business_activity_description,
      business_address,
      private_address,
      business_operation_mode,
      primary_customer_type,
      is_seasonal_business,
      peak_months: is_seasonal_business ? peak_months : null,
      business_close_date,
      has_business_vehicles,
      version: existingVersion + 1,
      updated_by: actorUserId,
    })
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('version', existingVersion);

  if (updErr) throw new AppError(500, updErr.message ?? 'client_accounting_settings update failed', 'SUPABASE_ERROR');
  await persistCoreBusinessOpenedOn(orgId, clientId, business_open_date);

  await writeAudit({
    organizationId: orgId,
    actorUserId,
    moduleCode: 'client-operations',
    entityType: 'client_accounting_business_profile',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_ACCOUNTING_BUSINESS_PROFILE_UPDATED,
    payload: { client_id: clientId, changed_fields: changedFields.length ? changedFields : ['none'], version_from: existingVersion, version_to: existingVersion + 1 },
  });

  const section = await getClientBusinessProfileSection(ctx, clientId);
  return { ok: true, section };
}

