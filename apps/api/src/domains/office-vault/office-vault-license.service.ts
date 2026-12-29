/**
 * License purpose for Office Vault D3 standalone tenants.
 * Missing schema (migrations not applied) is treated as accounting_office.
 * Does not change evaluateModuleEntitlement expected results for accounting offices.
 */

import { supabaseAdmin } from '../../db/client.js';
import { isSupabaseMissingRpcError, isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import { parseLicensePurpose, type OfficeVaultLicensePurpose } from './office-vault.pure.js';

let orgStateTableAvailable: boolean | null = null;

function schemaUnavailable(error: { message?: string; code?: string } | null): boolean {
  return Boolean(error && (isSupabaseMissingTableError(error) || isSupabaseMissingRpcError(error)));
}

export async function loadOfficeVaultLicensePurpose(
  organizationId: string | null | undefined,
): Promise<OfficeVaultLicensePurpose> {
  if (!organizationId) return 'accounting_office';
  if (orgStateTableAvailable === false) return 'accounting_office';
  const { data, error } = await supabaseAdmin
    .from('office_vault_org_state')
    .select('license_purpose')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) {
    if (schemaUnavailable(error)) {
      orgStateTableAvailable = false;
      return 'accounting_office';
    }
    throw error;
  }
  orgStateTableAvailable = true;
  return parseLicensePurpose(data?.license_purpose);
}
