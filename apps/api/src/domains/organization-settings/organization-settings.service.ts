/**
 * Organization settings service.
 * Owner-only edit. Multi-tenant isolation. Sensitive fields (bank) only for owner.
 */

import { supabaseAdmin } from '../../db/client.js';
import { AppError, forbidden, badRequest, notFound } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import { canAssignOrganizationCountry } from '../country-pack/country-registry-availability.pure.js';
import * as legalIdentityService from '../trial/legal-identity.service.js';
import * as trialService from '../trial/trial.service.js';
import * as fileAccess from '../file-access/file-access.service.js';
import { resolveActiveRulesetByDate } from '../country-pack/ruleset.service.js';
import { syncIncomeIssuerProfileFromOrganization } from '../income/income-issuer-profile-sync.service.js';
import { requireGuardedUpload, IMAGE_UPLOAD_KINDS } from '../../shared/file-content-guard.js';
import {
  OFFICE_LOGO_MAX_BYTES,
  sanitizeOfficeLogoBuffer,
  sanitizeOfficeWhatsappNumber,
} from '../../shared/office-logo-image.pure.js';

const LEGAL_ENTITY_TYPES = ['exempt_dealer', 'registered_dealer', 'company', 'other_corporation', 'other'] as const;

const LEGAL_ENTITY_TYPE_TO_LABEL_KEY: Record<string, string> = {
  exempt_dealer: 'settings.legalIdLabel.exemptDealer',
  registered_dealer: 'settings.legalIdLabel.registeredDealer',
  company: 'settings.legalIdLabel.company',
  other_corporation: 'settings.legalIdLabel.otherCorporation',
  other: 'settings.legalIdLabel.other',
};

const TRIAL_STATUS_TO_LABEL_KEY: Record<string, string> = {
  trialing: 'settings.ownerIdentity.trialActiveUntil',
  trial_expired: 'settings.ownerIdentity.trialExpired',
  converted: 'settings.ownerIdentity.trialConverted',
  blocked: 'settings.ownerIdentity.trialBlocked',
  not_started: 'settings.ownerIdentity.trialNotStarted',
  none: 'settings.ownerIdentity.trialNotStarted',
};

export interface OrganizationSettingsDto {
  capabilities: {
    canEditSettings: boolean;
    showBankDetails: boolean;
    showOwnerIdentity: boolean;
  };
  legalEntityTypeToLabelKey: Record<string, string>;
  ownerIdentity?: {
    masked: string;
    isLocked: boolean;
    lockedAt: string | null;
    legalIdLabelKey: string;
    trialStatusCode: string;
    trialStatusLabelKey: string;
    trialStatusValue: string | null;
    trialEndsAt: string | null;
    daysRemaining: number | null;
  };
  profile?: {
    organizationName: string | null;
    legalEntityType: string | null;
    legalIdNumber: string | null;
    legalIdLabelKey: string;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    postalCode: string | null;
    /** Canonical organization country — always `organizations.country_code`. */
    country: string | null;
    /** Set when `countries` registry is non-empty and this code is missing (GET only; PATCH rejects unknown codes). */
    countryWarning?: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
    logoFileAssetId: string | null;
    whatsappNumber: string | null;
  };
  documentIdentity?: {
    displayNameOnDocuments: string | null;
    displayPhoneOnDocuments: boolean;
    displayEmailOnDocuments: boolean;
    displayWebsiteOnDocuments: boolean;
    displayAddressOnDocuments: boolean;
    documentFooterNote: string | null;
    logoFileAssetId: string | null;
    logoPreviewUrl: string | null;
    displayLogoOnDocuments: boolean;
    displayLogoOnEmails: boolean;
  };
  signature?: {
    signatureText: string | null;
    signatureImageFileAssetId: string | null;
  };
  bankDetails?: {
    bankAccountHolder: string | null;
    bankName: string | null;
    bankBranch: string | null;
    bankAccountNumber: string | null;
    iban: string | null;
    swift: string | null;
    displayBankDetailsOnDocuments: boolean;
  };
  country_configuration?: {
    status: 'configured' | 'not_configured';
    active_pack: string | null;
    active_ruleset: string | null;
  };
}

