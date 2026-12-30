import { supabaseAdmin } from '../../db/client.js';
import { AppError, forbidden, badRequest, serviceUnavailable } from '../../shared/errors.js';
import {
  isSupabaseMissingColumnError,
  isSupabaseUniqueViolation,
} from '../../shared/supabase-errors.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { isCurrentAuthorizedClient } from './client-operations-authorized-client.js';
import { assertCanAccessClientFromContext } from './organization-client-access.js';
import type { RegistryQueryInput } from './client-operations-registry-presentation.pure.js';
import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';
import {
  buildNotesCellDisplayHe,
  notesCellTextEquals,
  resolveNotesCellTextForPeriod,
  type OperationalNoteAggregateRow,
} from './client-operations-notes.pure.js';

export {
  buildNotesCellDisplayHe,
  notesCellTextEquals,
  resolveNotesCellTextForPeriod,
  type NotesCellDisplay,
  type NotesCellTooltip,
} from './client-operations-notes.pure.js';

/** Existing type used only when inserting a new Excel notes cell. Not shown in UI. */
const NOTES_CELL_INSERT_TYPE_CODE = 'note_no_date';

export type OperationalNoteTypeDto = {
  code: string;
  label_he: string;
  sort_order: number;
  allows_reminder: boolean;
};

export type OperationalNoteDto = {
  id: string;
  client_id: string;
  type_code: string;
  type_label_he: string;
  body: string;
  reminder_at: string | null;
  created_at: string;
  updated_at: string;
};

function assertOrg(ctx: RequestContext): string {
  const orgId = ctx.organizationId;
  if (!orgId) throw forbidden('Active organization required');
  return orgId;
}

const NOTE_TYPES_TTL_MS = 60_000;
let noteTypesCache: { value: { types: OperationalNoteTypeDto[] }; expiresAt: number } | null = null;

export async function listOperationalNoteTypes(): Promise<{ types: OperationalNoteTypeDto[] }> {
  const now = Date.now();
  if (noteTypesCache && noteTypesCache.expiresAt > now) return noteTypesCache.value;
  const { data, error } = await supabaseAdmin
    .from('client_operational_note_types')
    .select('code, label_he, sort_order, allows_reminder')
    .order('sort_order', { ascending: true });
  if (error) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');
  const types = (data ?? []) as OperationalNoteTypeDto[];
  const value = { types };
  noteTypesCache = { value, expiresAt: now + NOTE_TYPES_TTL_MS };
  return value;
}

async function ensureClientInOrg(orgId: string, clientId: string): Promise<void> {
  if (isCurrentAuthorizedClient(orgId, clientId)) return;
  const { data } = await supabaseAdmin.from('clients').select('id').eq('organization_id', orgId).eq('id', clientId).maybeSingle();
  if (!data) throw forbidden('Client not found');
}

export function parseRegistryQueryInput(value: unknown): RegistryQueryInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const query = value as Record<string, unknown>;
  return {
    q: typeof query.q === 'string' ? query.q : null,
    sort_by: typeof query.sort_by === 'string' ? query.sort_by : null,
    sort_dir: query.sort_dir === 'asc' || query.sort_dir === 'desc' ? query.sort_dir : null,
    operational_period_key:
      typeof query.operational_period_key === 'string' ? query.operational_period_key : null,
    filter_operational_reporting:
      typeof query.filter_operational_reporting === 'string' ? query.filter_operational_reporting : null,
    filter_material: typeof query.filter_material === 'string' ? query.filter_material : null,
    filter_payroll: typeof query.filter_payroll === 'string' ? query.filter_payroll : null,
    filter_reporting_type:
      typeof query.filter_reporting_type === 'string' ? query.filter_reporting_type : null,
    filter_business_type:
      typeof query.filter_business_type === 'string' ? query.filter_business_type : null,
    filter_handler: typeof query.filter_handler === 'string' ? query.filter_handler : null,
    filter_reporting_kpi:
      typeof query.filter_reporting_kpi === 'string' ? query.filter_reporting_kpi : null,
    annual_kpi_tax_year:
      typeof query.annual_kpi_tax_year === 'number' || typeof query.annual_kpi_tax_year === 'string'
        ? query.annual_kpi_tax_year
        : null,
    workspace_scope: typeof query.workspace_scope === 'string' ? query.workspace_scope : null,
    workspace_subject_user_id:
      typeof query.workspace_subject_user_id === 'string' ? query.workspace_subject_user_id : null,
  };
}

