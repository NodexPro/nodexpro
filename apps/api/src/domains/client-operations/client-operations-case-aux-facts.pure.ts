import { isDeductionFileKind } from './client-operations-deduction-file-closure.pure.js';
import type { DeductionFileClosureByClient } from './client-operations-deduction-file-closure.service.js';

export type ClientOperationsCaseAuxFacts = {
  deductionFileClosureByClient: DeductionFileClosureByClient;
  assignedHandler: { user_id: string | null; full_name: string | null; email: string | null } | null;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

export function mapClientOperationsCaseAuxFactsJson(data: unknown): ClientOperationsCaseAuxFacts | null {
  const root = asObject(data);
  if (!root) return null;
  const byId: DeductionFileClosureByClient = new Map();
  for (const item of asArray(root.deduction_file_closure)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const kind = str(row.file_kind);
    const from = str(row.from_period_key);
    if (!clientId || !from || !isDeductionFileKind(kind)) continue;
    const current = byId.get(clientId) ?? {
      income_tax_deductions: [],
      national_insurance_deductions: [],
    };
    current[kind].push({
      from_period_key: from,
      to_period_key: row.to_period_key == null ? null : String(row.to_period_key),
    });
    byId.set(clientId, current);
  }
  const handler = asObject(root.assigned_handler);
  return {
    deductionFileClosureByClient: byId,
    assignedHandler: handler
      ? {
          user_id: handler.user_id == null ? null : str(handler.user_id) || null,
          full_name: handler.full_name == null ? null : String(handler.full_name),
          email: handler.email == null ? null : String(handler.email),
        }
      : null,
  };
}