function getLegalIdLabelKey(legalEntityType: string | null): string {
  if (!legalEntityType) return 'settings.legalIdLabel.generic';
  return LEGAL_ENTITY_TYPE_TO_LABEL_KEY[legalEntityType] ?? 'settings.legalIdLabel.generic';
}

/** If `countries` has at least one row, PATCH must use a registered `code`. */
async function assertCountryCodeRegisteredWhenRegistryPopulated(code: string): Promise<void> {
  const cc = code.trim().toUpperCase().slice(0, 2);
  if (cc.length !== 2) throw badRequest('Country must be a 2-letter code.', 'INVALID_COUNTRY_CODE');

  const { data: row, error } = await supabaseAdmin.from('countries').select('code').eq('code', cc).maybeSingle();
  if (error) throw error;
  if (row) return;

  const { data: sample, error: sampleErr } = await supabaseAdmin.from('countries').select('code').limit(1);
  if (sampleErr) throw sampleErr;
  if (!sample?.length) return;

  throw badRequest(
    'Country code is not registered in the platform country registry. Choose a registered country or add it via platform governance.',
    'COUNTRY_NOT_REGISTERED'
  );
}

async function getCountryRegistryWarningForDisplay(code: string | null): Promise<string | null> {
  if (!code || typeof code !== 'string') return null;
  const cc = code.trim().toUpperCase().slice(0, 2);
  if (cc.length !== 2) return null;

  const { data: row, error } = await supabaseAdmin.from('countries').select('code').eq('code', cc).maybeSingle();
  if (error) return null;
  if (row) return null;

  const { data: sample, error: sampleErr } = await supabaseAdmin.from('countries').select('code').limit(1);
  if (sampleErr || !sample?.length) return null;

  return 'This country code is not in the platform country registry. Country Pack eligibility may be limited until it is registered.';
}

