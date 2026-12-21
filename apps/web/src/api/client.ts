import { resolvePublicApiBaseUrl } from '../lib/resolve-public-api-base-url.pure';
import { getActiveUiLang, overlayValueAllowedForLocale } from '../lib/i18n-script.pure';
import {
  lookupNestedMessage,
  resolveUserFacingApiMessage,
} from '../lib/user-facing-api-message.pure';
import { peekPublishedTranslationOverlay } from '../i18n/I18nProvider';
import en from '../i18n/en.json';
import he from '../i18n/he.json';
import { getBackendActiveOrganizationId, getWorkspaceGeneration } from './org-context';
import { shouldAttachOrganizationHeader } from '../lib/login-mfa-challenge.pure';
import { deviceSignOutOptions } from '../lib/device-session.pure';
import { isLocalDeviceSignOutStarted } from '../lib/session-local-signout';
import {
  classifyUnauthorizedRetry,
  classifyWorkspaceApplyDecision,
  isFinancialCommandRequest,
  sessionAccessTokenNeedsRefresh,
  shouldRetryFailedRequest,
} from '../lib/session-auth-failure.pure';
import { retryAfterSecondsFromSources } from '../lib/session-boot-recovery.pure';
import { refreshAccessTokenSingleFlight } from '../lib/auth-refresh-coordinator';
import { abortError, parseHttpJsonText } from '../lib/parse-http-json.pure';
import {
  beginFrontendApiRequest,
  consumePendingFePerfHeader,
  finishFrontendApiRequest,
} from '../lib/performance-observability';
import { CORRELATION_HEADER, FE_PERF_HEADER } from '../lib/performance-observability.pure';

const API_URL = resolvePublicApiBaseUrl(import.meta.env.VITE_API_URL, import.meta.env.PROD);

/** API error JSON `{ code, message, ...details }` — use `code` for secure-session / encryption flows */
export class ApiError extends Error {
  readonly code?: string;
  readonly status: number;
  /** Extra fields from error JSON (e.g. `field_errors` for validation). */
  readonly details?: Record<string, unknown>;

