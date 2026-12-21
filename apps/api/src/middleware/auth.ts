import { Request, Response, NextFunction } from 'express';
import { createClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import { supabaseAdmin } from '../db/client.js';
import { forbidden, serviceUnavailable, tooManyRequests, unauthorized } from '../shared/errors.js';
import {
  classifyAuthGetUserFailure,
  classifySecurityFactsFailure,
  classifyUserLookupError,
} from '../shared/auth-error-class.pure.js';
import { noteAuthFailure } from '../shared/independent-diagnostics-counters.js';
import { getRequestCorrelationId } from './correlation.js';
import { circuitLoadSnapshot, circuitRetryAfterSeconds } from '../shared/resilience-circuit.service.js';
import { classifyResilienceFailure } from '../shared/resilience-transport.pure.js';
import { explicitOrgHeaderDecision } from '../domains/auth/explicit-org-header.pure.js';
import { recordRequestStageTimings, timedFetch } from '../shared/request-timing.js';
import type { AppUser, OrgMembership, RequestContext } from '../shared/context.js';
import { ensureAppUser } from '../domains/auth/auth.service.js';
import { loadOrgMembershipForUser, resolveStoredOrSingleAutoOrgContext } from '../domains/auth/active-organization.service.js';
import {
  loadCoreRequestSecurityFactsRpc,
  projectAppUserFromSecurityFacts,
  canonicalMembershipAccessFromFacts,
  mustDenyLegacyOrganizationUsersFallback,
} from '../domains/auth/core-request-security-facts.rpc.js';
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
import { isAuthSessionAggregatePath } from '../shared/login-risk.pure.js';
import { loadCoreSessionShellFactsRpc } from '../domains/auth/core-session-shell-facts.rpc.js';
import { aal1RequestRequiresMfaChallenge, classifyMfaEnrollmentFromListed } from '../shared/mfa-session-state.pure.js';

// `timedFetch` only adds per-request call accounting for the Server-Timing header (measurement, no behavior).
const supabaseAuth = createClient(config.supabaseUrl, config.supabaseAnonKey, { global: { fetch: timedFetch } });

export async function authMiddleware(req: Request, res: Response, nextFn: NextFunction): Promise<void> {
  const next: NextFunction = (err?: unknown) => {
    if (res.headersSent) return;
    if (typeof err !== 'undefined') nextFn(err as Error);
    else nextFn();
  };
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    next(unauthorized('Missing or invalid Authorization header'));
    return;
  }

  // Live GoTrue check every request. A process-local getUser TTL would keep a revoked
  // access token authorized until expiry of that window — logout/revocation must fail closed.
  // Session aggregate: overlap class rate-bucket (started in api-security) with getUser.
  // Denied/unavailable buckets still win; getUser result is discarded.
  const authStarted = performance.now();
  let authUser: Awaited<ReturnType<typeof supabaseAuth.auth.getUser>>['data']['user'] = null;
  let authError: Awaited<ReturnType<typeof supabaseAuth.auth.getUser>>['error'] = null;
  const rateDecisionPromise = req.securityRateLimitDecision ?? Promise.resolve('allow' as const);
  const getUserPromise = supabaseAuth.auth.getUser(token);
  void getUserPromise.catch(() => undefined);
  const rateDecision = await rateDecisionPromise;
  if (rateDecision === 'deny') {
    recordRequestStageTimings({ auth: performance.now() - authStarted });
    next(tooManyRequests('Too many requests. Please wait and try again later.', 'TOO_MANY_REQUESTS'));
    return;
  }
  if (rateDecision === 'unavailable') {
    recordRequestStageTimings({ auth: performance.now() - authStarted });
    next(serviceUnavailable('This action is temporarily unavailable', 'RATE_LIMIT_UNAVAILABLE'));
    return;
  }
  try {
    const result = await getUserPromise;
    authUser = result.data.user;
    authError = result.error;
  } catch {
    recordRequestStageTimings({ auth: performance.now() - authStarted });
    noteAuthFailure();
    next(
      serviceUnavailable('Authentication service temporarily unavailable', 'AUTH_UNAVAILABLE', {
        retry_after: circuitRetryAfterSeconds(),
        stage: 'get_user',
      }),
    );
    return;
  }
  recordRequestStageTimings({ auth: performance.now() - authStarted });
  if (authError || !authUser) {
    const kind = classifyAuthGetUserFailure(authError, authUser);
    if (kind === 'unavailable') {
      noteAuthFailure();
      next(
        serviceUnavailable('Authentication service temporarily unavailable', 'AUTH_UNAVAILABLE', {
          retry_after: circuitRetryAfterSeconds(),
          stage: 'get_user',
        }),
      );
      return;
    }
    next(unauthorized('Invalid or expired token'));
    return;
  }

  const rawOrgHeader = req.headers['x-organization-id'];
  const orgIdHeader = typeof rawOrgHeader === 'string' && rawOrgHeader.trim() ? rawOrgHeader.trim() : undefined;
  const authenticatorAssurance = readAuthenticatorAssurance(token);
  const path = String(req.originalUrl ?? req.path ?? '').split('?')[0] ?? '';
  const deviceCredential = deviceCredentialFromCookie(typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined);
  const jwtEmail = typeof authUser.email === 'string' ? authUser.email.trim() : '';
  const identityBootstrap = isHighRiskChallengePath(path);

  const sessionStarted = performance.now();
  // Live combined user+membership+permissions for this request. Overlaps MFA/high-risk
  // reads that only need auth_user_id. No inter-request TTL.
  const securityFactsPromise = loadCoreRequestSecurityFactsRpc({
    authUserId: authUser.id,
    organizationId: orgIdHeader ?? null,
  });
  // Session/me: start shell facts beside security facts. Sequential getUser +
  // security RPC already consume both 4s auth waves of the 8s session wall clock;
  // starting shell afterwards left 67–604ms and timed out core_session_shell_facts.
  const sessionShellRequestedOrganizationId = orgIdHeader ?? null;
  const sessionShellFactsPromise = isAuthSessionAggregatePath(path)
    ? loadCoreSessionShellFactsRpc({
        authUserId: authUser.id,
        organizationId: sessionShellRequestedOrganizationId,
      })
    : undefined;
  if (sessionShellFactsPromise) void sessionShellFactsPromise.catch(() => undefined);

  const highRiskPromise =
    authenticatorAssurance !== 'aal2' && !identityBootstrap
      ? Promise.all([
          isHighRiskLoginPending(authUser.id),
          isMfaChallengePending(authUser.id),
          supabaseAdmin.auth.admin.mfa.listFactors({ userId: authUser.id })
          .then((listed) => ({ listed, failed: false as const }))
          .catch(() => ({ listed: null, failed: true as const })),
        ]).then(([highRisk, mfaPending, listedResult]) => ({
          block: aal1RequestRequiresMfaChallenge({
            identityBootstrap: false,
            assurance: authenticatorAssurance,
            enrollment: listedResult.failed ? null : listedResult.listed ? classifyMfaEnrollmentFromListed(listedResult.listed) : null,
            highRiskPending: highRisk,
            mfaChallengePending: mfaPending,
          }),
          listed: listedResult.listed,
          listedFailed: listedResult.failed,
          highRiskPending: highRisk,
        }))
      : Promise.resolve({
          block: false,
          listed: undefined as unknown,
          listedFailed: false,
          highRiskPending: undefined as boolean | undefined,
        });
  highRiskPromise.catch(() => ({
    block: true,
    listed: undefined,
    listedFailed: true,
    highRiskPending: undefined,
  }));

  const sessionMfaFactsPromise = identityBootstrap
    ? Promise.all([
        supabaseAdmin.auth.admin.mfa.listFactors({ userId: authUser.id }).catch(() => null),
        isHighRiskLoginPending(authUser.id).catch(() => false),
      ]).catch(() => null)
    : Promise.resolve(null);

  let securityFacts: Awaited<typeof securityFactsPromise> = null;
  try {
    securityFacts = await securityFactsPromise;
  } catch (error) {
    const kind = classifySecurityFactsFailure(error);
    const load = circuitLoadSnapshot();
    console.warn('[api][SECURITY_FACTS]', {
      correlation_id: getRequestCorrelationId(req),
      route: path,
      stage: 'security_facts',
      category: kind,
      failure_class: classifyResilienceFailure(error),
      duration_ms: Math.round(performance.now() - sessionStarted),
      circuit_state: load.state,
      consecutive_failures: load.consecutive_failures,
      data_plane_opened_at: load.data_plane_opened_at,
      security_facts_state: load.security_facts_state,
      security_facts_failures: load.security_facts_failures,
      opened_at: load.security_facts_opened_at,
      optional_state: load.optional_state,
      global_in_flight: load.global_in_flight,
      tenant_in_flight: load.tenant_in_flight,
      background_in_flight: load.background_in_flight,
      queue_depth: load.queued,
    });
    if (kind === 'permission') {
      next(error);
      return;
    }
    noteAuthFailure();
    const retry_after = circuitRetryAfterSeconds(Date.now(), 'security_facts');
    if (kind === 'circuit_open') {
      next(
        serviceUnavailable('Data plane is recovering. Retry with backoff.', 'CIRCUIT_OPEN', {
          retry_after,
          stage: 'security_facts',
        }),
      );
      return;
    }
    next(
      serviceUnavailable('Security facts temporarily unavailable', 'SECURITY_FACTS_UNAVAILABLE', {
        retry_after,
        stage: 'security_facts',
      }),
    );
    return;
  }

  let user: AppUser;
  if (securityFacts) {
    if (!isAppUserStatusActive(securityFacts.user.status)) {
      recordRequestStageTimings({ session: performance.now() - sessionStarted });
      next(unauthorized(APP_USER_NOT_ACTIVE_MESSAGE, APP_USER_NOT_ACTIVE_CODE));
      return;
    }
    user = projectAppUserFromSecurityFacts(securityFacts, jwtEmail, Boolean(authUser.email_confirmed_at));
  } else {
    const lookup = await supabaseAdmin
      .from('users')
      .select('id, auth_user_id, email, full_name, status, ui_language')
      .eq('auth_user_id', authUser.id)
      .single();
    if (lookup.error && classifyUserLookupError(lookup.error) === 'unavailable') {
      next(serviceUnavailable('User directory temporarily unavailable', 'USER_LOOKUP_UNAVAILABLE'));
      return;
    }
    let appUserRow = lookup.data;
    if (!appUserRow && identityBootstrap) {
      try {
        await ensureAppUser(authUser.id, authUser.email ?? '', authUser.user_metadata?.full_name);
        const created = await supabaseAdmin
          .from('users')
          .select('id, auth_user_id, email, full_name, status, ui_language')
          .eq('auth_user_id', authUser.id)
          .single();
        if (created.error && classifyUserLookupError(created.error) === 'unavailable') {
          next(serviceUnavailable('User directory temporarily unavailable', 'USER_LOOKUP_UNAVAILABLE'));
          return;
        }
        appUserRow = created.data ?? null;
      } catch {
        next(serviceUnavailable('User directory temporarily unavailable', 'USER_LOOKUP_UNAVAILABLE'));
        return;
      }
    }
    if (!appUserRow) {
      next(unauthorized('Application user not found'));
      return;
    }

    // Re-read users.status every request. A valid JWT must not keep a suspended/deleted account authorized.
    if (!isAppUserStatusActive(appUserRow.status)) {
      recordRequestStageTimings({ session: performance.now() - sessionStarted });
      next(unauthorized(APP_USER_NOT_ACTIVE_MESSAGE, APP_USER_NOT_ACTIVE_CODE));
      return;
    }

    const dbEmail = typeof appUserRow.email === 'string' ? appUserRow.email.trim() : '';
    const rawUiLang = typeof appUserRow.ui_language === 'string' ? appUserRow.ui_language.trim() : '';
    const uiLanguage = /^[a-z]{2}(-[A-Z]{2})?$/.test(rawUiLang) ? rawUiLang : null;

    user = {
      id: appUserRow.id,
      authUserId: appUserRow.auth_user_id,
      // Prefer DB email; fall back to JWT so permission allowlists match the signed-in identity when users row is stale.
      email: dbEmail || jwtEmail,
      fullName: appUserRow.full_name,
      status: appUserRow.status,
      uiLanguage,
      emailVerified: Boolean(authUser.email_confirmed_at),
    };
  }
  recordRequestStageTimings({ session: performance.now() - sessionStarted });

  const orgPromise = (async (): Promise<
    | { ok: true; membership: OrgMembership | null; organizationId: string | null }
    | { ok: false }
  > => {
    const canonicalAccess = canonicalMembershipAccessFromFacts(securityFacts);
    let membership: OrgMembership | null =
      canonicalAccess.kind === 'active' ? canonicalAccess.membership : null;
    let organizationId: string | null = membership?.organizationId ?? null;
    if (orgIdHeader) {
      if (mustDenyLegacyOrganizationUsersFallback(canonicalAccess, orgIdHeader)) {
        const headerDecision = explicitOrgHeaderDecision({
          headerPresent: true,
          membershipFound: false,
          identityBootstrap,
        });
        if (headerDecision === 'reject_not_member') {
          return { ok: false };
        }
      } else {
        if (!membership) {
          membership = await loadOrgMembershipForUser(user.id, orgIdHeader);
        }
        const headerDecision = explicitOrgHeaderDecision({
          headerPresent: true,
          membershipFound: Boolean(membership),
          identityBootstrap,
        });
        if (headerDecision === 'reject_not_member') {
          return { ok: false };
        }
        if (membership) organizationId = membership.organizationId;
      }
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

  const membershipStarted = performance.now();
  const [orgResult, trustedDevice, sessionMfaFacts, highRiskGate] = await Promise.all([
    orgPromise,
    trustedDevicePromise,
    sessionMfaFactsPromise,
    highRiskPromise.catch(() => ({
      block: true,
      listed: undefined,
      listedFailed: true,
      highRiskPending: undefined,
    })),
  ]);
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
    sessionMfaListed: sessionMfaFacts ? sessionMfaFacts[0] : highRiskGate.listed,
    sessionHighRiskPending: sessionMfaFacts ? sessionMfaFacts[1] : highRiskGate.highRiskPending,
    sessionShellFactsPromise,
    sessionShellFactsRequestedOrganizationId: sessionShellFactsPromise
      ? sessionShellRequestedOrganizationId
      : undefined,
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
  const mfaFactsFailed = 'listedFailed' in highRiskGate && highRiskGate.listedFailed === true;
  const ownerEmailMatch =
    Boolean(ownerEmail) && user.email.trim().toLowerCase() === ownerEmail;
  if ((mfaFactsFailed || (highRiskGate.block && highRiskGate.listed == null)) && !identityBootstrap) {
    next(serviceUnavailable('MFA facts temporarily unavailable', 'MFA_FACTS_UNAVAILABLE'));
    return;
  }
  if (ownerEmailMatch && mfaFactsFailed && !identityBootstrap) {
    next(serviceUnavailable('MFA facts temporarily unavailable', 'MFA_FACTS_UNAVAILABLE'));
    return;
  }
  if (highRiskGate.block) {
    next(unauthorized('Additional authentication is required', 'LOGIN_CHALLENGE_REQUIRED'));
    return;
  }
  next();
}
