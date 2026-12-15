import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest } from '../../shared/errors.js';
import { isSupabaseMissingRpcError } from '../../shared/supabase-errors.js';
import {
  EXPENSE_MGMT_CUSTOM_FIELD_MAX_TOTAL,
  EXPENSE_MGMT_CUSTOM_FIELD_OPTIONS_MAX,
  normalizeExpenseMgmtFieldType,
  parseExpenseMgmtOptionsJson,
  parseExpenseMgmtSelectedJson,
  type ExpenseMgmtCustomFieldRow,
} from './client-expense-mgmt-custom-fields.service.js';

export const INCOME_CUSTOM_FIELD_MAX_TOTAL = EXPENSE_MGMT_CUSTOM_FIELD_MAX_TOTAL;
export const INCOME_CUSTOM_FIELD_OPTIONS_MAX = EXPENSE_MGMT_CUSTOM_FIELD_OPTIONS_MAX;
export const INCOME_CUSTOM_FIELD_KEY_PREFIX = 'inc_cf_';
export const APPLY_INCOME_CUSTOM_FIELD_VALUES_RPC = 'apply_client_accounting_income_custom_field_values';
export const SAVE_CLIENT_ACCOUNTING_INCOME_BLOCK_RPC = 'save_client_accounting_income_block';

export type IncomeCustomFieldRow = ExpenseMgmtCustomFieldRow;

function toStrOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function isMissingIncomeCustomFieldsRelation(message: string): boolean {
  return /client_accounting_income_custom_fields/i.test(message) && /does not exist|schema cache/i.test(message);
}

export async function loadIncomeCustomFields(
  orgId: string,
  clientId: string
): Promise<IncomeCustomFieldRow[]> {
  const { data, error } = await supabaseAdmin
    .from('client_accounting_income_custom_fields')
    .select('*')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .order('sort_order', { ascending: true });
  if (error) {
    if (isMissingIncomeCustomFieldsRelation(error.message ?? '')) return [];
    throw new AppError(500, error.message ?? 'income custom fields read failed', 'SUPABASE_ERROR');
  }
  return (data ?? []) as IncomeCustomFieldRow[];
}

async function bumpIncomeVersion(
  orgId: string,
  clientId: string,
  userId: string,
  expectedVersion: number
): Promise<void> {
  const { error: updErr } = await supabaseAdmin
    .from('client_accounting_settings')
    .update({
      income_version: expectedVersion + 1,
      updated_by: userId,
    })
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('income_version', expectedVersion);
  if (updErr) throw new AppError(500, updErr.message ?? 'income version bump failed', 'SUPABASE_ERROR');
}

export type CreateIncomeCustomFieldInput = {
  label_he: string;
  field_type: string;
  options_lines?: string;
};

function parseOptionsLines(raw: string | undefined): string[] {
  if (!raw || !String(raw).trim()) return [];
  return String(raw)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function createIncomeCustomField(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  input: CreateIncomeCustomFieldInput,
  currentIncomeVersion: number
): Promise<IncomeCustomFieldRow> {
  const existing = await loadIncomeCustomFields(orgId, clientId);
  if (existing.length >= INCOME_CUSTOM_FIELD_MAX_TOTAL) {
    throw badRequest(`ניתן להוסיף עד ${INCOME_CUSTOM_FIELD_MAX_TOTAL} שדות מותאמים`);
  }

  const label = toStrOrNull(input.label_he);
  if (!label || label.length > 80) throw badRequest('שם שדה נדרש (עד 80 תווים)');

  const ft = String(input.field_type ?? '').trim();
  if (ft !== 'text' && ft !== 'enum_single' && ft !== 'enum_multi') {
    throw badRequest('סוג שדה לא חוקי');
  }

  let options_json: string[] | null = null;
  if (ft === 'enum_single' || ft === 'enum_multi') {
    const opts = parseOptionsLines(input.options_lines);
    if (opts.length < 1) throw badRequest('נא להזין לפחות אפשרות אחת');
    if (opts.length > INCOME_CUSTOM_FIELD_OPTIONS_MAX) {
      throw badRequest(`ניתן להגדיר עד ${INCOME_CUSTOM_FIELD_OPTIONS_MAX} אפשרויות`);
    }
    for (const o of opts) {
      if (o.length > 200) throw badRequest('אפשרות ארוכה מדי');
    }
    options_json = opts;
  }

  const id = crypto.randomUUID();
  const field_key = `${INCOME_CUSTOM_FIELD_KEY_PREFIX}${id}`;

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from('client_accounting_income_custom_fields')
    .insert({
      id,
      organization_id: orgId,
      client_id: clientId,
      field_key,
      label_he: label,
      field_type: ft,
      options_json: options_json ? options_json : null,
      value_text: null,
      value_enum: null,
      value_bool: null,
      value_selected_json: null,
      sort_order: existing.length,
      created_by: ctx.user.id,
      updated_by: ctx.user.id,
    })
    .select('*')
    .single();
  if (insErr || !inserted) {
    throw new AppError(500, insErr?.message ?? 'insert income custom field failed', 'SUPABASE_ERROR');
  }

  await bumpIncomeVersion(orgId, clientId, ctx.user.id, currentIncomeVersion);
  return inserted as IncomeCustomFieldRow;
}

export async function deleteIncomeCustomField(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  fieldId: string,
  currentIncomeVersion: number
): Promise<void> {
  const { data: row, error: delErr } = await supabaseAdmin
    .from('client_accounting_income_custom_fields')
    .delete()
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('id', fieldId)
    .select('id')
    .maybeSingle();
  if (delErr) throw new AppError(500, delErr.message ?? 'delete income custom field failed', 'SUPABASE_ERROR');
  if (!row) throw badRequest('שדה לא נמצא');

  await bumpIncomeVersion(orgId, clientId, ctx.user.id, currentIncomeVersion);
}

export function incomeCustomFieldValuesPayload(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (k.startsWith(INCOME_CUSTOM_FIELD_KEY_PREFIX)) out[k] = v;
  }
  return out;
}