  constructor(message: string, code?: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const bundledUiMessages: Record<string, unknown> = { en, he };

function lookupUserFacingApiMessage(locale: string, key: string): string | undefined {
  const overlay = peekPublishedTranslationOverlay(locale)[key];
  if (overlay && overlayValueAllowedForLocale(overlay, locale)) return overlay;
  return lookupNestedMessage(bundledUiMessages[locale] ?? bundledUiMessages.en, key);
}

/** Localized user-facing API copy. Does not change API error codes. */
export function userFacingApiMessage(e: unknown, locale = getActiveUiLang()): string {
  return resolveUserFacingApiMessage(e, locale, lookupUserFacingApiMessage);
}

async function getToken(): Promise<string | null> {
  try {
    const { supabase } = await import('../lib/supabase');
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (!session?.access_token) return null;
    if (sessionAccessTokenNeedsRefresh(session.expires_at ?? null, Date.now())) {
      const outcome = await refreshAccessTokenSingleFlight(async () => {
        const refreshed = await supabase.auth.refreshSession();
        return refreshed.data.session?.access_token ? 'session' : 'none';
      });
      if (outcome === 'session') {
        const again = await supabase.auth.getSession();
        if (again.data.session?.access_token) return again.data.session.access_token;
      }
    }
    return session.access_token;
  } catch {
    return null;
  }
}

async function refreshAccessToken(): Promise<'session' | 'none' | 'transient'> {
  return refreshAccessTokenSingleFlight(async () => {
    try {
      const { supabase } = await import('../lib/supabase');
      const { data } = await supabase.auth.refreshSession();
      return data.session?.access_token ? 'session' : 'none';
    } catch {
      return 'transient';
    }
  });
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const token = await getToken();
  const orgId = getBackendActiveOrganizationId();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  // /auth/session and /auth/me send a membership-checked header so this tab's
  // aggregate matches the selected office. MFA verify / logout / owner / portal
  // stay outside office org context.
  if (orgId && shouldAttachOrganizationHeader(path)) {
    headers['X-Organization-Id'] = orgId;
  }
  const isClientOperations = path.includes('/client-operations');
  const method = String(options.method ?? 'GET').toUpperCase();
  const measure = beginFrontendApiRequest({ method, path });
  headers[CORRELATION_HEADER] = measure.correlationId;
  const piggyback = consumePendingFePerfHeader();
  if (piggyback) headers[FE_PERF_HEADER] = piggyback;
  try {
    const response = await fetch(`${API_URL}${path}`, {
      ...options,
      cache: isClientOperations ? 'no-store' : options.cache,
      headers,
    });
    finishFrontendApiRequest({
      inflightKey: measure.inflightKey,
      operationKey: measure.operationKey,
      correlationId: measure.correlationId,
      startedAt: measure.startedAt,
      actionToSendMs: measure.actionToSendMs,
      duplicate: measure.duplicate,
      cancelled: false,
      applyMs: null,
      serverTiming: response.headers.get('Server-Timing'),
    });
    return response;
  } catch (error) {
    finishFrontendApiRequest({
      inflightKey: measure.inflightKey,
      operationKey: measure.operationKey,
      correlationId: measure.correlationId,
      startedAt: measure.startedAt,
      actionToSendMs: measure.actionToSendMs,
      duplicate: measure.duplicate,
      cancelled: error instanceof Error && error.name === 'AbortError',
      applyMs: null,
      serverTiming: null,
    });
    throw error;
  }
}

/** DocFlow client portal: no Core Bearer token, no org header; optional `X-Client-Portal-Session`. */
export async function apiDocflowPortalFetch(path: string, options: RequestInit = {}, portalSessionToken: string | null): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (portalSessionToken) headers['X-Client-Portal-Session'] = portalSessionToken;
  return fetch(`${API_URL}${path}`, { ...options, headers });
}

export async function apiDocflowPortalJson<T>(
  path: string,
  options: RequestInit = {},
  portalSessionToken: string | null
): Promise<T> {
  let res: Response;
  try {
    res = await apiDocflowPortalFetch(path, options, portalSessionToken);
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    throw e;
  }
  if (!res.ok) {
    const body = ((await readResponseJson<Record<string, unknown>>(res, options.signal).catch(() => ({}))) ??
      {}) as Record<string, unknown>;
    const code = typeof body.code === 'string' ? body.code : undefined;
    const message = typeof body.message === 'string' ? body.message : undefined;
    const { code: _c, message: _m, ...rest } = body;
    void _c;
    void _m;
    const details = Object.keys(rest).length ? rest : undefined;
    throw new ApiError(message || res.statusText, code, res.status, details);
  }
  return (await readResponseJson<T>(res, options.signal)) as T;
}

function throwIfWorkspaceChanged(startedGeneration: number): void {
  if (classifyWorkspaceApplyDecision({
    startedGeneration,
    currentGeneration: getWorkspaceGeneration(),
  }) === 'apply') return;
  const err = new Error('Workspace changed');
  err.name = 'StaleWorkspaceError';
  throw err;
}

async function readResponseJson<T>(res: Response, signal?: AbortSignal | null): Promise<T | undefined> {
  const text = await res.text();
  const parsed = parseHttpJsonText<T>({
    ok: res.ok,
    status: res.status,
    text,
    aborted: signal?.aborted === true,
  });
  if (parsed.kind === 'abort') throw abortError();
  if (parsed.kind === 'empty_success') return undefined;
  if (parsed.kind === 'json') return parsed.value;
  throw new ApiError(
    parsed.kind === 'empty_error' ? res.statusText || 'Request failed' : 'Invalid JSON response',
    parsed.kind === 'empty_error' ? undefined : 'INVALID_JSON',
    res.status,
  );
}

function apiErrorFromBody(res: Response, body: Record<string, unknown>): ApiError {
  const code = typeof body.code === 'string' ? body.code : undefined;
  const message = typeof body.message === 'string' ? body.message : undefined;
  const { code: _c, message: _m, ...rest } = body;
  void _c;
  void _m;
  const retryAfter = retryAfterSecondsFromSources({
    jsonRetryAfter: rest.retry_after ?? rest.retryAfter ?? body.retry_after ?? body.retryAfter,
    headerRetryAfter: res.headers.get('Retry-After') ?? res.headers.get('retry-after'),
  });
  const details: Record<string, unknown> = { ...rest };
  if (retryAfter != null) details.retry_after = retryAfter;
  const encryptionFallbackHe =
    'לא ניתן לשמור או להציג פרטי תשלום רגישים: הגדרות האבטחה של השרת אינן מלאות. פנה למנהל המערכת.';
  return new ApiError(
    message ||
      (code === 'ENCRYPTION_NOT_CONFIGURED' ? encryptionFallbackHe : undefined) ||
      res.statusText,
    code,
    res.status,
    Object.keys(details).length ? details : undefined,
  );
}

export async function apiJson<T>(path: string, options?: RequestInit): Promise<T> {
  const startedGeneration = getWorkspaceGeneration();
  let alreadyRetried = false;
  const method = String(options?.method ?? 'GET').toUpperCase();
  const financial = isFinancialCommandRequest(method, path);
  while (true) {
    let res: Response;
    try {
      res = await apiFetch(path, options);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') throw e;
      throw e;
    }
    throwIfWorkspaceChanged(startedGeneration);
    if (res.ok) {
      const payload = (await readResponseJson<T>(res, options?.signal)) as T;
      throwIfWorkspaceChanged(startedGeneration);
      return payload;
    }
    const body = ((await readResponseJson<Record<string, unknown>>(res, options?.signal).catch(() => ({}))) ??
      {}) as Record<string, unknown>;
    const code = typeof body.code === 'string' ? body.code : undefined;
    if (financial) {
      throw apiErrorFromBody(res, body);
    }
    if (
      !shouldRetryFailedRequest({
        method,
        path,
        status: res.status,
        code,
        alreadyRetried,
      }) &&
      res.status !== 401
    ) {
      throw apiErrorFromBody(res, body);
    }
    const refreshOutcome = !alreadyRetried && res.status === 401
      ? await refreshAccessToken()
      : 'none';
    const decision = classifyUnauthorizedRetry({
      status: res.status,
      code,
      alreadyRetried,
      refreshReturnedSession: refreshOutcome === 'session',
      refreshFailedTransient: refreshOutcome === 'transient',
    });
    if (decision === 'retry') {
      alreadyRetried = true;
      continue;
    }
    if (decision === 'transient_refresh') {
      const err = new Error('Token refresh failed');
      err.name = 'TokenRefreshError';
      throw err;
    }
    if (decision === 'clear_auth') {
      if (classifyWorkspaceApplyDecision({
        startedGeneration,
        currentGeneration: getWorkspaceGeneration(),
      }) === 'discard_stale') {
        const stale = new Error('Workspace changed');
        stale.name = 'StaleWorkspaceError';
        throw stale;
      }
      if (!isLocalDeviceSignOutStarted()) {
        try {
          const { supabase } = await import('../lib/supabase');
          await supabase.auth.signOut(deviceSignOutOptions()).catch(() => undefined);
        } catch {
          // confirmed unauth; local drop is best-effort
        }
      }
    }
    throw apiErrorFromBody(res, body);
  }
}

/** Public POST JSON — no Authorization / org headers (platform-owner SMS recovery, etc.). */
export async function apiJsonPublic<T>(path: string, options: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers as Record<string, string>),
      },
    });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    throw e;
  }
  if (!res.ok) {
    const body = ((await readResponseJson<Record<string, unknown>>(res, options.signal).catch(() => ({}))) ??
      {}) as Record<string, unknown>;
    const code = typeof body.code === 'string' ? body.code : undefined;
    const message = typeof body.message === 'string' ? body.message : undefined;
    const { code: _c, message: _m, ...rest } = body;
    void _c;
    void _m;
    const details = Object.keys(rest).length ? rest : undefined;
    throw new ApiError(message || res.statusText, code, res.status, details);
  }
  return (await readResponseJson<T>(res, options.signal)) as T;
}

/** POST that returns a file (e.g. history export). Parses JSON errors like `apiJson`. */
export async function apiPostDownload(path: string, body: unknown, defaultFilename: string): Promise<void> {
  const res = await apiFetch(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errBody = ((await readResponseJson<Record<string, unknown>>(res).catch(() => ({}))) ??
      {}) as Record<string, unknown>;
    const ec = typeof errBody.code === 'string' ? errBody.code : undefined;
    const em = typeof errBody.message === 'string' ? errBody.message : undefined;
    const { code: _c2, message: _m2, ...rest2 } = errBody;
    void _c2;
    void _m2;
    const det = Object.keys(rest2).length ? rest2 : undefined;
    throw new ApiError(em || res.statusText, ec, res.status, det);
  }
  const cd = res.headers.get('Content-Disposition');
  let filename = defaultFilename;
  const q = cd?.match(/filename="([^"]+)"/);
  const star = cd?.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (q?.[1]) filename = q[1];
  else if (star?.[1]) {
    try {
      filename = decodeURIComponent(star[1]);
    } catch {
      filename = star[1];
    }
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || defaultFilename;
  a.rel = 'noopener';
  a.style.position = 'fixed';
  a.style.left = '-9999px';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
