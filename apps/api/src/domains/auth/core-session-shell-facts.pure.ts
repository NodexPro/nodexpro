/** Live session-shell bags. Not a cache of rights. TypeScript still expands RBAC and entitlements. */

export type CoreSessionShellOrganization = {
  id: string;
  name: string;
  country_code: string | null;
  timezone: string | null;
};

export type CoreSessionShellModule = {
  module_id: string;
  code: string;
  nav_path: string | null;
  nav_label: string | null;
  nav_order: number | null;
  is_system: boolean | null;
  is_active: boolean | null;
};

export type CoreSessionShellSubscription = {
  module_id: string;
  status: string;
  ends_at: string | null;
  trial_ends_at: string | null;
};

export type CoreSessionShellFacts = {
  user_prefs: {
    timezone: string | null;
    date_format: string | null;
    display_currency_code: string | null;
    ui_language: string | null;
    active_organization_id: string | null;
  };
  organizations: CoreSessionShellOrganization[];
  country_settings: { settings_status: string | null; country_code: string | null } | null;
  login_emails: Array<{ email: string; status: string }>;
  organization_modules: CoreSessionShellModule[];
  subscriptions: CoreSessionShellSubscription[];
  trial_valid: boolean;
  member_module_ids: string[];
  countries: Array<{ code: string; name: string; status: string }>;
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

export function mapCoreSessionShellFactsJson(data: unknown): CoreSessionShellFacts | null {
  const root = asObject(data);
  if (!root) return null;
  const prefs = asObject(root.user_prefs);
  const organizations: CoreSessionShellOrganization[] = [];
  for (const item of asArray(root.organizations)) {
    const row = asObject(item);
    const id = str(row?.id);
    if (!id) continue;
    organizations.push({
      id,
      name: row?.name == null ? '' : String(row.name),
      country_code: row?.country_code == null ? null : String(row.country_code),
      timezone: row?.timezone == null ? null : String(row.timezone),
    });
  }
  const countrySettings = asObject(root.country_settings);
  const organization_modules: CoreSessionShellModule[] = [];
  for (const item of asArray(root.organization_modules)) {
    const row = asObject(item);
    const moduleId = str(row?.module_id);
    const code = str(row?.code);
    if (!moduleId || !code) continue;
    organization_modules.push({
      module_id: moduleId,
      code,
      nav_path: row?.nav_path == null ? null : String(row.nav_path),
      nav_label: row?.nav_label == null ? null : String(row.nav_label),
      nav_order: typeof row?.nav_order === 'number' ? row.nav_order : row?.nav_order == null ? null : Number(row.nav_order),
      is_system: row?.is_system == null ? null : Boolean(row.is_system),
      is_active: row?.is_active == null ? null : Boolean(row.is_active),
    });
  }
  const subscriptions: CoreSessionShellSubscription[] = [];
  for (const item of asArray(root.subscriptions)) {
    const row = asObject(item);
    const moduleId = str(row?.module_id);
    if (!moduleId) continue;
    subscriptions.push({
      module_id: moduleId,
      status: str(row?.status),
      ends_at: row?.ends_at == null ? null : String(row.ends_at),
      trial_ends_at: row?.trial_ends_at == null ? null : String(row.trial_ends_at),
    });
  }
  return {
    user_prefs: {
      timezone: prefs?.timezone == null ? null : String(prefs.timezone),
      date_format: prefs?.date_format == null ? null : String(prefs.date_format),
      display_currency_code:
        prefs?.display_currency_code == null ? null : String(prefs.display_currency_code),
      ui_language: prefs?.ui_language == null ? null : String(prefs.ui_language),
      active_organization_id:
        prefs?.active_organization_id == null ? null : str(prefs.active_organization_id) || null,
    },
    organizations,
    country_settings: countrySettings
      ? {
          settings_status:
            countrySettings.settings_status == null ? null : String(countrySettings.settings_status),
          country_code: countrySettings.country_code == null ? null : String(countrySettings.country_code),
        }
      : null,
    login_emails: asArray(root.login_emails)
      .map((item) => asObject(item))
      .filter((row): row is Record<string, unknown> => Boolean(row && str(row.email)))
      .map((row) => ({ email: String(row.email), status: str(row.status) })),
    organization_modules,
    subscriptions,
    trial_valid: root.trial_valid === true,
    member_module_ids: asArray(root.member_module_ids).map((id) => str(id)).filter(Boolean),
    countries: asArray(root.countries)
      .map((item) => asObject(item))
      .filter((row): row is Record<string, unknown> => Boolean(row && str(row.code)))
      .map((row) => ({
        code: str(row.code),
        name: row.name == null ? str(row.code) : String(row.name),
        status: str(row.status) || 'active',
      })),
  };
}

/**
 * Preload uses the request org header (or null so SQL coalesces to stored active org).
 * Reuse only when that is the same org buildMeResponse would ask for.
 */
export function canReusePreloadedSessionShellFacts(input: {
  requestedOrganizationId: string | null;
  candidateOrganizationId: string | null;
  storedOrganizationId: string | null;
}): boolean {
  const requested = input.requestedOrganizationId ?? null;
  const candidate = input.candidateOrganizationId ?? null;
  if (requested === candidate) return true;
  if (requested == null && candidate != null && candidate === (input.storedOrganizationId ?? null)) {
    return true;
  }
  return false;
}

/** Optional shell must not reject the session aggregate. Table reads remain the fallback. */
export async function loadSessionShellFactsSafe(
  loader: () => Promise<CoreSessionShellFacts | null>,
): Promise<CoreSessionShellFacts | null> {
  try {
    return await loader();
  } catch {
    return null;
  }
}