async function applyIncomeCustomFieldValuesSequential(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  body: Record<string, unknown>
): Promise<void> {
  const rows = await loadIncomeCustomFields(orgId, clientId);
  const byKey = new Map(rows.map((r) => [r.field_key, r]));

  for (const [k, v] of Object.entries(body)) {
    if (!k.startsWith(INCOME_CUSTOM_FIELD_KEY_PREFIX)) continue;
    const row = byKey.get(k);
    if (!row) continue;

    const patch: Record<string, unknown> = { updated_by: ctx.user.id };
    const nft = normalizeExpenseMgmtFieldType(row.field_type);

    if (nft === 'text') {
      const s = toStrOrNull(v);
      if (s && s.length > 2000) throw badRequest(`ערך ארוך מדי לשדה ${row.label_he}`);
      patch.value_text = s;
      patch.value_enum = null;
      patch.value_bool = null;
      patch.value_selected_json = null;
    } else if (nft === 'enum_single') {
      const s = toStrOrNull(v);
      const opts = parseExpenseMgmtOptionsJson(row.options_json);
      if (s && !opts.includes(s)) throw badRequest(`ערך לא חוקי לשדה ${row.label_he}`);
      patch.value_enum = s;
      patch.value_text = null;
      patch.value_bool = null;
      patch.value_selected_json = null;
    } else if (nft === 'enum_multi') {
      let arr: string[] = [];
      if (Array.isArray(v)) {
        arr = v.map((x) => String(x).trim()).filter((s) => s.length > 0);
      } else if (typeof v === 'string' && String(v).trim()) {
        try {
          const p = JSON.parse(String(v)) as unknown;
          if (Array.isArray(p)) arr = p.map((x) => String(x).trim()).filter((s) => s.length > 0);
          else throw new Error('not array');
        } catch {
          throw badRequest(`ערך לא חוקי לשדה ${row.label_he}`);
        }
      } else if (v == null || v === '') {
        arr = [];
      } else {
        throw badRequest(`ערך לא חוקי לשדה ${row.label_he}`);
      }
      const opts = parseExpenseMgmtOptionsJson(row.options_json);
      for (const s of arr) {
        if (!opts.includes(s)) throw badRequest(`ערך לא חוקי לשדה ${row.label_he}`);
      }
      patch.value_selected_json = arr.length ? arr : null;
      patch.value_text = null;
      patch.value_enum = null;
      patch.value_bool = null;
    } else {
      let b: boolean | null = null;
      if (typeof v === 'boolean') b = v;
      else if (v === 'true' || v === true) b = true;
      else if (v === 'false' || v === false) b = false;
      else if (v == null || v === '') b = null;
      else throw badRequest(`ערך לא חוקי לשדה ${row.label_he}`);
      patch.value_bool = b;
      patch.value_text = null;
      patch.value_enum = null;
      patch.value_selected_json = null;
    }

    if (
      (row.value_text ?? null) === (patch.value_text ?? null) &&
      (row.value_enum ?? null) === (patch.value_enum ?? null) &&
      (row.value_bool ?? null) === (patch.value_bool ?? null) &&
      JSON.stringify(row.value_selected_json ?? null) === JSON.stringify(patch.value_selected_json ?? null)
    ) {
      continue;
    }

    const { error: uErr } = await supabaseAdmin
      .from('client_accounting_income_custom_fields')
      .update(patch)
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('id', row.id);
    if (uErr) throw new AppError(500, uErr.message ?? 'income custom field value update failed', 'SUPABASE_ERROR');
  }
}

export async function applyIncomeCustomFieldValuesFromBody(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  body: Record<string, unknown>
): Promise<void> {
  const payload = incomeCustomFieldValuesPayload(body);
  if (Object.keys(payload).length === 0) return;

  const { error } = await supabaseAdmin.rpc(APPLY_INCOME_CUSTOM_FIELD_VALUES_RPC, {
    p_organization_id: orgId,
    p_client_id: clientId,
    p_updated_by: ctx.user.id,
    p_values: payload,
  });
  if (!error) return;
  if (isSupabaseMissingRpcError(error, APPLY_INCOME_CUSTOM_FIELD_VALUES_RPC)) {
    await applyIncomeCustomFieldValuesSequential(ctx, orgId, clientId, body);
    return;
  }
  const message = String(error.message ?? '');
  if (/ערך/.test(message)) throw badRequest(message);
  throw new AppError(500, message || 'income custom field value update failed', 'SUPABASE_ERROR');
}

export { parseExpenseMgmtSelectedJson as parseIncomeCustomFieldSelectedJson };
