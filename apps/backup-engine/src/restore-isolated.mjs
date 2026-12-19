/**
 * Isolated platform restore gate. Not Windows Recovery Assistant.
 * PostgreSQL-only archives are not a platform restore.
 */
import { engineStatusFrom } from './dump.mjs';

export function isolatedRestoreGate(components) {
  const status = engineStatusFrom(components);
  if (status !== 'COMPLETE') {
    return {
      allowed: false,
      status,
      reason: 'postgres_only_is_not_platform_restore',
    };
  }
  return { allowed: true, status, reason: 'complete_archive' };
}

export function isolatedRestoreNeeds(env = process.env) {
  return {
    postgres_url: Boolean(String(env.NX_ISOLATED_PG_URL ?? '').trim()),
    supabase_auth: Boolean(String(env.NX_ISOLATED_AUTH_URL ?? '').trim()),
    storage_gateway: Boolean(String(env.NX_ISOLATED_STORAGE_URL ?? '').trim()),
  };
}

export function isolatedPlatformRestoreReady(env = process.env) {
  const needs = isolatedRestoreNeeds(env);
  return needs.postgres_url && needs.supabase_auth && needs.storage_gateway;
}