function truncateBody(s: string, max: number): string {
  const t = (s ?? '').trim();
  if (t.length <= max) return t;
  return t.slice(0, max) + '…';
}

function pushNoteRow(
  map: Map<string, OperationalNoteAggregateRow[]>,
  row: {
    client_id: string;
    body: string;
    reminder_at: string | null;
    updated_at: string;
    type_code?: string | null;
    operational_period_key?: string | null;
  },
): void {
  if (!map.has(row.client_id)) map.set(row.client_id, []);
  map.get(row.client_id)!.push({
    body: row.body,
    reminder_at: row.reminder_at,
    updated_at: row.updated_at,
    type_code: row.type_code ?? null,
    operational_period_key: row.operational_period_key ?? null,
  });
}

export async function loadNotesAggregatesByClient(
  orgId: string,
  clientIds: string[],
): Promise<Map<string, OperationalNoteAggregateRow[]>> {
  const map = new Map<string, OperationalNoteAggregateRow[]>();
  if (!clientIds.length) return map;
  const withPeriod = await supabaseAdmin
    .from('client_operational_notes')
    .select('client_id, body, reminder_at, updated_at, type_code, operational_period_key')
    .eq('organization_id', orgId)
    .in('client_id', clientIds);
  if (!withPeriod.error) {
    for (const row of (withPeriod.data ?? []) as Array<{
      client_id: string;
      body: string;
      reminder_at: string | null;
      updated_at: string;
      type_code?: string | null;
      operational_period_key?: string | null;
    }>) {
      pushNoteRow(map, row);
    }
    return map;
  }
  if (!isSupabaseMissingColumnError(withPeriod.error, 'operational_period_key')) {
    throw new AppError(500, withPeriod.error.message ?? 'client_operational_notes query failed', 'SUPABASE_ERROR');
  }
  const { data, error } = await supabaseAdmin
    .from('client_operational_notes')
    .select('client_id, body, reminder_at, updated_at, type_code')
    .eq('organization_id', orgId)
    .in('client_id', clientIds);
  if (error) throw new AppError(500, error.message ?? 'client_operational_notes query failed', 'SUPABASE_ERROR');
  for (const row of (data ?? []) as Array<{
    client_id: string;
    body: string;
    reminder_at: string | null;
    updated_at: string;
    type_code?: string | null;
  }>) {
    pushNoteRow(map, row);
  }
  return map;
}

export async function ensureNotesHaveTypeCodes(
  orgId: string,
  clientIds: string[],
  notesByClient: Map<string, OperationalNoteAggregateRow[]>,
): Promise<Map<string, OperationalNoteAggregateRow[]>> {
  const missingType = [...notesByClient.values()].some((notes) =>
    notes.some((note) => !String(note.type_code ?? '').trim()),
  );
  if (!missingType) return notesByClient;
  return loadNotesAggregatesByClient(orgId, clientIds);
}

export type OperationalNoteMutationResult = {
  note?: OperationalNoteDto;
  notes: OperationalNoteDto[];
  registry: import('./client-operations.service.js').ClientOperationsRegistryResponse;
};

async function buildOperationalNoteMutationResult(
  ctx: RequestContext,
  clientId: string,
  note?: OperationalNoteDto,
  registryQuery: RegistryQueryInput = {},
): Promise<OperationalNoteMutationResult> {
  const [{ notes }, { listClientOperationsRegistry }] = await Promise.all([
    listOperationalNotes(ctx, clientId),
    import('./client-operations.service.js'),
  ]);
  const registry = await listClientOperationsRegistry(ctx, registryQuery);
  return note ? { note, notes, registry } : { notes, registry };
}