async function autoConfigureOrganizationCountrySettings(
  organizationId: string,
  countryCode: string
): Promise<{ activePackCode: string; activeRulesetCode: string }> {
  const cc = countryCode.trim().toUpperCase();
  const { data: packs, error: packsErr } = await supabaseAdmin
    .from('country_packs')
    .select('id, pack_code, status')
    .eq('country_code', cc);
  if (packsErr) {
    throw new AppError(500, `Failed to load country packs for ${cc}.`, 'COUNTRY_PACK_QUERY_FAILED');
  }
  if (!packs?.length) {
    throw badRequest(`No country pack found for country ${cc}.`, 'COUNTRY_PACK_NOT_FOUND');
  }

  const activeEligiblePacks = packs.filter((p) => {
    const s = String(p.status ?? '').trim().toLowerCase();
    return s === 'enabled' || s === 'active';
  });
  const candidatePacks = activeEligiblePacks.length ? activeEligiblePacks : packs;
  const preferredPack =
    (cc === 'IL'
      ? candidatePacks.find((p) => String(p.pack_code ?? '').trim() === 'israel_base_pack')
      : null) ?? candidatePacks[0];
  const packId = String(preferredPack.id);
  const packCode = String(preferredPack.pack_code ?? '');

  const today = new Date().toISOString().slice(0, 10);
  let rulesetId = '';
  let rulesetCode = '';
  let activeForDate: { id: string; ruleset_code: string } | null = null;
  try {
    activeForDate = await resolveActiveRulesetByDate(packId, today);
  } catch (e) {
    if (e instanceof AppError) {
      // If resolver detects overlap/inconsistency, keep flow resilient and choose best available ruleset below.
      activeForDate = null;
    } else {
      throw new AppError(500, `Failed to resolve active ruleset for pack ${packCode}.`, 'RULESET_RESOLVE_FAILED');
    }
  }
  if (activeForDate) {
    rulesetId = activeForDate.id;
    rulesetCode = activeForDate.ruleset_code;
  } else {
    const { data: latestRows, error: latestErr } = await supabaseAdmin
      .from('country_pack_rulesets')
      .select('id, ruleset_code, status')
      .eq('country_pack_id', packId)
      .order('effective_from', { ascending: false })
      .limit(10);
    if (latestErr) {
      throw new AppError(500, `Failed to load rulesets for pack ${packCode}.`, 'RULESET_QUERY_FAILED');
    }
    const latest =
      (latestRows ?? []).find((r) => String(r.status ?? '').trim().toLowerCase() === 'active') ??
      (latestRows ?? [])[0] ??
      null;
    if (!latest) {
      throw badRequest(`No ruleset found for country pack ${packCode}.`, 'RULESET_NOT_FOUND');
    }
    rulesetId = String(latest.id);
    rulesetCode = String(latest.ruleset_code ?? '');
  }

  const { error: upsertErr } = await supabaseAdmin.from('organization_country_settings').upsert(
    {
      organization_id: organizationId,
      country_code: cc,
      active_country_pack_id: packId,
      active_ruleset_id: rulesetId,
      settings_status: 'configured',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id' }
  );
  if (upsertErr) {
    throw new AppError(500, `Failed to save organization country settings for ${organizationId}.`, 'ORGANIZATION_COUNTRY_SETTINGS_UPSERT_FAILED');
  }

  return {
    activePackCode: packCode,
    activeRulesetCode: rulesetCode,
  };
}

function getTrialStatusDisplay(
  trialStatus: string | undefined,
  endsAt: string | null | undefined
): { labelKey: string; value: string | null } {
  if (!trialStatus) return { labelKey: 'settings.ownerIdentity.trialNotStarted', value: null };
  const labelKey = TRIAL_STATUS_TO_LABEL_KEY[trialStatus] ?? trialStatus;
  if (trialStatus === 'trialing' && endsAt) {
    const d = new Date(endsAt);
    const formatted = d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    return { labelKey, value: formatted };
  }
  return { labelKey, value: null };
}

export async function getOrganizationSettings(ctx: RequestContext, orgId: string): Promise<OrganizationSettingsDto> {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');

  const perms = ctx.membership?.permissions ?? [];
  const [ownerIdentity, trial, orgRes, settingsRes, ocsRes] = await Promise.all([
    legalIdentityService.getOwnerIdentityForSettings(orgId),
    trialService.getTrialState(orgId),
    supabaseAdmin.from('organizations').select('name, legal_name, country_code, owner_user_id').eq('id', orgId).single(),
    supabaseAdmin.from('organization_settings').select('*').eq('organization_id', orgId).maybeSingle(),
    supabaseAdmin
      .from('organization_country_settings')
      .select('active_country_pack_id, active_ruleset_id')
      .eq('organization_id', orgId)
      .maybeSingle(),
  ]);
  const owner =
    (orgRes.data as { owner_user_id?: string | null } | null)?.owner_user_id === ctx.user.id;
  const canEditSettings =
    owner && (perms.includes('settings:write') || perms.includes('access_settings'));
  const trialDisplay = getTrialStatusDisplay(trial.trialStatus, trial.endsAt);

  const result: OrganizationSettingsDto = {
    capabilities: {
      canEditSettings,
      showBankDetails: owner,
      showOwnerIdentity: !!ownerIdentity,
    },
    legalEntityTypeToLabelKey: { ...LEGAL_ENTITY_TYPE_TO_LABEL_KEY },
  };

  if (ownerIdentity) {
    result.ownerIdentity = {
      masked: ownerIdentity.masked,
      isLocked: ownerIdentity.isLocked,
      lockedAt: ownerIdentity.lockedAt,
      legalIdLabelKey:
        ownerIdentity.legalIdentityType === 'tz' ? 'settings.legalIdLabel.teudatZehut' : 'settings.legalIdLabel.generic',
      trialStatusCode: trial.trialStatus,
      trialStatusLabelKey: trialDisplay.labelKey,
      trialStatusValue: trialDisplay.value,
      trialEndsAt: trial.endsAt ?? null,
      daysRemaining: trial.daysRemaining ?? null,
    };
  }

  const s = settingsRes.data as Record<string, unknown> | null;
  const orgRow = orgRes.data as {
    name: string;
    legal_name: string | null;
    country_code: string;
    owner_user_id?: string | null;
  } | null;

  const profileCountry = orgRow?.country_code ?? (s?.country as string) ?? null;
  const ocs = ocsRes.data as { active_country_pack_id?: string | null; active_ruleset_id?: string | null } | null;
  const activePackId = String(ocs?.active_country_pack_id ?? '');
  const activeRulesetId = String(ocs?.active_ruleset_id ?? '');

  const [countryWarning, packRes, rulesetRes] = await Promise.all([
    getCountryRegistryWarningForDisplay(profileCountry),
    activePackId
      ? supabaseAdmin.from('country_packs').select('pack_code').eq('id', activePackId).maybeSingle()
      : Promise.resolve({ data: null }),
    activeRulesetId
      ? supabaseAdmin
          .from('country_pack_rulesets')
          .select('ruleset_code, ruleset_version')
          .eq('id', activeRulesetId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  result.profile = {
    organizationName: (s?.organization_name as string) ?? orgRow?.name ?? null,
    legalEntityType: (s?.legal_entity_type as string) ?? null,
    legalIdNumber: (s?.legal_id_number as string) ?? null,
    legalIdLabelKey: getLegalIdLabelKey((s?.legal_entity_type as string) ?? null),
    addressLine1: (s?.address_line_1 as string) ?? null,
    addressLine2: (s?.address_line_2 as string) ?? null,
    city: (s?.city as string) ?? null,
    postalCode: (s?.postal_code as string) ?? null,
    country: profileCountry,
    countryWarning,
    phone: (s?.phone as string) ?? null,
    email: (s?.email as string) ?? null,
    website: (s?.website as string) ?? null,
    logoFileAssetId: (s?.logo_file_asset_id as string) ?? null,
    whatsappNumber: (s?.whatsapp_number as string) ?? null,
  };

  const logoFileAssetId = (s?.logo_file_asset_id as string) ?? null;
  let logoPreviewUrl: string | null = null;
  if (logoFileAssetId) {
    try {
      const opened = await fileAccess.getSecureOpenUrlForOrgFile(ctx, orgId, logoFileAssetId, 'settings');
      logoPreviewUrl = opened.url;
    } catch {
      logoPreviewUrl = null;
    }
  }

  result.documentIdentity = {
    displayNameOnDocuments: (s?.display_name_on_documents as string) ?? null,
    displayPhoneOnDocuments: s?.display_phone_on_documents === false ? false : true,
    displayEmailOnDocuments: s?.display_email_on_documents === false ? false : true,
    displayWebsiteOnDocuments: s?.display_website_on_documents === false ? false : true,
    displayAddressOnDocuments: s?.display_address_on_documents === false ? false : true,
    documentFooterNote: (s?.document_footer_note as string)?.trim() || null,
    logoFileAssetId,
    logoPreviewUrl,
    displayLogoOnDocuments: s?.display_logo_on_documents === false ? false : true,
    displayLogoOnEmails: s?.display_logo_on_emails === false ? false : true,
  };

  result.signature = {
    signatureText: (s?.signature_text as string) ?? null,
    signatureImageFileAssetId: (s?.signature_image_file_asset_id as string) ?? null,
  };

  if (owner) {
    result.bankDetails = {
      bankAccountHolder: (s?.bank_account_holder as string) ?? null,
      bankName: (s?.bank_name as string) ?? null,
      bankBranch: (s?.bank_branch as string) ?? null,
      bankAccountNumber: (s?.bank_account_number as string) ?? null,
      iban: (s?.iban as string) ?? null,
      swift: (s?.swift as string) ?? null,
      displayBankDetailsOnDocuments: s?.display_bank_details_on_documents === true,
    };
  }

  const activePackCode = packRes.data?.pack_code ? String(packRes.data.pack_code) : null;
  let activeRulesetCode: string | null = null;
  if (rulesetRes.data?.ruleset_code) {
    activeRulesetCode = rulesetRes.data.ruleset_version
      ? `${String(rulesetRes.data.ruleset_code)}.${String(rulesetRes.data.ruleset_version)}`
      : String(rulesetRes.data.ruleset_code);
  }
  result.country_configuration = {
    status: activePackId && activeRulesetId ? 'configured' : 'not_configured',
    active_pack: activePackCode,
    active_ruleset: activeRulesetCode,
  };

  return result;
}

/**
 * Secure file open for settings logo/signature. Delegates to shared file-access service.
 */
export async function getSettingsFileOpenUrl(
  ctx: RequestContext,
  orgId: string,
  fileAssetId: string
): Promise<{ url: string; expiresIn?: number }> {
  const result = await fileAccess.getSecureOpenUrlForOrgFile(ctx, orgId, fileAssetId, 'settings');
  return { url: result.url, expiresIn: result.expiresIn };
}

export interface PatchOrganizationSettingsBody {
  organizationName?: string | null;
  legalEntityType?: string | null;
  legalIdNumber?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  logoFileAssetId?: string | null;
  whatsappNumber?: string | null;
  displayNameOnDocuments?: string | null;
  displayPhoneOnDocuments?: boolean;
  displayEmailOnDocuments?: boolean;
  displayWebsiteOnDocuments?: boolean;
  displayAddressOnDocuments?: boolean;
  displayLogoOnDocuments?: boolean;
  displayLogoOnEmails?: boolean;
  documentFooterNote?: string | null;
  signatureText?: string | null;
  signatureImageFileAssetId?: string | null;
  bankAccountHolder?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccountNumber?: string | null;
  iban?: string | null;
  swift?: string | null;
  displayBankDetailsOnDocuments?: boolean;
}

function sanitizeWebsite(url: string | null | undefined): string | null {
  if (url == null || typeof url !== 'string') return null;
  const t = url.trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) return `https://${t}`;
  return t;
}

function sanitizePhone(phone: string | null | undefined): string | null {
  if (phone == null || typeof phone !== 'string') return null;
  const t = phone.trim();
  return t || null;
}

function sanitizeOfficeEmail(email: string | null | undefined): string | null {
  if (email == null || typeof email !== 'string') return null;
  const t = email.trim();
  if (!t) return null;
  if (t.length > 254) throw badRequest('Office email is too long.', 'INVALID_OFFICE_EMAIL');
  if (/\s/.test(t) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) {
    throw badRequest('Invalid office email.', 'INVALID_OFFICE_EMAIL');
  }
  return t;
}

export async function patchOrganizationSettings(
  ctx: RequestContext,
  orgId: string,
  body: PatchOrganizationSettingsBody
): Promise<OrganizationSettingsDto> {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');

  if (body.legalEntityType != null && body.legalEntityType !== '' && !LEGAL_ENTITY_TYPES.includes(body.legalEntityType as (typeof LEGAL_ENTITY_TYPES)[number])) {
    throw badRequest('Invalid legal_entity_type');
  }

  if (body.logoFileAssetId != null && body.logoFileAssetId !== '') {
    const logoFile = await fileAccess.validateOrgFileOwnership(ctx, orgId, body.logoFileAssetId);
    fileAccess.assertFileAllowedForSettingsImage(logoFile);
  }

  if (body.signatureImageFileAssetId != null && body.signatureImageFileAssetId !== '') {
    const sigFile = await fileAccess.validateOrgFileOwnership(ctx, orgId, body.signatureImageFileAssetId);
    fileAccess.assertFileAllowedForSettingsImage(sigFile);
  }

  const [{ data: orgBefore }, { data: existing }] = await Promise.all([
    supabaseAdmin.from('organizations').select('country_code, owner_user_id').eq('id', orgId).single(),
    supabaseAdmin.from('organization_settings').select('*').eq('organization_id', orgId).maybeSingle(),
  ]);
  if (!orgBefore) throw notFound('Organization not found');
  if ((orgBefore as { owner_user_id: string | null }).owner_user_id !== ctx.user.id) {
    throw forbidden('Only the organization owner can edit settings');
  }
  const previousOrgCountry = String((orgBefore as { country_code: string }).country_code).trim().toUpperCase().slice(0, 2);

  let effectiveCountryCode = previousOrgCountry;

  if (body.country !== undefined) {
    const raw = body.country?.trim() ?? '';
    if (!raw) throw badRequest('Country is required.', 'INVALID_COUNTRY_CODE');
    const cc = raw.slice(0, 2).toUpperCase();
    if (!canAssignOrganizationCountry({ code: cc, currentOrganizationCountryCode: previousOrgCountry })) {
      throw badRequest(
        'Country is not available for organization settings. Choose a registered official country.',
        'COUNTRY_NOT_AVAILABLE',
      );
    }
    await assertCountryCodeRegisteredWhenRegistryPopulated(cc);

    if (cc !== previousOrgCountry) {
      const { error: orgErr } = await supabaseAdmin
        .from('organizations')
        .update({ country_code: cc, updated_at: new Date().toISOString() })
        .eq('id', orgId);
      if (orgErr) throw orgErr;
      await writeAudit({
        organizationId: orgId,
        actorUserId: ctx.user.id,
        entityType: 'organization',
        entityId: orgId,
        action: AUDIT_ACTIONS.ORGANIZATION_UPDATED,
        payload: { field: 'country_code', from: previousOrgCountry, to: cc },
      });
    }
    effectiveCountryCode = cc;
  }

  const shouldAutoConfigureCountrySettings =
    body.country !== undefined && effectiveCountryCode.length === 2;

  if (shouldAutoConfigureCountrySettings) {
    const autoCfg = await autoConfigureOrganizationCountrySettings(orgId, effectiveCountryCode);
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      entityType: 'organization_country_settings',
      entityId: orgId,
      action: AUDIT_ACTIONS.ORGANIZATION_COUNTRY_SETTINGS_UPDATED,
      payload: {
        mode: body.country !== undefined ? 'automatic_on_settings_save_country_payload' : 'automatic_on_settings_save_backfill',
        country_code: effectiveCountryCode,
        active_pack: autoCfg.activePackCode,
        active_ruleset: autoCfg.activeRulesetCode,
      },
    });
  }

  const base = (existing ?? { organization_id: orgId }) as Record<string, unknown>;

  if (body.organizationName !== undefined) base.organization_name = body.organizationName?.trim() || null;
  if (body.legalEntityType !== undefined) base.legal_entity_type = body.legalEntityType?.trim() || null;
  if (body.legalIdNumber !== undefined) base.legal_id_number = body.legalIdNumber?.trim() || null;
  if (body.addressLine1 !== undefined) base.address_line_1 = body.addressLine1?.trim() || null;
  if (body.addressLine2 !== undefined) base.address_line_2 = body.addressLine2?.trim() || null;
  if (body.city !== undefined) base.city = body.city?.trim() || null;
  if (body.postalCode !== undefined) base.postal_code = body.postalCode?.trim() || null;
  if (body.phone !== undefined) base.phone = sanitizePhone(body.phone);
  if (body.email !== undefined) base.email = sanitizeOfficeEmail(body.email);
  if (body.website !== undefined) base.website = sanitizeWebsite(body.website);
  if (body.whatsappNumber !== undefined) {
    try {
      base.whatsapp_number = sanitizeOfficeWhatsappNumber(body.whatsappNumber);
    } catch {
      throw badRequest('Invalid WhatsApp number.', 'INVALID_OFFICE_WHATSAPP');
    }
  }
  if (body.logoFileAssetId !== undefined) base.logo_file_asset_id = body.logoFileAssetId || null;
  if (body.displayNameOnDocuments !== undefined) base.display_name_on_documents = body.displayNameOnDocuments?.trim() || null;
  if (body.displayPhoneOnDocuments !== undefined) base.display_phone_on_documents = body.displayPhoneOnDocuments;
  if (body.displayEmailOnDocuments !== undefined) base.display_email_on_documents = body.displayEmailOnDocuments;
  if (body.displayWebsiteOnDocuments !== undefined) base.display_website_on_documents = body.displayWebsiteOnDocuments;
  if (body.displayAddressOnDocuments !== undefined) base.display_address_on_documents = body.displayAddressOnDocuments;
  if (body.displayLogoOnDocuments !== undefined) base.display_logo_on_documents = body.displayLogoOnDocuments;
  if (body.displayLogoOnEmails !== undefined) base.display_logo_on_emails = body.displayLogoOnEmails;
  if (body.documentFooterNote !== undefined) base.document_footer_note = body.documentFooterNote?.trim() || null;
  if (body.signatureText !== undefined) base.signature_text = body.signatureText?.trim() || null;
  if (body.signatureImageFileAssetId !== undefined) base.signature_image_file_asset_id = body.signatureImageFileAssetId || null;
  if (body.bankAccountHolder !== undefined) base.bank_account_holder = body.bankAccountHolder?.trim() || null;
  if (body.bankName !== undefined) base.bank_name = body.bankName?.trim() || null;
  if (body.bankBranch !== undefined) base.bank_branch = body.bankBranch?.trim() || null;
  if (body.bankAccountNumber !== undefined) base.bank_account_number = body.bankAccountNumber?.trim() || null;
  if (body.iban !== undefined) base.iban = body.iban?.trim() || null;
  if (body.swift !== undefined) base.swift = body.swift?.trim() || null;
  if (body.displayBankDetailsOnDocuments !== undefined) base.display_bank_details_on_documents = body.displayBankDetailsOnDocuments;

  base.organization_id = orgId;
  base.updated_at = new Date().toISOString();
  base.country = effectiveCountryCode;

  const { error: settingsUpsertErr } = await supabaseAdmin
    .from('organization_settings')
    .upsert(base, { onConflict: 'organization_id' });
  if (settingsUpsertErr) {
    throw new AppError(500, 'Failed to save organization settings.', 'ORGANIZATION_SETTINGS_UPSERT_FAILED');
  }

  if (body.logoFileAssetId !== undefined) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      entityType: 'organization_settings',
      entityId: orgId,
      action: AUDIT_ACTIONS.ORGANIZATION_SETTINGS_LOGO_UPDATED,
      payload: { logoFileAssetId: base.logo_file_asset_id ?? null },
    });
  }
  if (body.signatureImageFileAssetId !== undefined) {
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      entityType: 'organization_settings',
      entityId: orgId,
      action: AUDIT_ACTIONS.ORGANIZATION_SETTINGS_SIGNATURE_UPDATED,
      payload: { signatureImageFileAssetId: base.signature_image_file_asset_id ?? null },
    });
  }

  if (body.organizationName !== undefined && body.organizationName?.trim()) {
    await supabaseAdmin.from('organizations').update({ name: body.organizationName.trim(), updated_at: new Date().toISOString() }).eq('id', orgId);
  }

  const shouldSyncIssuerProfile =
    body.organizationName !== undefined ||
    body.legalEntityType !== undefined ||
    body.legalIdNumber !== undefined ||
    body.country !== undefined;
  if (shouldSyncIssuerProfile) {
    await syncIncomeIssuerProfileFromOrganization(orgId, { actorUserId: ctx.user.id, audit: true });
  }

  return getOrganizationSettings(ctx, orgId);
}

