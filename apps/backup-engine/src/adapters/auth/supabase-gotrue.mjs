/**
 * Auth adapter for hosted / self-hosted GoTrue.
 * Completeness is schema + MFA tables + JWT in envelope, not postgres-only.
 */

export function authDumpFacts(inventory) {
  const mfa = Number(inventory.queries?.auth_mfa_factors);
  return {
    auth_users: inventory.queries?.auth_users ?? 'error',
    auth_identities: inventory.queries?.auth_identities ?? 'error',
    mfa_factors: Number.isFinite(mfa) ? mfa : inventory.queries?.auth_mfa_factors ?? 'error',
    mfa_table_present: mfa === -1 ? false : mfa >= 0 || inventory.queries?.auth_mfa_factors === '0',
    dump_ok: Boolean(inventory.schemas?.auth && inventory.schemas.auth.dump_exit_code === 0 && inventory.schemas.auth.dump_bytes > 0),
  };
}

export function jwtPresent(secretsEnvelope) {
  return Boolean(secretsEnvelope?.present?.includes?.('SUPABASE_JWT_SECRET'));
}
