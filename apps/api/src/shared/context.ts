import type { Request } from 'express';

export type UiLanguageCode = string;

export interface AppUser {
  id: string;
  authUserId: string;
  email: string;
  fullName: string | null;
  status: string;
  uiLanguage: UiLanguageCode | null;
  emailVerified?: boolean;
}

export interface OrgMembership {
  organizationId: string;
  userId: string;
  roleId: string;
  roleCode: string;
  permissions: string[];
  /** Canonical organization_memberships.id for this request. Not a cache. */
  membershipId?: string;
}

export interface RequestContext {
  user: AppUser;
  membership: OrgMembership | null;
  organizationId: string | null;
  /** P11.5 — request-scoped correlation (set by correlation middleware + auth). */
  correlationId?: string;
  /** Supabase authenticator assurance from the verified access token. Missing values are aal1. */
  authenticatorAssurance?: 'aal1' | 'aal2';
  /** True only after the httpOnly device credential matched an unexpired row for this user. */
  trustedDevice?: boolean;
  /** True when this platform-owner account had a recent failure burst. Not derived from IP. */
  suspiciousSignIn?: boolean;
  /** This-request GoTrue MFA list. Identity-bootstrap only. Never reused across requests. */
  sessionMfaListed?: unknown;
  /** This-request high-risk pending flag. Identity-bootstrap only. Never reused across requests. */
  sessionHighRiskPending?: boolean;
  /**
   * In-flight this-request session-shell RPC. GET /auth/session and /auth/me only.
   * Started beside security facts so the shell call is not left with leftover crumbs.
   * Not a cache of rights.
   */
  sessionShellFactsPromise?: Promise<unknown>;
  sessionShellFactsRequestedOrganizationId?: string | null;
}

declare global {
  namespace Express {
    interface Request {
      trustedClientIp?: string | null;
      trustedClientIpDisplay?: string;
      context?: RequestContext;
      /**
       * In-flight class rate-bucket for GET /auth/session and /auth/me.
       * Auth awaits this beside getUser. Not a skip of rate limiting.
       */
      securityRateLimitDecision?: Promise<'allow' | 'deny' | 'unavailable'>;
    }
  }
}

export function getContext(req: Request): RequestContext | undefined {
  return req.context;
}

export function getRequiredOrgId(req: Request): string {
  const ctx = req.context;
  if (!ctx?.organizationId) throw new Error('Organization context required');
  return ctx.organizationId;
}