const BUCKET_ORG_ASSETS = 'organization-assets';
let officeLogoBucketEnsured = false;
async function ensureOfficeLogoBucket(): Promise<void> {
  if (officeLogoBucketEnsured) return;
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET_ORG_ASSETS, { public: false });
  if (error && error.message !== 'Bucket already exists' && !error.message?.includes('already exists')) {
    console.error('[office-logo] bucket ensure failed:', error.message);
  }
  officeLogoBucketEnsured = true;
}

async function assertSettingsOwner(ctx: RequestContext, orgId: string): Promise<void> {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
  const { data: org } = await supabaseAdmin.from('organizations').select('owner_user_id').eq('id', orgId).single();
  if (!org) throw notFound('Organization not found');
  if ((org as { owner_user_id: string | null }).owner_user_id !== ctx.user.id) {
    throw forbidden('Only the organization owner can edit settings');
  }
}

export async function loadLinkedOfficeLogoBytes(
  orgId: string,
  fileAssetId: string | null | undefined,
): Promise<{ filename: string; mime: string; base64: string } | null> {
  const id = String(fileAssetId ?? '').trim();
  if (!id) return null;
  const [{ data: settings }, { data: asset }] = await Promise.all([
    supabaseAdmin
      .from('organization_settings')
      .select('logo_file_asset_id')
      .eq('organization_id', orgId)
      .maybeSingle(),
    supabaseAdmin
      .from('file_assets')
      .select('id, organization_id, storage_bucket, storage_key, file_name, mime_type, archived_at')
      .eq('id', id)
      .eq('organization_id', orgId)
      .maybeSingle(),
  ]);
  if ((settings as { logo_file_asset_id?: string | null } | null)?.logo_file_asset_id !== id) return null;
  const file = asset as {
    storage_bucket?: string | null;
    storage_key?: string;
    file_name?: string | null;
    mime_type?: string | null;
    archived_at?: string | null;
  } | null;
  if (!file?.storage_key || file.archived_at) return null;
  const bucket = file.storage_bucket ?? BUCKET_ORG_ASSETS;
  if (bucket === BUCKET_ORG_ASSETS) await ensureOfficeLogoBucket();
  const { data: blob, error } = await supabaseAdmin.storage.from(bucket).download(file.storage_key);
  if (error || !blob) return null;
  const buf = Buffer.from(await blob.arrayBuffer());
  const mime = String(file.mime_type ?? 'image/png').split(';')[0].trim() || 'image/png';
  if (!/^image\/(png|jpeg|jpg|webp)$/i.test(mime)) return null;
  return {
    filename: String(file.file_name ?? '').trim() || 'office-logo.png',
    mime,
    base64: buf.toString('base64'),
  };
}

