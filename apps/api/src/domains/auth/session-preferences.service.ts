import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import {
  additionalEmailAllowedActions,
  type AdditionalLoginEmailRow,
} from '../account-security/account-security.pure.js';
import { buildAccountSecurityAggregate } from '../account-security/account-security.service.js';
import type { CoreSessionShellFacts } from './core-session-shell-facts.pure.js';
import {
  normalizeCountryRegistryCode,
  selectUserFacingRegistryCountries,
} from '../country-pack/country-registry-availability.pure.js';
import { buildUserLocalizationAggregate } from '../platform-localization/platform-localization.service.js';
import {
  localizeCountryOptionLabel,
  localizeTimezoneLabel,
  resolvePersistedUiLanguage,
} from '../platform-localization/platform-localization.pure.js';
import type { AccountSecurityAggregate, LocalizationAggregate } from '../../types/api.js';

function fallbackSlices(ctx: RequestContext): {
  account_security: AccountSecurityAggregate;
  localization: LocalizationAggregate;
} {
  return {
    account_security: {
      primary_login_email: ctx.user.email,
      primary_email_verified: Boolean(ctx.user.emailVerified),
      additional_login_email: null,
      additional_status: null,
      additional_pending_email: null,
      allowed_actions: ['request_additional_login_email'],
      password_indicator: '••••••••••••',
      password_reveal_forbidden: true,
    },
    localization: {
      country: {
        code: null,
        options: [],
        pack_status: null,
        legal_jurisdiction_note:
          'Country is owned by Country Pack. Changing a UI preference does not silently change tax jurisdiction.',
      },
      language: {
        current: resolvePersistedUiLanguage(ctx.user.uiLanguage),
        persisted: Boolean(ctx.user.uiLanguage),
        options: [
          { locale: 'en', name: 'English', direction: 'ltr' },
          { locale: 'he', name: 'עברית', direction: 'rtl' },
        ],
      },
      timezone: {
        current: 'Asia/Jerusalem',
        options: [
          {
            value: 'Asia/Jerusalem',
            label: localizeTimezoneLabel('Asia/Jerusalem', ctx.user.uiLanguage),
          },
          { value: 'UTC', label: localizeTimezoneLabel('UTC', ctx.user.uiLanguage) },
        ],
        historical_note: 'Does not rewrite stored timestamps.',
      },
      date_format: {
        current: 'DD/MM/YYYY',
        options: [
          { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
          { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
          { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
        ],
      },
      display_currency: {
        current: 'ILS',
        options: [
          { code: 'ILS', label: 'ILS — ₪ Israeli New Shekel', symbol: '₪' },
          { code: 'USD', label: 'USD — $ United States Dollar', symbol: '$' },
          { code: 'EUR', label: 'EUR — € Euro', symbol: '€' },
        ],
        accounting_base_note:
          'Accounting Base remains the financial source of truth. Display currency does not convert invoices, rewrite entries, or change tax.',
      },
    },
  };
}

function accountSecurityFromLoginEmails(
  ctx: RequestContext,
  emails: Array<{ email: string; status: string }>,
): AccountSecurityAggregate {
  const rows: AdditionalLoginEmailRow[] = emails
    .filter((row) => row.status !== 'revoked')
    .map((row) => ({
      email: row.email,
      status: row.status as AdditionalLoginEmailRow['status'],
    }));
  const verified = rows.find((row) => row.status === 'verified') ?? null;
  const pending = rows.find(
    (row) => row.status === 'pending_verification' || row.status === 'pending_replacement',
  );
  return {
    primary_login_email: ctx.user.email,
    primary_email_verified: Boolean(ctx.user.emailVerified),
    additional_login_email: verified?.email ?? null,
    additional_status: verified?.status ?? pending?.status ?? null,
    additional_pending_email: pending?.email ?? null,
    allowed_actions: additionalEmailAllowedActions(rows),
    password_indicator: '••••••••••••',
    password_reveal_forbidden: true,
  };
}

export async function loadSessionPreferenceSlices(
  ctx: RequestContext,
  preloaded?: CoreSessionShellFacts | null,
): Promise<{ account_security: AccountSecurityAggregate; localization: LocalizationAggregate }> {
  try {
  const activeOrg = ctx.organizationId
    ? preloaded?.organizations.find((org) => org.id === ctx.organizationId)
    : undefined;
  const [{ data: userRow }, { data: orgRow }, { data: countryRows }, countrySettings, account_security] = await Promise.all([
    preloaded
      ? Promise.resolve({
          data: {
            timezone: preloaded.user_prefs.timezone,
            date_format: preloaded.user_prefs.date_format,
            display_currency_code: preloaded.user_prefs.display_currency_code,
            ui_language: preloaded.user_prefs.ui_language,
          },
        })
      : supabaseAdmin
          .from('users')
          .select('timezone, date_format, display_currency_code, ui_language')
          .eq('id', ctx.user.id)
          .maybeSingle(),
    preloaded
      ? Promise.resolve({
          data: activeOrg
            ? { timezone: activeOrg.timezone, country_code: activeOrg.country_code }
            : null,
        })
      : ctx.organizationId
        ? supabaseAdmin
            .from('organizations')
            .select('timezone, country_code')
            .eq('id', ctx.organizationId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    preloaded
      ? Promise.resolve({ data: preloaded.countries })
      : supabaseAdmin.from('countries').select('code, name, status').eq('status', 'active').order('code'),
    preloaded
      ? Promise.resolve({ data: preloaded.country_settings })
      : ctx.organizationId
        ? supabaseAdmin
            .from('organization_country_settings')
            .select('settings_status, country_code')
            .eq('organization_id', ctx.organizationId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    preloaded
      ? Promise.resolve(accountSecurityFromLoginEmails(ctx, preloaded.login_emails))
      : buildAccountSecurityAggregate(ctx, Boolean(ctx.user.emailVerified)),
  ]);

  const orgCountryCode =
    (typeof orgRow?.country_code === 'string' && orgRow.country_code) ||
    (typeof countrySettings?.data?.country_code === 'string' && countrySettings.data.country_code) ||
    null;
  const visibleRows = selectUserFacingRegistryCountries(
    ((countryRows ?? []) as Array<{ code: string; name: string; status: string }>).map((row) => ({
      code: normalizeCountryRegistryCode(row.code),
      name: row.name,
      status: row.status,
    })),
  );
  const uiLanguageRaw =
    ctx.user.uiLanguage ?? (typeof userRow?.ui_language === 'string' ? userRow.ui_language : null);
  const uiLanguage = resolvePersistedUiLanguage(uiLanguageRaw);
  const intlLocale = uiLanguage === 'he' ? 'he' : 'en';
  const countryOptions = visibleRows
    .map((row) => ({
      code: row.code,
      label: localizeCountryOptionLabel(row.code, uiLanguage, row.name),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, intlLocale, { sensitivity: 'base' }));
  if (orgCountryCode && !countryOptions.some((row) => row.code === orgCountryCode)) {
    countryOptions.unshift({
      code: orgCountryCode,
      label: localizeCountryOptionLabel(orgCountryCode, uiLanguage, orgCountryCode),
    });
  }

  const localization = await buildUserLocalizationAggregate(ctx, {
    timezone: typeof userRow?.timezone === 'string' ? userRow.timezone : null,
    dateFormat: typeof userRow?.date_format === 'string' ? userRow.date_format : null,
    displayCurrencyCode: typeof userRow?.display_currency_code === 'string' ? userRow.display_currency_code : null,
    uiLanguage,
    uiLanguagePersisted: Boolean(uiLanguageRaw && String(uiLanguageRaw).trim()),
    orgTimezone: typeof orgRow?.timezone === 'string' ? orgRow.timezone : null,
    orgCountryCode,
    countryOptions,
    countryPackStatus: typeof countrySettings?.data?.settings_status === 'string'
      ? countrySettings.data.settings_status
      : null,
    skipCatalogSeed: true,
  });

  return { account_security, localization };
  } catch {
    return fallbackSlices(ctx);
  }
}
