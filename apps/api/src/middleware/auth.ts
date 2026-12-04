import { Request, Response, NextFunction } from 'express';
import { createClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import { supabaseAdmin } from '../db/client.js';
import { forbidden, unauthorized } from '../shared/errors.js';
import { explicitOrgHeaderDecision } from '../domains/auth/explicit-org-header.pure.js';
import { recordRequestStageTimings, timedFetch } from '../shared/request-timing.js';
import type { AppUser, OrgMembership, RequestContext } from '../shared/context.js';
import { ensureAppUser } from '../domains/auth/auth.service.js';
import { loadOrgMembershipForUser, resolveStoredOrSingleAutoOrgContext } from '../domains/auth/active-organization.service.js';
import {
  APP_USER_NOT_ACTIVE_CODE,
  APP_USER_NOT_ACTIVE_MESSAGE,
  isAppUserStatusActive,
} from '../domains/auth/user-authorization.pure.js';
import { readAuthenticatorAssurance } from '../shared/privileged-mfa.pure.js';
import { getPrivilegedMfaGate } from '../shared/privileged-mfa-gate.js';
import { deviceCredentialFromCookie } from '../domains/auth/mfa-trusted-device.pure.js';
import { recognizeTrustedDevice } from '../domains/auth/mfa-trusted-device.service.js';
import { assertRequestNotContained } from '../shared/security-containment.service.js';
import { isHighRiskChallengePath, isHighRiskLoginPending, isMfaChallengePending } from '../shared/login-risk.service.js';
import { aal1RequestRequiresMfaChallenge, classifyMfaEnrollmentFromListed } from '../shared/mfa-session-state.pure.js';

// `timedFetch` only adds per-request call accounting for the Server-Timing header (measurement, no behavior).
const supabaseAuth = createClient(config.supabaseUrl, config.supabaseAnonKey, { global: { fetch: timedFetch } });

export async function authMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    next(unauthorized('Missing or invalid Authorization header'));
    return;
  }

  // Live GoTrue check every request. A process-local getUser TTL would keep a revoked
  // access token authorized until expiry of that window — logout/revocation must fail closed.
  const authStarted = performance.now();
  const { data: { user: authUser }, error } = await supabaseAuth.auth.getUser(token);
  recordRequestStageTimings({ auth: performance.now() - authStarted });
  if (error || !authUser) {
    next(unauthorized('Invalid or expired token'));
    return;
  }

  const sessionStarted = performance.now();
  let appUserRow = (
    await supabaseAdmin
      .from('users')
      .select('id, auth_user_id, email, full_name, status, ui_language')
      .eq('auth_user_id', authUser.id)
      .single()
  ).data;
  if (!appUserRow) {
    try {
      await ensureAppUser(authUser.id, authUser.email ?? '', authUser.user_metadata?.full_name);
      appUserRow = (
        await supabaseAdmin
          .from('users')
          .select('id, auth_user_id, email, full_name, status, ui_language')
          .eq('auth_user_id', authUser.id)
          .single()
      ).data ?? null;
    } catch {
      // ignore
    }
  }
  if (!appUserRow) {
    next(unauthorized('Application user not found'));
    return;
  }

  // Re-read users.status every request. A valid JWT must not keep a suspended/deleted account authorized.
  recordRequestStageTimings({ session: performance.now() - sessionStarted });
  if (!isAppUserStatusActive(appUserRow.status)) {
    next(unauthorized(APP_USER_NOT_ACTIVE_MESSAGE, APP_USER_NOT_ACTIVE_CODE));
    return;
  }

  const dbEmail = typeof appUserRow.email === 'string' ? appUserRow.email.trim() : '';
  const jwtEmail = typeof authUser.email === 'string' ? authUser.email.trim() : '';
  const rawUiLang = typeof appUserRow.ui_language === 'string' ? appUserRow.ui_language.trim() : '';
  const uiLanguage = /^[a-z]{2}(-[A-Z]{2})?$/.test(rawUiLang) ? rawUiLang : null;

  const user: AppUser = {
    id: appUserRow.id,
    authUserId: appUserRow.auth_user_id,
    // Prefer DB email; fall back to JWT so permission allowlists match the signed-in identity when users row is stale.
    email: dbEmail || jwtEmail,
    fullName: appUserRow.full_name,
    status: appUserRow.status,
    uiLanguage,
    emailVerified: Boolean(authUser.email_confirmed_at),
  };

  const rawOrgHeader = req.headers['x-organization-id'];
  const orgIdHeader = typeof rawOrgHeader === 'string' && rawOrgHeader.trim() ? rawOrgHeader.trim() : undefined;
  const authenticatorAssurance = readAuthenticatorAssurance(token);
  const path = String(req.originalUrl ?? req.path ?? '').split('?')[0] ?? '';
  const deviceCredential = deviceCredentialFromCookie(typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined);

  const orgPromise = (async (): Promise<
    | { ok: true; membership: OrgMembership | null; organizationId: string | null }
    | { ok: false }
  > => {
    let membership: OrgMembership | null = null;
    let organizationId: string | null = null;
    if (orgIdHeader) {
      membership = await loadOrgMembershipForUser(user.id, orgIdHeader);
      const headerDecision = explicitOrgHeaderDecision({
        headerPresent: true,
        membershipFound: Boolean(membership),
        identityBootstrap: isHighRiskChallengePath(path),
      });
      if (headerDecision === 'reject_not_member') {
        return { ok: false };
      }
      if (membership) organizationId = membership.organizationId;
    }
    if (!organizationId) {
      const resolved = await resolveStoredOrSingleAutoOrgContext(user.id);
      organizationId = resolved.organizationId;
      membership = resolved.membership;
    }
    return { ok: true, membership, organizationId };
  })();

  const trustedDevicePromise =
    deviceCredential && getPrivilegedMfaGate().trustedDevicesReady
      ? recognizeTrustedDevice(user.id, deviceCredential).catch(() => false)
      : Promise.resolve(false);

  const identityBootstrap = isHighRiskChallengePath(path);
  const highRiskPromise =
    authenticatorAssurance !== 'aal2' && !identityBootstrap
      ? Promise.all([
          isHighRiskLoginPending(user.authUserId),
          isMfaChallengePending(user.authUserId),
          user.authUserId
            ? supabaseAdmin.auth.admin.mfa.listFactors({ userId: user.authUserId }).catch(() => null)
            : Promise.resolve(null),
        ]).then(([highRisk, mfaPending, listed]) =>
          aal1RequestRequiresMfaChallenge({
            identityBootstrap: false,
            assurance: authenticatorAssurance,
            enrollment: listed ? classifyMfaEnrollmentFromListed(listed) : null,
            highRiskPending: highRisk,
            mfaChallengePending: mfaPending,
          }),
        )
      : Promise.resolve(false);

  const membershipStarted = performance.now();
  const [orgResult, trustedDevice] = await Promise.all([orgPromise, trustedDevicePromise]);
  recordRequestStageTimings({ membership: performance.now() - membershipStarted });
  if (!orgResult.ok) {
    next(forbidden('Not a member of this organization'));
    return;
  }
  const { membership, organizationId } = orgResult;

  let suspiciousSignIn = false;
  const ownerEmail = config.platformOwner.email?.trim().toLowerCase() ?? '';
  if (ownerEmail && user.email.trim().toLowerCase() === ownerEmail && !membership?.roleCode) {
    const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const found = await supabaseAdmin
      .from('audit_log')
      .select('id', { head: true, count: 'exact' })
      .eq('actor_user_id', user.id)
      .eq('action', 'security.suspicious_sign_in')
      .gte('created_at', since);
    suspiciousSignIn = !found.error && (found.count ?? 0) > 0;
  }

  req.context = {
    user,
    membership,
    organizationId,
    correlationId: req.correlationId,
    authenticatorAssurance,
    trustedDevice,
    suspiciousSignIn,
  } as RequestContext;
  try {
    await assertRequestNotContained({
      sourceIp: typeof req.ip === 'string' ? req.ip : null,
      actorUserId: user.id,
      actorEmail: user.email,
      path: req.path,
      sensitiveCommand: req.method !== 'GET' && /\/commands?\/|\/command$|\/commands$/.test(req.path),
    });
  } catch (error) {
    next(error);
    return;
  }
  if (await highRiskPromise) {
    next(unauthorized('Additional authentication is required', 'LOGIN_CHALLENGE_REQUIRED'));
    return;
  }
  next();
}