async function auditNote(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  noteId: string,
  action: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operational_note',
    entityId: noteId,
    action,
    payload: { client_id: clientId, note_id: noteId, ...extra },
  });
}

export async function listOperationalNotes(ctx: RequestContext, clientId: string): Promise<{ notes: OperationalNoteDto[] }> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  await assertCanAccessClientFromContext(ctx, clientId);

  const { types } = await listOperationalNoteTypes();
  const labelByCode = new Map(types.map((t) => [t.code, t.label_he]));

  const { data, error } = await supabaseAdmin
    .from('client_operational_notes')
    .select('id, client_id, type_code, body, reminder_at, created_at, updated_at')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .order('created_at', { ascending: false });

  if (error) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');

  const notes: OperationalNoteDto[] = (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.id as string,
    client_id: row.client_id as string,
    type_code: row.type_code as string,
    type_label_he: labelByCode.get(row.type_code as string) ?? (row.type_code as string),
    body: row.body as string,
    reminder_at: (row.reminder_at as string | null) ?? null,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  }));

  return { notes };
}

type ConflictRow = {
  note_id: string;
  client_id: string;
  client_display_name: string | null;
  reminder_at: string;
  type_label_he: string;
  body_preview: string;
};

export async function findReminderConflicts(
  orgId: string,
  excludeClientId: string,
  reminderAt: Date,
): Promise<ConflictRow[]> {
  const minuteStart = new Date(reminderAt);
  minuteStart.setSeconds(0, 0);
  const minuteEnd = new Date(minuteStart.getTime() + 60_000);

  const { data, error } = await supabaseAdmin
    .from('client_operational_notes')
    .select('id, client_id, reminder_at, body, type_code')
    .eq('organization_id', orgId)
    .neq('client_id', excludeClientId)
    .not('reminder_at', 'is', null)
    .gte('reminder_at', minuteStart.toISOString())
    .lt('reminder_at', minuteEnd.toISOString());

  if (error) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');

  const rows = (data ?? []) as Array<{ id: string; client_id: string; reminder_at: string; body: string; type_code: string }>;
  if (!rows.length) return [];

  const clientIds = [...new Set(rows.map((r) => r.client_id))];
  const { data: clientsData } = await supabaseAdmin.from('clients').select('id, display_name').in('id', clientIds);
  const nameById = new Map((clientsData ?? []).map((c: { id: string; display_name: string | null }) => [c.id, c.display_name]));

  const typeCodes = [...new Set(rows.map((r) => r.type_code))];
  const { data: typesData } = await supabaseAdmin.from('client_operational_note_types').select('code, label_he').in('code', typeCodes);
  const labelByCode = new Map((typesData ?? []).map((t: { code: string; label_he: string }) => [t.code, t.label_he]));

  return rows.map((row) => ({
    note_id: row.id,
    client_id: row.client_id,
    client_display_name: nameById.get(row.client_id) ?? null,
    reminder_at: row.reminder_at,
    type_label_he: labelByCode.get(row.type_code) ?? row.type_code,
    body_preview: truncateBody(row.body, 80),
  }));
}

/**
 * Reminders for toast candidate rendering.
 * We keep a moderate lookback/lookahead window so polling doesn't miss the due moment.
 */

export type DueReminderDto = {
  id: string;
  body: string;
  reminder_at: string;
  client_id: string;
  client_name: string | null;
  type_code: string;
  type_label_he: string;
  type_label_key: string | null;
};

/**
 * הערות reminders are disabled. Historical reminder_at rows are kept.
 * Work Engine remains the owner of all other program reminders.
 */
export async function getDueReminders(ctx: RequestContext): Promise<{ reminders: DueReminderDto[] }> {
  assertOrg(ctx);
  return { reminders: [] };
}

function notesPeriodSchemaRequired(): never {
  throw serviceUnavailable(
    'לא ניתן לשמור הערות לפני עדכון מסד הנתונים.',
    'CLIENT_OPERATIONS_NOTES_PERIOD_SCHEMA_REQUIRED',
  );
}

