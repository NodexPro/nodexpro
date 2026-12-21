import React, { createContext, useContext, useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { apiJson } from '../api/client';
import { AUTH } from '../api/endpoints';
import {
  setBackendActiveOrganizationId,
  bumpWorkspaceGeneration,
  getBackendActiveOrganizationId,
} from '../api/org-context';
import {
  canReuseInFlightSession,
  classifyAuthIdentityTransition,
  isStaleRequestGeneration,
  isStaleSessionRefetchIdentity,
  nextRequestGeneration,
  shouldApplyBootstrappedSession,
  shouldApplySignedOutUi,
  shouldDropAuthenticatedUi,
  shouldInvalidateInFlightSession,
  shouldRefetchSessionAfterAuthEvent,
} from '../lib/auth-identity-transition.pure';
import { classifySessionFetchFailure } from '../lib/onboarding-session-route.pure';
import {
  decideSessionBootAttempt,
  isRetryableSessionBootFailure,
  nextSessionAutoRetryAllowed,
  retryAfterSecondsFromSessionError,
  SESSION_BOOT_TIMER_MAX_MS,
  sessionBootNotBeforeMs,
  sessionBootRetryDelayMs,
  shouldContinueSessionBootRetry,
  shouldPauseSessionBootRetry,
} from '../lib/session-boot-recovery.pure';
import { shouldApplyOfficeSwitchAggregate } from '../lib/org-switch-queue.pure';
import { deviceSignOutOptions } from '../lib/device-session.pure';
import {
  beginLocalDeviceSignOut,
  clearLocalDeviceSignOut,
  isLocalDeviceSignOutStarted,
} from '../lib/session-local-signout';
import {
  endLocalPasswordSwitch,
  localPasswordSwitchInstalledUserId,
  noteLocalPasswordSwitchIdentity,
} from '../lib/login-identity-switch.pure';
import { isStaleWorkspaceError } from '../lib/session-auth-failure.pure';
import { clearClientOperationsOptimisticStores } from '../lib/client-operations-checkbox-pending-store';
import {
  clearTabWorkspace,
  decideSessionWorkspaceApply,
  readTabWorkspace,
  writeTabWorkspace,
} from '../lib/tab-workspace.pure';
import type { SessionNavItemDto, ShellProfile, SidebarAccountBlockModel, UiLanguageCode } from '../types/session';

export interface MeData {
  user: { id: string; email: string; fullName: string | null; status: string; email_verified?: boolean };
  account_security?: {
    primary_login_email: string;
    primary_email_verified: boolean;
    additional_login_email: string | null;
    additional_status: string | null;
    additional_pending_email: string | null;
    allowed_actions: string[];
    password_indicator: string;
    password_reveal_forbidden: boolean;
  };
  localization?: {
    country: {
      code: string | null;
      options: Array<{ code: string; label: string }>;
      pack_status: string | null;
      legal_jurisdiction_note: string;
    };
    language: {
      current: string;
      persisted?: boolean;
      options: Array<{ locale: string; name: string; direction?: 'ltr' | 'rtl' }>;
    };
    timezone: { current: string; options: Array<{ value: string; label: string }>; historical_note: string };
    date_format: { current: string; options: Array<{ value: string; label: string }> };
    display_currency: {
      current: string;
      options: Array<{ code: string; label: string; symbol: string }>;
      accounting_base_note: string;
    };
  };
  organizations: { id: string; name: string }[];
  activeOrganizationId: string | null;
  permissions: string[];
  enabledModules: string[];
  navItems: { path: string; label: string; order: number }[];
  moduleAppNavItems?: { path: string; label: string; label_key?: string }[];
  shell_profile?: ShellProfile;
  default_route?: string;
  visible_nav_items?: SessionNavItemDto[];
  available_navigation?: SessionNavItemDto[];
  available_modules?: SessionNavItemDto[];
  available_actions?: string[];
  income_onboarding_complete?: boolean;
  sidebar_account_block: SidebarAccountBlockModel;
  session_state?: 'platform_owner' | 'needs_onboarding' | 'needs_org_selection' | 'ready' | 'blocked' | 'mfa_challenge';
  redirect_to?: string;
  allowed_actions?: string[];
  mfa?: {
    enrollment_state: 'not_enrolled' | 'enrollment_pending' | 'enabled';
    challenge_required: boolean;
    policy_requirement: 'optional' | 'mandatory';
  };
}

type AuthState =
  | { status: 'loading' }
  | { status: 'unauthenticated' }
  | { status: 'session_error' }
  | { status: 'authenticated'; me: MeData };

const AuthContext = createContext<
  AuthState & {
    setActiveOrg: (id: string) => Promise<void>;
    selectActiveOrg: (id: string) => Promise<MeData | null>;
    setUiLanguage: (languageCode: UiLanguageCode) => Promise<MeData | null>;
    refetchMe: () => Promise<MeData | null>;
    signOut: () => Promise<void>;
    identityEpoch: number;
  }
  | null
>(null);

function sortedStringArrayKey(values: readonly string[] | null | undefined): string {
  return [...(values ?? [])].sort().join('\0');
}

function isMeEqual(a: MeData, b: MeData): boolean {
  return (
    a.user.id === b.user.id &&
    a.activeOrganizationId === b.activeOrganizationId &&
    a.organizations.length === b.organizations.length &&
    a.session_state === b.session_state &&
    a.mfa?.enrollment_state === b.mfa?.enrollment_state &&
    a.mfa?.challenge_required === b.mfa?.challenge_required &&
    sortedStringArrayKey(a.permissions) === sortedStringArrayKey(b.permissions) &&
    sortedStringArrayKey(a.enabledModules) === sortedStringArrayKey(b.enabledModules) &&
    a.localization?.language?.current === b.localization?.language?.current &&
    a.localization?.language?.persisted === b.localization?.language?.persisted &&
    a.sidebar_account_block?.language_selector?.current_value ===
      b.sidebar_account_block?.language_selector?.current_value
  );
}

function tabStorage(): Storage | null {
  return typeof sessionStorage === 'undefined' ? null : sessionStorage;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [identityEpoch, setIdentityEpoch] = useState(0);
  const generationRef = useRef(0);
  const authUserIdRef = useRef<string | null>(null);
  const lastWorkspaceRef = useRef<{ userId: string; orgId: string | null } | null>(null);
  const inFlightMe = useRef<{
    generation: number;
    userId: string | null;
    organizationId: string | null;
    promise: Promise<MeData | null>;
  } | null>(null);
  const orgSwitchLatestRef = useRef<string | null>(null);
  const orgSwitchInFlightRef = useRef<Promise<MeData | null> | null>(null);
  const sessionRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRetryAttemptRef = useRef(0);
  const sessionRetryNotBeforeRef = useRef(0);
  const sessionRetryFromTimerRef = useRef(false);
  const sessionAutoRetryAllowedRef = useRef(false);
  const authStatusRef = useRef(state.status);
  const refetchMeRef = useRef<(signal?: AbortSignal) => Promise<MeData | null>>(async () => null);
  const armSessionRetryRef = useRef<(delayMs: number) => void>(() => {});
  authStatusRef.current = state.status;

  const clearSessionRetryTimer = useCallback(() => {
    if (sessionRetryTimerRef.current == null) return;
    clearTimeout(sessionRetryTimerRef.current);
    sessionRetryTimerRef.current = null;
  }, []);

  const bumpGeneration = useCallback(() => {
    generationRef.current = nextRequestGeneration(generationRef.current);
    inFlightMe.current = null;
    sessionRetryAttemptRef.current = 0;
    sessionRetryNotBeforeRef.current = 0;
    sessionAutoRetryAllowedRef.current = nextSessionAutoRetryAllowed('identity_change');
    clearSessionRetryTimer();
  }, [clearSessionRetryTimer]);

  const applyAuthenticated = useCallback((me: MeData, authUserId: string | null) => {
    const stored = readTabWorkspace(tabStorage());
    const claimed =
      stored && stored.userId === authUserId ? stored.organizationId : null;
    if (decideSessionWorkspaceApply({
      sessionActiveOrganizationId: me.activeOrganizationId,
      workingOrganizationId: claimed,
      membershipOrgIds: (me.organizations ?? []).map((org) => org.id),
      sessionState: me.session_state,
    }) === 'mismatch') {
      setBackendActiveOrganizationId(claimed);
      return null;
    }
    clearLocalDeviceSignOut();
    setBackendActiveOrganizationId(me.activeOrganizationId);
    writeTabWorkspace(tabStorage(), authUserId, me.activeOrganizationId);
    const prevWorkspace = lastWorkspaceRef.current;
    lastWorkspaceRef.current = { userId: me.user.id, orgId: me.activeOrganizationId };
    if (
      !prevWorkspace ||
      prevWorkspace.userId !== me.user.id ||
      prevWorkspace.orgId !== me.activeOrganizationId
    ) {
      setIdentityEpoch((value) => value + 1);
    }
    setState((prev) => {
      if (prev.status === 'authenticated' && isMeEqual(prev.me, me)) return prev;
      return { status: 'authenticated', me };
    });
    return me;
  }, []);

  const dropAuthenticatedWorkspace = useCallback(() => {
    orgSwitchLatestRef.current = null;
    lastWorkspaceRef.current = null;
    bumpGeneration();
    bumpWorkspaceGeneration();
    setIdentityEpoch((value) => value + 1);
    setBackendActiveOrganizationId(null);
    clearTabWorkspace(tabStorage());
    clearClientOperationsOptimisticStores();
  }, [bumpGeneration]);

  const drainOfficeSwitch = useCallback(async (): Promise<MeData | null> => {
    let lastApplied: MeData | null = null;
    while (orgSwitchLatestRef.current) {
      clearClientOperationsOptimisticStores();
      const target = orgSwitchLatestRef.current;
      const started = generationRef.current;
      try {
        const me = await apiJson<MeData>(AUTH.selectActiveOrgCommand, {
          method: 'POST',
          body: JSON.stringify({ organization_id: target }),
        });
        if (isStaleRequestGeneration(started, generationRef.current)) {
          orgSwitchLatestRef.current = null;
          return null;
        }
        if (!shouldApplyOfficeSwitchAggregate({
          commandOrganizationId: target,
          aggregateOrganizationId: me.activeOrganizationId,
          latestRequestedId: orgSwitchLatestRef.current,
        })) {
          if (orgSwitchLatestRef.current === target) orgSwitchLatestRef.current = null;
          continue;
        }
        writeTabWorkspace(tabStorage(), authUserIdRef.current, me.activeOrganizationId);
        lastApplied = applyAuthenticated(me, authUserIdRef.current);
        if (orgSwitchLatestRef.current === target) orgSwitchLatestRef.current = null;
      } catch (error) {
        if (isStaleWorkspaceError(error) || isStaleRequestGeneration(started, generationRef.current)) {
          orgSwitchLatestRef.current = null;
          return lastApplied;
        }
        if (orgSwitchLatestRef.current !== target) continue;
        throw error;
      }
    }
    return lastApplied;
  }, [applyAuthenticated]);

  const selectActiveOrg = useCallback(async (organizationId: string): Promise<MeData | null> => {
    const org = String(organizationId ?? '').trim();
    if (!org) return null;
    orgSwitchLatestRef.current = org;
    if (!orgSwitchInFlightRef.current) {
      const run = drainOfficeSwitch().finally(() => {
        if (orgSwitchInFlightRef.current === run) orgSwitchInFlightRef.current = null;
      });
      orgSwitchInFlightRef.current = run;
    }
    const me = await orgSwitchInFlightRef.current;
    if (orgSwitchLatestRef.current && orgSwitchLatestRef.current !== me?.activeOrganizationId) {
      return selectActiveOrg(orgSwitchLatestRef.current);
    }
    return me;
  }, [drainOfficeSwitch]);

  const refetchMe = useCallback(async (signal?: AbortSignal): Promise<MeData | null> => {
    if (!sessionRetryFromTimerRef.current) {
      sessionRetryAttemptRef.current = 0;
      sessionRetryNotBeforeRef.current = 0;
      clearSessionRetryTimer();
    }
    sessionRetryFromTimerRef.current = false;
    const started = generationRef.current;
    const startedUserId = authUserIdRef.current;
    const stored = readTabWorkspace(tabStorage());
    if (stored && stored.userId === startedUserId) {
      setBackendActiveOrganizationId(stored.organizationId);
    }
    const startedOrgId = getBackendActiveOrganizationId();
    if (
      inFlightMe.current
      && canReuseInFlightSession({
        inFlightGeneration: inFlightMe.current.generation,
        currentGeneration: started,
        inFlightAuthUserId: inFlightMe.current.userId,
        currentAuthUserId: startedUserId,
        inFlightOrganizationId: inFlightMe.current.organizationId,
        currentOrganizationId: startedOrgId,
      })
    ) {
      const shared = await inFlightMe.current.promise;
      if (signal?.aborted) return null;
      return shared;
    }
    setState((prev) => (prev.status === 'session_error' ? { status: 'loading' } : prev));
    const run = (async () => {
      try {
        const me = await apiJson<MeData>(AUTH.session);
        if (
          isStaleRequestGeneration(started, generationRef.current)
          || isStaleSessionRefetchIdentity({
            startedAuthUserId: startedUserId,
            currentAuthUserId: authUserIdRef.current,
          })
        ) {
          return null;
        }
        const applied = applyAuthenticated(me, authUserIdRef.current);
        if (!applied) {
          setState((prev) => (prev.status === 'authenticated' ? prev : { status: 'session_error' }));
        } else {
          sessionRetryAttemptRef.current = 0;
          sessionRetryNotBeforeRef.current = 0;
          sessionAutoRetryAllowedRef.current = nextSessionAutoRetryAllowed('success');
          clearSessionRetryTimer();
        }
        return applied;
      } catch (e) {
        if (
          isStaleRequestGeneration(started, generationRef.current)
          || isStaleSessionRefetchIdentity({
            startedAuthUserId: startedUserId,
            currentAuthUserId: authUserIdRef.current,
          })
        ) {
          return null;
        }
        const outcome = classifySessionFetchFailure(e);
        if (outcome === 'ignore') return null;
        if (outcome === 'clear_auth') {
          sessionRetryAttemptRef.current = 0;
          sessionRetryNotBeforeRef.current = 0;
          sessionAutoRetryAllowedRef.current = nextSessionAutoRetryAllowed('logout');
          clearSessionRetryTimer();
          if (isLocalDeviceSignOutStarted()) return null;
          beginLocalDeviceSignOut();
          dropAuthenticatedWorkspace();
          setState({ status: 'unauthenticated' });
          try {
            await supabase.auth.signOut(deviceSignOutOptions()).catch(() => undefined);
          } catch {
            // best-effort local clear
          }
          return null;
        }
        setState({ status: 'session_error' });
        if (
          isRetryableSessionBootFailure(e)
          && shouldContinueSessionBootRetry(sessionRetryAttemptRef.current)
        ) {
          sessionAutoRetryAllowedRef.current = nextSessionAutoRetryAllowed('retryable_failure');
          const retryAfterSeconds = retryAfterSecondsFromSessionError(e);
          const delay = sessionBootRetryDelayMs(
            sessionRetryAttemptRef.current,
            retryAfterSeconds,
          );
          sessionRetryAttemptRef.current += 1;
          sessionRetryNotBeforeRef.current = sessionBootNotBeforeMs({
            now: Date.now(),
            delayMs: delay,
            retryAfterSeconds,
          });
          const paused = shouldPauseSessionBootRetry({
            hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
            online: typeof navigator === 'undefined' || navigator.onLine !== false,
          });
          if (!paused) armSessionRetryRef.current(delay);
        } else {
          sessionAutoRetryAllowedRef.current = nextSessionAutoRetryAllowed('final_access_denied');
          clearSessionRetryTimer();
        }
        return null;
      }
    })();
    inFlightMe.current = {
      generation: started,
      userId: startedUserId,
      organizationId: startedOrgId,
      promise: run,
    };
    const result = await run;
    if (inFlightMe.current?.promise === run) inFlightMe.current = null;
    if (signal?.aborted) return null;
    return result;
  }, [applyAuthenticated, clearSessionRetryTimer, dropAuthenticatedWorkspace]);
  refetchMeRef.current = refetchMe;

  const setActiveOrg = useCallback(async (organizationId: string) => {
    await selectActiveOrg(organizationId);
  }, [selectActiveOrg]);

  const setUiLanguage = useCallback(async (languageCode: UiLanguageCode) => {
    const started = generationRef.current;
    try {
      const me = await apiJson<MeData>(AUTH.setUiLanguageCommand, {
        method: 'POST',
        body: JSON.stringify({ language_code: languageCode }),
      });
      if (isStaleRequestGeneration(started, generationRef.current)) return null;
      return applyAuthenticated(me, authUserIdRef.current);
    } catch (error) {
      if (isStaleWorkspaceError(error)) return null;
      throw error;
    }
  }, [applyAuthenticated]);

  const signOut = useCallback(async () => {
    beginLocalDeviceSignOut();
    endLocalPasswordSwitch();
    sessionRetryAttemptRef.current = 0;
    sessionRetryNotBeforeRef.current = 0;
    sessionAutoRetryAllowedRef.current = nextSessionAutoRetryAllowed('logout');
    clearSessionRetryTimer();
    authUserIdRef.current = null;
    dropAuthenticatedWorkspace();
    setState({ status: 'unauthenticated' });
    try {
      await apiJson(AUTH.logout, { method: 'POST' });
    } catch {
      // 204 empty body is success; other Core failures still clear this device only.
    }
    await supabase.auth.signOut(deviceSignOutOptions()).catch(() => undefined);
  }, [clearSessionRetryTimer, dropAuthenticatedWorkspace]);

  useEffect(() => () => clearSessionRetryTimer(), [clearSessionRetryTimer]);

  useEffect(() => {
    const arm = (delayMs: number) => {
      clearSessionRetryTimer();
      const capped = Math.min(SESSION_BOOT_TIMER_MAX_MS, Math.max(0, Math.floor(delayMs)));
      sessionRetryTimerRef.current = setTimeout(() => {
        sessionRetryTimerRef.current = null;
        if (authStatusRef.current !== 'session_error') return;
        const decision = decideSessionBootAttempt({
          hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
          online: typeof navigator === 'undefined' || navigator.onLine !== false,
          inFlight: Boolean(inFlightMe.current),
          timerPending: false,
          notBeforeMs: sessionRetryNotBeforeRef.current,
          now: Date.now(),
          retryAllowed: sessionAutoRetryAllowedRef.current,
        });
        if (decision.action === 'wait' || decision.action === 'skip') return;
        if (decision.action === 'schedule') {
          arm(decision.delayMs);
          return;
        }
        sessionRetryFromTimerRef.current = true;
        void refetchMeRef.current();
      }, capped);
    };
    armSessionRetryRef.current = arm;
    const wake = () => {
      if (authStatusRef.current !== 'session_error') return;
      const decision = decideSessionBootAttempt({
        hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
        online: typeof navigator === 'undefined' || navigator.onLine !== false,
        inFlight: Boolean(inFlightMe.current),
        timerPending: sessionRetryTimerRef.current != null,
        notBeforeMs: sessionRetryNotBeforeRef.current,
        now: Date.now(),
        retryAllowed: sessionAutoRetryAllowedRef.current,
      });
      if (decision.action === 'schedule') {
        arm(decision.delayMs);
        return;
      }
      if (decision.action !== 'run') return;
      sessionRetryFromTimerRef.current = true;
      void refetchMeRef.current();
    };
    window.addEventListener('online', wake);
    window.addEventListener('offline', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [clearSessionRetryTimer]);

  useEffect(() => {
    const ac = new AbortController();
    const load = async () => {
      const { data } = await supabase.auth.getSession();
      const bootAuthUserId = data.session?.user.id ?? null;
      if (!shouldApplyBootstrappedSession({
        bootAuthUserId,
        currentAuthUserId: authUserIdRef.current,
      })) {
        return;
      }
      authUserIdRef.current = bootAuthUserId;
      if (!bootAuthUserId) {
        dropAuthenticatedWorkspace();
        setState({ status: 'unauthenticated' });
        return;
      }
      await refetchMe(ac.signal);
    };
    load();
    return () => ac.abort();
  }, [dropAuthenticatedWorkspace, refetchMe]);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      void (async () => {
        if (event === 'SIGNED_OUT') {
          if (!shouldApplySignedOutUi({
            event,
            liveAuthUserId: session?.user.id ?? null,
            switchInstalledUserId: localPasswordSwitchInstalledUserId(),
          })) {
            return;
          }
        }
        const nextAuthUserId = session?.user.id ?? null;
        const transition = classifyAuthIdentityTransition({
          event,
          previousAuthUserId: authUserIdRef.current,
          nextAuthUserId,
        });
        if (nextAuthUserId) noteLocalPasswordSwitchIdentity(nextAuthUserId);
        if (shouldDropAuthenticatedUi(transition)) {
          authUserIdRef.current = nextAuthUserId;
          dropAuthenticatedWorkspace();
          if (transition === 'signed_out') {
            setState({ status: 'unauthenticated' });
            return;
          }
          setState({ status: 'loading' });
        } else {
          authUserIdRef.current = nextAuthUserId;
          if (shouldInvalidateInFlightSession(transition)) {
            bumpGeneration();
            bumpWorkspaceGeneration();
          }
        }
        // TOKEN_REFRESHED for the same user keeps UI; identity mismatch drops and refetches.
        if (shouldRefetchSessionAfterAuthEvent(transition) && nextAuthUserId) {
          await refetchMe();
        }
      })();
    });
    return () => subscription.unsubscribe();
  }, [bumpGeneration, dropAuthenticatedWorkspace, refetchMe]);

  const value = useMemo(
    () =>
      state.status === 'authenticated'
        ? { ...state, setActiveOrg, selectActiveOrg, setUiLanguage, refetchMe, signOut, identityEpoch }
        : {
            ...state,
            setActiveOrg: async () => {},
            selectActiveOrg: async () => null,
            setUiLanguage: async () => null,
            refetchMe,
            signOut,
            identityEpoch,
          },
    [state, setActiveOrg, selectActiveOrg, setUiLanguage, refetchMe, signOut, identityEpoch]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