export async function uploadOfficeLogo(
  ctx: RequestContext,
  orgId: string,
  body: Record<string, unknown>,
): Promise<OrganizationSettingsDto> {
  await assertSettingsOwner(ctx, orgId);
  const fileName = String(body.file_name ?? '').trim();
  const fileBase64 = String(body.file_base64 ?? '').trim();
  if (!fileName) throw badRequest('file_name is required');
  if (!fileBase64) throw badRequest('file_base64 is required');
  const raw = Buffer.from(fileBase64, 'base64');
  const guarded = await requireGuardedUpload({
    buf: raw,
    fileName,
    claimedMime: typeof body.mime_type === 'string' ? body.mime_type : null,
    maxBytes: OFFICE_LOGO_MAX_BYTES,
    allowedKinds: IMAGE_UPLOAD_KINDS.filter((kind) => kind !== 'gif'),
    actorUserId: ctx.user.id,
    organizationId: orgId,
  });
  let sanitized;
  try {
    sanitized = sanitizeOfficeLogoBuffer(raw);
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : 'office_logo_invalid', 'INVALID_OFFICE_LOGO');
  }
  await ensureOfficeLogoBucket();
  const storageKey = `${orgId}/office-logo/${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const { error: uploadError } = await supabaseAdmin.storage.from(BUCKET_ORG_ASSETS).upload(storageKey, sanitized.buffer, {
    contentType: sanitized.mime,
    upsert: false,
  });
  if (uploadError) throw badRequest(uploadError.message ?? 'Upload failed', 'OFFICE_LOGO_UPLOAD_FAILED');
  const { data: fileAsset, error: fileErr } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: orgId,
      storage_provider: 'supabase',
      storage_bucket: BUCKET_ORG_ASSETS,
      storage_key: storageKey,
      file_name: guarded.fileName,
      mime_type: sanitized.mime,
      file_size: sanitized.buffer.length,
      uploaded_by: ctx.user.id,
      access_level: 'organization',
      scan_status: guarded.scanStatus,
    })
    .select('id')
    .single();
  if (fileErr || !fileAsset) throw badRequest('office logo file record failed');
  const fileId = String((fileAsset as { id: string }).id);
  const fileRow = await fileAccess.validateOrgFileOwnership(ctx, orgId, fileId);
  fileAccess.assertFileAllowedForSettingsImage(fileRow);
  return patchOrganizationSettings(ctx, orgId, { logoFileAssetId: fileId });
}

export async function removeOfficeLogo(ctx: RequestContext, orgId: string): Promise<OrganizationSettingsDto> {
  await assertSettingsOwner(ctx, orgId);
  return patchOrganizationSettings(ctx, orgId, { logoFileAssetId: null });
}