async function updatePeriodNotesCellRow(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  noteId: string,
  nextBody: string,
  periodKey: string,
): Promise<{ wrote: boolean }> {
  const { error } = await supabaseAdmin
    .from('client_operational_notes')
    .update({ body: nextBody })
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', noteId)
    .eq('operational_period_key', periodKey);
  if (error) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');
  await auditNote(ctx, orgId, clientId, noteId, AUDIT_ACTIONS.CLIENT_OPERATIONS_NOTE_UPDATED, {
    source: 'notes_cell',
    operational_period_key: periodKey,
  });
  return { wrote: true };
}

async function loadPeriodNotesCellRow(
  orgId: string,
  clientId: string,
  periodKey: string,
): Promise<{ id: string; body: string } | null> {
  const { data, error } = await supabaseAdmin
    .from('client_operational_notes')
    .select('id, body')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('operational_period_key', periodKey)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    if (isSupabaseMissingColumnError(error, 'operational_period_key')) notesPeriodSchemaRequired();
    throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');
  }
  return data ? { id: String(data.id), body: String(data.body ?? '') } : null;
}

/** Named command: set the registry הערות cell for one operational period. Does not delete history. */
export async function setClientOperationsNotesCellText(
  ctx: RequestContext,
  clientId: string,
  bodyText: string,
  operationalPeriodKey?: string | null,
): Promise<{ wrote: boolean }> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  await assertCanAccessClientFromContext(ctx, clientId);
  const nextBody = typeof bodyText === 'string' ? bodyText : '';
  const periodKey = String(operationalPeriodKey ?? '').trim();
  if (!isOperationalPeriodKey(periodKey)) {
    throw badRequest('operational_period_key required', 'OPERATIONAL_PERIOD_KEY_REQUIRED');
  }

  const [notesByClient, existing] = await Promise.all([
    loadNotesAggregatesByClient(orgId, [clientId]),
    loadPeriodNotesCellRow(orgId, clientId, periodKey),
  ]);
  const notes = notesByClient.get(clientId) ?? [];
  const current = resolveNotesCellTextForPeriod({ selectedPeriodKey: periodKey, notes }) ?? '';
  if (notesCellTextEquals(current, nextBody)) return { wrote: false };
  if (!existing) {
    const { data: created, error } = await supabaseAdmin
      .from('client_operational_notes')
      .insert({
        organization_id: orgId,
        client_id: clientId,
        type_code: NOTES_CELL_INSERT_TYPE_CODE,
        body: nextBody,
        reminder_at: null,
        operational_period_key: periodKey,
        created_by_user_id: ctx.user.id,
      })
      .select('id')
      .single();
    if (error) {
      if (isSupabaseMissingColumnError(error, 'operational_period_key')) notesPeriodSchemaRequired();
      if (isSupabaseUniqueViolation(error)) {
        const raced = await loadPeriodNotesCellRow(orgId, clientId, periodKey);
        if (!raced) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');
        if (notesCellTextEquals(raced.body, nextBody)) return { wrote: false };
        return updatePeriodNotesCellRow(ctx, orgId, clientId, raced.id, nextBody, periodKey);
      }
      throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');
    }
    await auditNote(ctx, orgId, clientId, String(created.id), AUDIT_ACTIONS.CLIENT_OPERATIONS_NOTE_CREATED, {
      source: 'notes_cell',
      operational_period_key: periodKey,
    });
    return { wrote: true };
  }

  if (notesCellTextEquals(existing.body, nextBody)) return { wrote: false };
  return updatePeriodNotesCellRow(ctx, orgId, clientId, existing.id, nextBody, periodKey);
}

const CONFLICT_UI = {
  title_he: 'התנגשות בתזכורת',
  message_he:
    'במועד שבחרת כבר קיימת תזכורת ללקוח אחר. האם ליצור בכל זאת, או לשנות תאריך/שעה?',
  button_create_anyway_he: 'ליצור בכל זאת',
  button_change_time_he: 'לשנות מועד',
} as const;

