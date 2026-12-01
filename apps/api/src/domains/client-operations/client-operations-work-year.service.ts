/**
 * Persistence for Client Operations opened work-year tab identities.
 * Identities only — never writes applicability snapshots or tax settings.
 */

import { supabaseAdmin } from '../../db/client.js';
import { AppError, serviceUnavailable } from '../../shared/errors.js';
import { isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';

const OPENED_PERIODS_TABLE = 'client_operations_opened_operational_periods';

function assertQueryError(error: { message?: string } | null, fallback: string): void {
  if (error) throw new AppError(500, error.message || fallback, 'SUPABASE_ERROR');
}

export async function listOpenedWorkYearPeriodKeys(organizationId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from(OPENED_PERIODS_TABLE)
    .select('operational_period_key')
    .eq('organization_id', organizationId);
  if (error) {
    if (isSupabaseMissingTableError(error, OPENED_PERIODS_TABLE)) return [];
    assertQueryError(error, 'Failed to list opened work-year periods');
  }
  return [
    ...new Set(
      ((data ?? []) as Array<{ operational_period_key: string }>)
        .map((row) => row.operational_period_key)
        .filter(isOperationalPeriodKey),
    ),
  ].sort();
}

export async function insertOpenedWorkYearPeriodKeys(input: {
  organizationId: string;
  workYear: number;
  periodKeys: readonly string[];
  actorUserId: string | null;
}): Promise<{ inserted: number }> {
  const keys = [...new Set(input.periodKeys.filter(isOperationalPeriodKey))];
  if (!keys.length) return { inserted: 0 };
  const nowIso = new Date().toISOString();
  const rows = keys.map((operational_period_key) => ({
    organization_id: input.organizationId,
    operational_period_key,
    work_year: input.workYear,
    opened_at: nowIso,
    opened_by: input.actorUserId,
  }));
  const { error } = await supabaseAdmin.from(OPENED_PERIODS_TABLE).upsert(rows, {
    onConflict: 'organization_id,operational_period_key',
    ignoreDuplicates: true,
  });
  if (error) {
    if (isSupabaseMissingTableError(error, OPENED_PERIODS_TABLE)) {
      throw serviceUnavailable(
        'Work-year store is not applied',
        'CLIENT_OPERATIONS_WORK_YEAR_STORE_UNAVAILABLE',
      );
    }
    if (error.message?.includes('duplicate') || error.message?.includes('unique')) {
      return { inserted: 0 };
    }
    assertQueryError(error, 'Failed to open work-year periods');
  }
  return { inserted: keys.length };
}