export async function createOperationalNote(
  ctx: RequestContext,
  clientId: string,
  body: {
    type_code: string;
    body: string;
    reminder_at?: string | null;
    ignore_reminder_conflict?: boolean;
    query?: unknown;
  },
): Promise<
  | OperationalNoteMutationResult
  | { conflict: true; ui: typeof CONFLICT_UI; conflicts: ConflictRow[] }
> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  await assertCanAccessClientFromContext(ctx, clientId);
  const text = (body.body ?? '').trim();
  if (!text) throw badRequest('body required');

  const { data: typeRow } = await supabaseAdmin
    .from('client_operational_note_types')
    .select('code, allows_reminder, label_he')
    .eq('code', body.type_code)
    .maybeSingle();
  if (!typeRow) throw badRequest('Invalid type_code');

  let reminderAt: Date | null = null;
  if (body.reminder_at) {
    if (!typeRow.allows_reminder) throw badRequest('This note type does not allow a reminder time');
    reminderAt = new Date(body.reminder_at);
    if (Number.isNaN(reminderAt.getTime())) throw badRequest('Invalid reminder_at');
  }

  if (reminderAt && !body.ignore_reminder_conflict) {
    const conflicts = await findReminderConflicts(orgId, clientId, reminderAt);
    if (conflicts.length) {
      return { conflict: true, ui: CONFLICT_UI, conflicts };
    }
  }

  const insert = {
    organization_id: orgId,
    client_id: clientId,
    type_code: body.type_code,
    body: text,
    reminder_at: reminderAt ? reminderAt.toISOString() : null,
    created_by_user_id: ctx.user.id,
  };

  const { data: created, error } = await supabaseAdmin.from('client_operational_notes').insert(insert).select('id').single();
  if (error) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');

  // Fetch only the created row (no full client notes list).
  const { data: createdRow, error: noteError } = await supabaseAdmin
    .from('client_operational_notes')
    .select('id, client_id, type_code, body, reminder_at, created_at, updated_at, client_operational_note_types(label_he)')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', created.id)
    .single();
  if (noteError) throw noteError;
  if (!createdRow) throw new Error('Note created but not found');

  const typeEmbedded = (createdRow as any).client_operational_note_types;
  const typeLabel = Array.isArray(typeEmbedded) ? typeEmbedded[0]?.label_he : typeEmbedded?.label_he;

  const note: OperationalNoteDto = {
    id: createdRow.id as string,
    client_id: createdRow.client_id as string,
    type_code: createdRow.type_code as string,
    type_label_he: (typeLabel as string | null | undefined) ?? (createdRow.type_code as string),
    body: createdRow.body as string,
    reminder_at: (createdRow.reminder_at as string | null) ?? null,
    created_at: createdRow.created_at as string,
    updated_at: createdRow.updated_at as string,
  };

  await auditNote(ctx, orgId, clientId, note.id, AUDIT_ACTIONS.CLIENT_OPERATIONS_NOTE_CREATED, {
    type_code: note.type_code,
  });
  return buildOperationalNoteMutationResult(ctx, clientId, note, parseRegistryQueryInput(body.query));
}

export async function updateOperationalNote(
  ctx: RequestContext,
  clientId: string,
  noteId: string,
  body: {
    type_code?: string;
    body?: string;
    reminder_at?: string | null;
    ignore_reminder_conflict?: boolean;
    query?: unknown;
  },
): Promise<
  | OperationalNoteMutationResult
  | { conflict: true; ui: typeof CONFLICT_UI; conflicts: ConflictRow[] }
> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  await assertCanAccessClientFromContext(ctx, clientId);

  const { data: existing } = await supabaseAdmin
    .from('client_operational_notes')
    .select('id, type_code, body, reminder_at')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', noteId)
    .maybeSingle();
  if (!existing) throw forbidden('Note not found');

  let typeCode = (body.type_code ?? existing.type_code) as string;
  const { data: typeRow } = await supabaseAdmin
    .from('client_operational_note_types')
    .select('code, allows_reminder, label_he')
    .eq('code', typeCode)
    .maybeSingle();
  if (!typeRow) throw badRequest('Invalid type_code');

  const text = body.body !== undefined ? (body.body ?? '').trim() : existing.body;
  if (!text) throw badRequest('body required');

  let reminderAt: Date | null =
    body.reminder_at === undefined
      ? existing.reminder_at
        ? new Date(existing.reminder_at as string)
        : null
      : body.reminder_at
        ? new Date(body.reminder_at)
        : null;

  if (body.reminder_at === '') reminderAt = null;

  if (reminderAt && Number.isNaN(reminderAt.getTime())) throw badRequest('Invalid reminder_at');
  if (!typeRow.allows_reminder) reminderAt = null;

  const oldMin = existing.reminder_at ? Math.floor(new Date(existing.reminder_at as string).getTime() / 60_000) : null;
  const newMin = reminderAt ? Math.floor(reminderAt.getTime() / 60_000) : null;
  const reminderTimeChanged = oldMin !== newMin;

  if (reminderAt && reminderTimeChanged && !body.ignore_reminder_conflict) {
    const conflicts = await findReminderConflicts(orgId, clientId, reminderAt);
    if (conflicts.length) {
      return { conflict: true, ui: CONFLICT_UI, conflicts };
    }
  }

  const { error } = await supabaseAdmin
    .from('client_operational_notes')
    .update({
      type_code: typeCode,
      body: text,
      reminder_at: reminderAt ? reminderAt.toISOString() : null,
    })
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', noteId);
  if (error) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');

  // Fetch only the updated row (no full client notes list).
  const { data: noteRow, error: noteError } = await supabaseAdmin
    .from('client_operational_notes')
    .select('id, client_id, type_code, body, reminder_at, created_at, updated_at, client_operational_note_types(label_he)')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', noteId)
    .single();
  if (noteError) throw noteError;
  if (!noteRow) throw new Error('Note not found');

  const typeEmbedded = (noteRow as any).client_operational_note_types;
  const typeLabel = Array.isArray(typeEmbedded) ? typeEmbedded[0]?.label_he : typeEmbedded?.label_he;

  const note: OperationalNoteDto = {
    id: noteRow.id as string,
    client_id: noteRow.client_id as string,
    type_code: noteRow.type_code as string,
    type_label_he: (typeLabel as string | null | undefined) ?? (noteRow.type_code as string),
    body: noteRow.body as string,
    reminder_at: (noteRow.reminder_at as string | null) ?? null,
    created_at: noteRow.created_at as string,
    updated_at: noteRow.updated_at as string,
  };

  await auditNote(ctx, orgId, clientId, note.id, AUDIT_ACTIONS.CLIENT_OPERATIONS_NOTE_UPDATED, {
    type_code: note.type_code,
  });
  return buildOperationalNoteMutationResult(ctx, clientId, note, parseRegistryQueryInput(body.query));
}

export async function deleteOperationalNote(
  ctx: RequestContext,
  clientId: string,
  noteId: string,
  body: { query?: unknown } = {},
): Promise<OperationalNoteMutationResult> {
  const orgId = assertOrg(ctx);
  await ensureClientInOrg(orgId, clientId);
  await assertCanAccessClientFromContext(ctx, clientId);
  const { data: existing } = await supabaseAdmin
    .from('client_operational_notes')
    .select('id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', noteId)
    .maybeSingle();
  if (!existing) throw forbidden('Note not found');
  const { error } = await supabaseAdmin
    .from('client_operational_notes')
    .delete()
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', noteId);
  if (error) throw new AppError(500, error.message ?? 'Database error', 'SUPABASE_ERROR');
  await auditNote(ctx, orgId, clientId, noteId, AUDIT_ACTIONS.CLIENT_OPERATIONS_NOTE_DELETED);
  return buildOperationalNoteMutationResult(ctx, clientId, undefined, parseRegistryQueryInput(body.query));
}
