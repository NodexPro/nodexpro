import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUTH_HTTP_DEADLINE_MS,
  AUTH_SESSION_REQUEST_DEADLINE_MS,
  HEALTH_PROBE_DEADLINE_MS,
  INTERACTIVE_GET_DEADLINE_MS,
  RESILIENCE_DEADLINE_SOURCE,
  deadlineClassForRequest,
  isFinancialCommandPath,
  resilienceAdmissionLimits,
} from '../../src/shared/resilience-deadlines.pure.js';
import {
  diagnosticsR2PutUrl,
  isR2JurisdictionMismatch,
  normalizeDiagnosticsR2Endpoint,
  parseDiagnosticsR2Config,
  publicDiagnosticsR2Failure,
  putDiagnosticsObject,
  rewriteDiagnosticsR2EndpointToEu,
} from '../../src/shared/diagnostics-r2.js';
import {
  circuitAllowsFetchAttempt,
  circuitAllowsProbe,
  circuitLaneFromUrl,
  circuitRetryAfterSeconds,
  decideSlot,
  emptyCircuitSnapshot,
  shouldRecordDataPlaneOutcome,
  shouldRecordDataPlaneSuccess,
  transitionCircuit,
} from '../../src/shared/resilience-circuit.pure.js';
import {
  classifyAuthGetUserFailure,
  classifySecurityFactsFailure,
  classifyUserLookupError,
} from '../../src/shared/auth-error-class.pure.js';
import {
  classifyCommandTimeout,
  isUnsafeFinancialRetry,
  publicCommandTimeoutPayload,
} from '../../src/shared/command-outcome.pure.js';
import { publicLivenessResponse, publicReadinessResponse, schedulerShouldPost } from '../../src/shared/public-health.pure.js';
import {
  classifyStorageGateway,
  componentProbe,
  diagnosticDatabasePingPlan,
  heartbeatActivity,
  ownerInternalDownReasons,
  platformHealthFromIndependentProbe,
  recoveryAlertReasons,
  resolveDiagnosticsWebUrl,
  shouldAlertOwner,
} from '../../src/shared/independent-diagnostics.pure.js';
import {
  decideOwnerAlertTransition,
  ownerAlertEmailPayload,
  resolveOwnerAlertFrom,
  resolveOwnerAlertTo,
} from '../../src/shared/owner-resilience-alert.pure.js';
import { aal1RequestRequiresMfaChallenge } from '../../src/shared/mfa-session-state.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');

test('deadlines cite RESILIENCE-00 measurements and stay above measured origin health p95', () => {
  assert.match(RESILIENCE_DEADLINE_SOURCE, /360–982ms/);
  assert.equal(AUTH_HTTP_DEADLINE_MS >= 982 * 4, true);
  assert.equal(AUTH_SESSION_REQUEST_DEADLINE_MS, 8_000);
  assert.equal(HEALTH_PROBE_DEADLINE_MS >= 982 * 2, true);
  assert.equal(INTERACTIVE_GET_DEADLINE_MS >= 3510, true);
  assert.equal(deadlineClassForRequest({ method: 'GET', path: '/api/v1/health' }), 'health_probe');
  assert.equal(deadlineClassForRequest({ method: 'GET', path: '/api/v1/ready' }), 'health_probe');
  assert.equal(deadlineClassForRequest({ method: 'POST', path: '/api/v1/income/commands/save' }), 'command');
  assert.equal(isFinancialCommandPath('POST', '/api/v1/m/client-operations/fees/commands/x'), true);
  assert.equal(isFinancialCommandPath('GET', '/api/v1/income/documents'), false);
});

test('circuit opens after consecutive failures, half-opens, and bulkhead rejects overflow', () => {
  const config = { failureThreshold: 3, openMs: 1000, halfOpenMax: 1 };
  let snap = emptyCircuitSnapshot();
  snap = transitionCircuit(snap, 'failure', 1, config);
  snap = transitionCircuit(snap, 'failure', 2, config);
  snap = transitionCircuit(snap, 'failure', 3, config);
  assert.equal(snap.state, 'open');
  assert.equal(snap.generation, 1);
  const openedAt = snap.openedAt;
  snap = transitionCircuit(snap, 'failure', 50, config);
  assert.equal(snap.state, 'open');
  assert.equal(snap.openedAt, openedAt);
  assert.equal(snap.generation, 1);
  assert.equal(circuitAllowsProbe(snap, config), false);
  snap = transitionCircuit(snap, 'tick', 2000, config);
  assert.equal(snap.state, 'half_open');
  assert.equal(snap.generation, 1);
  assert.equal(circuitAllowsProbe(snap, config), true);
  snap = transitionCircuit(snap, 'success', 2001, config);
  assert.equal(snap.state, 'closed');
  assert.equal(snap.generation, 2);
  assert.equal(decideSlot({ inFlight: 12, limit: 12, queued: 8, queueLimit: 8 }), 'reject');
  assert.equal(decideSlot({ inFlight: 11, limit: 12, queued: 0, queueLimit: 8 }), 'run');
  assert.equal(decideSlot({ inFlight: 12, limit: 12, queued: 0, queueLimit: 8 }), 'queue');
});

test('diagnostic DB ping skips half_open so monitoring does not steal the recovery probe', () => {
  assert.deepEqual(diagnosticDatabasePingPlan('closed'), { ping: true, ok: null, skipped: false });
  assert.deepEqual(diagnosticDatabasePingPlan('open'), { ping: false, ok: false, skipped: false });
  assert.deepEqual(diagnosticDatabasePingPlan('half_open'), { ping: false, ok: null, skipped: true });
});

test('admission is floor(PostgREST budget 12 / instance count), not 40/12', () => {
  assert.deepEqual(resilienceAdmissionLimits(1), { global: 12, tenant: 6, background: 2 });
  assert.deepEqual(resilienceAdmissionLimits(2), { global: 6, tenant: 3, background: 1 });
  assert.deepEqual(resilienceAdmissionLimits(4), { global: 3, tenant: 1, background: 1 });
  assert.deepEqual(resilienceAdmissionLimits(12), { global: 2, tenant: 1, background: 1 });
});

test('diagnostics R2 refuses backup bucket and backup keys; missing env is unavailable', () => {
  const missing = parseDiagnosticsR2Config({});
  assert.equal('unavailable' in missing, true);
  const backupBucket = parseDiagnosticsR2Config({
    DIAGNOSTICS_R2_ACCESS_KEY_ID: 'diag',
    DIAGNOSTICS_R2_SECRET_ACCESS_KEY: 'secret',
    DIAGNOSTICS_R2_ENDPOINT: 'https://example.r2.cloudflarestorage.com',
    DIAGNOSTICS_R2_BUCKET: 'nodexpro-backups',
  });
  assert.equal('unavailable' in backupBucket, true);
  const reused = parseDiagnosticsR2Config({
    DIAGNOSTICS_R2_ACCESS_KEY_ID: 'same',
    DIAGNOSTICS_R2_SECRET_ACCESS_KEY: 'secret',
    DIAGNOSTICS_R2_ENDPOINT: 'https://example.r2.cloudflarestorage.com',
    DIAGNOSTICS_R2_BUCKET: 'nodexpro-diagnostics',
    R2_ACCESS_KEY_ID: 'same',
  });
  assert.equal('unavailable' in reused, true);
  const ok = parseDiagnosticsR2Config({
    DIAGNOSTICS_R2_ACCESS_KEY_ID: 'diag',
    DIAGNOSTICS_R2_SECRET_ACCESS_KEY: 'secret',
    DIAGNOSTICS_R2_ENDPOINT: 'https://example.r2.cloudflarestorage.com',
    DIAGNOSTICS_R2_BUCKET: 'nodexpro-diagnostics',
    R2_ACCESS_KEY_ID: 'backup',
  });
  assert.equal('unavailable' in ok, false);
  assert.equal(
    normalizeDiagnosticsR2Endpoint(
      'https://abc.r2.cloudflarestorage.com/nodexpro-diagnostics',
      'nodexpro-diagnostics',
    ),
    'https://abc.r2.cloudflarestorage.com',
  );
  assert.equal(
    normalizeDiagnosticsR2Endpoint(
      'https://nodexpro-diagnostics.abc.eu.r2.cloudflarestorage.com',
      'nodexpro-diagnostics',
    ),
    'https://abc.eu.r2.cloudflarestorage.com',
  );
  assert.equal(
    rewriteDiagnosticsR2EndpointToEu('https://abc.r2.cloudflarestorage.com'),
    'https://abc.eu.r2.cloudflarestorage.com',
  );
  assert.equal(
    rewriteDiagnosticsR2EndpointToEu('https://abc.eu.r2.cloudflarestorage.com'),
    'https://abc.eu.r2.cloudflarestorage.com',
  );
  assert.equal(
    diagnosticsR2PutUrl(
      {
        accessKeyId: 'k',
        secretAccessKey: 's',
        endpoint: 'https://abc.eu.r2.cloudflarestorage.com',
        bucket: 'nodexpro-diagnostics',
        prefix: 'diagnostics',
      },
      'stamp.json',
    ).canonicalUri,
    '/nodexpro-diagnostics/diagnostics/stamp.json',
  );
  assert.equal(isR2JurisdictionMismatch(400, 'must be accessed using the eu.r2.cloudflarestorage.com endpoint'), true);
  assert.equal(publicDiagnosticsR2Failure({ status: 403, body: 'Access Denied' }).reason, 'forbidden');
  assert.doesNotMatch(JSON.stringify(publicDiagnosticsR2Failure({ status: 403, body: 'AKIASECRET' })), /AKIASECRET/);
});

test('diagnostics R2 PUT retries the EU jurisdiction endpoint and never writes backups', async () => {
  const urls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    assert.equal(url.includes('nodexpro-backups'), false);
    const body = init?.body;
    assert.ok(body instanceof Uint8Array);
    assert.deepEqual(Buffer.from(body), Buffer.from('{"ok":true}', 'utf8'));
    if (!url.includes('.eu.')) {
      return new Response('The bucket must be accessed using the eu.r2.cloudflarestorage.com endpoint', { status: 400 });
    }
    return new Response('', { status: 200 });
  }) as typeof fetch;
  try {
    await putDiagnosticsObject(
      {
        accessKeyId: 'diag',
        secretAccessKey: 'secret',
        endpoint: 'https://abc123.r2.cloudflarestorage.com',
        bucket: 'nodexpro-diagnostics',
        prefix: 'diagnostics',
      },
      't.json',
      '{"ok":true}',
    );
    assert.equal(urls.length, 2);
    assert.match(urls[0], /abc123\.r2\.cloudflarestorage\.com\/nodexpro-diagnostics\/diagnostics\/t\.json/);
    assert.match(urls[1], /abc123\.eu\.r2\.cloudflarestorage\.com\/nodexpro-diagnostics\/diagnostics\/t\.json/);
  } finally {
    globalThis.fetch = original;
  }
});

test('Auth infrastructure failures are unavailable, not invalid tokens', () => {
  assert.equal(classifyAuthGetUserFailure({ status: 401, message: 'invalid JWT' }, null), 'invalid');
  assert.equal(classifyAuthGetUserFailure({ status: 503, message: 'timeout' }, null), 'unavailable');
  assert.equal(classifyAuthGetUserFailure({ message: 'fetch failed' }, null), 'unavailable');
  assert.equal(classifyAuthGetUserFailure({ name: 'TimeoutError' }, null), 'unavailable');
  assert.equal(classifyAuthGetUserFailure(null, null), 'invalid');
  assert.equal(classifyUserLookupError({ code: 'PGRST116' }), 'invalid');
  assert.equal(classifyUserLookupError({ code: '57014', message: 'canceling statement' }), 'unavailable');
  assert.equal(classifySecurityFactsFailure({ name: 'CircuitOpenError', code: 'CIRCUIT_OPEN' }), 'circuit_open');
  assert.equal(classifySecurityFactsFailure({ message: 'permission denied' }), 'permission');
  assert.equal(classifySecurityFactsFailure({ message: 'fetch failed' }), 'unavailable');
  assert.equal(shouldRecordDataPlaneOutcome('auth'), false);
  assert.equal(shouldRecordDataPlaneOutcome('storage'), false);
  assert.equal(shouldRecordDataPlaneOutcome('rpc'), true);
  assert.equal(shouldRecordDataPlaneOutcome('postgrest'), true);
  assert.equal(
    shouldRecordDataPlaneSuccess({
      url: 'https://x.supabase.co/rest/v1/rpc/core_session_shell_facts',
      circuitState: 'closed',
      lane: 'data_plane',
    }),
    false,
  );
  assert.equal(
    shouldRecordDataPlaneSuccess({
      url: 'https://x.supabase.co/rest/v1/rpc/core_session_shell_facts',
      circuitState: 'closed',
      lane: 'optional',
    }),
    true,
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/rpc/core_session_shell_facts', 'POST'),
    'optional',
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/modules?select=id', 'GET'),
    'data_plane',
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/organizations?select=id', 'GET'),
    'data_plane',
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/organizations', 'POST'),
    'data_plane',
  );
  assert.equal(
    shouldRecordDataPlaneSuccess({
      url: 'https://x.supabase.co/rest/v1/rpc/core_request_security_facts',
      circuitState: 'closed',
    }),
    true,
  );
  assert.equal(
    shouldRecordDataPlaneSuccess({
      url: 'https://x.supabase.co/rest/v1/rpc/client_operations_registry_facts',
      circuitState: 'closed',
      lane: 'registry',
    }),
    true,
  );
  assert.equal(
    shouldRecordDataPlaneSuccess({
      url: 'https://x.supabase.co/rest/v1/rpc/consume_security_rate_bucket',
      circuitState: 'closed',
    }),
    false,
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/rpc/core_request_security_facts'),
    'security_facts',
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/rpc/client_operations_registry_facts'),
    'registry',
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/rpc/client_operations_case_aux_facts'),
    'client_case',
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/rpc/work_engine_scheduler_due_org_ids'),
    'work_engine',
  );
  assert.equal(
    circuitLaneFromUrl('https://x.supabase.co/rest/v1/rpc/docflow_task_center_metrics'),
    'docflow',
  );
  for (const rpc of [
    'accounting_base_recompute_summaries',
    'file_client_operations_period_vat_obligation_filed_audit',
    'consume_security_rate_bucket',
    'client_operations_registry_live_replace',
    'client_operations_registry_live_upsert_one',
    'apply_client_operations_cell_presentations',
    'apply_organization_staff_seat_commercial_terms',
  ]) {
    assert.equal(
      circuitLaneFromUrl(`https://x.supabase.co/rest/v1/rpc/${rpc}`),
      'data_plane',
    );
  }
  assert.equal(
    shouldRecordDataPlaneSuccess({
      url: 'https://x.supabase.co/rest/v1/organizations?select=id',
      circuitState: 'half_open',
    }),
    true,
  );
  assert.equal(
    circuitAllowsFetchAttempt({ state: 'half_open', probeHeld: false, insideAdmittedRequest: true }),
    false,
  );
  assert.equal(
    circuitAllowsFetchAttempt({ state: 'half_open', probeHeld: true, insideAdmittedRequest: false }),
    true,
  );
  assert.equal(
    circuitAllowsFetchAttempt({ state: 'open', probeHeld: false, insideAdmittedRequest: true }),
    false,
  );
  assert.equal(
    circuitRetryAfterSeconds({
      state: 'open',
      openedAt: 1_000,
      openMs: 15_000,
      now: 2_000,
    }),
    14,
  );
});

test('timed-out financial writes are unknown outcomes and must not auto-retry', () => {
  assert.equal(
    classifyCommandTimeout({ method: 'POST', writeStarted: true, financial: true }),
    'outcome_unknown',
  );
  const payload = publicCommandTimeoutPayload('outcome_unknown');
  assert.equal(payload.code, 'COMMAND_OUTCOME_UNKNOWN');
  assert.equal(payload.retry_safe, false);
  assert.equal(
    isUnsafeFinancialRetry({ method: 'POST', financial: true, outcomeUnknown: true }),
    true,
  );
  assert.equal(
    classifyCommandTimeout({ method: 'POST', writeStarted: false, financial: true }),
    'timeout_before_write',
  );
});

test('liveness is always ok; readiness and scheduler gate on data plane', () => {
  assert.deepEqual(publicLivenessResponse(), { status: 200, body: { ok: true } });
  assert.equal(publicReadinessResponse(false).status, 503);
  assert.equal(schedulerShouldPost({ livenessOk: true, readinessOk: false }), false);
  assert.equal(schedulerShouldPost({ livenessOk: true, readinessOk: true }), true);
});

test('unavailable metrics stay unavailable and owner alerts are rate limited', () => {
  const skipped = componentProbe('web', { skipped: true });
  assert.equal(skipped.status, 'unavailable');
  assert.equal(skipped.latency_ms, 'unavailable');
  assert.equal(
    shouldAlertOwner({
      postgres: 'down',
      auth: 'ok',
      api: 'ok',
      previousAlertAt: 1000,
      now: 1000 + 60_000,
      cooldownMs: 15 * 60_000,
    }),
    false,
  );
  assert.equal(
    shouldAlertOwner({
      postgres: 'down',
      auth: 'ok',
      api: 'ok',
      previousAlertAt: null,
      now: 1,
      cooldownMs: 15 * 60_000,
    }),
    true,
  );
  assert.equal(
    shouldAlertOwner({
      postgres: 'ok',
      auth: 'ok',
      api: 'ok',
      web: 'down',
      previousAlertAt: null,
      now: 1,
      cooldownMs: 15 * 60_000,
    }),
    true,
  );
  assert.equal(resolveDiagnosticsWebUrl({ DIAGNOSTICS_WEB_URL: 'https://app.nodexpro.com/' }), 'https://app.nodexpro.com');
  assert.equal(
    resolveDiagnosticsWebUrl({ CORS_ALLOWED_ORIGINS: 'https://app.nodexpro.com,https://nodexpro.com' }),
    'https://app.nodexpro.com',
  );
  assert.equal(resolveDiagnosticsWebUrl({}), null);
  assert.deepEqual(ownerInternalDownReasons({ postgres: 'down', auth: 'ok' }), ['postgres']);
  assert.deepEqual(
    ownerInternalDownReasons({
      postgres: 'ok',
      auth: 'ok',
      api: 'down',
      storage: 'down',
      scheduler: 'ok',
      workers: 'down',
      backup_engine: 'ok',
    }),
    ['api', 'storage', 'workers'],
  );
  assert.equal(
    shouldAlertOwner({
      postgres: 'ok',
      auth: 'ok',
      api: 'ok',
      storage: 'down',
      previousAlertAt: null,
      now: 1,
      cooldownMs: 15 * 60_000,
    }),
    true,
  );
  assert.deepEqual(classifyStorageGateway(200), { status: 'ok', detail: 'ok' });
  assert.deepEqual(classifyStorageGateway(0), { status: 'down', detail: 'gateway_unreachable' });
  assert.deepEqual(classifyStorageGateway(503), { status: 'down', detail: 'gateway_503' });
  assert.deepEqual(classifyStorageGateway(401), { status: 'degraded', detail: 'gateway_401' });
  assert.equal(heartbeatActivity({ at: null, ok: true, staleMs: 45 * 60_000, now: 1 }).skipped, true);
  assert.equal(
    heartbeatActivity({ at: 1, ok: true, staleMs: 10 * 60_000, now: 1 + 11 * 60_000 }).ok,
    false,
  );
  assert.equal(
    heartbeatActivity({ at: 1, ok: true, staleMs: 45 * 60_000, now: 1 + 5 * 60_000 }).ok,
    true,
  );
  assert.deepEqual(
    recoveryAlertReasons({ kind: 'recovery', current: [], lastDown: ['auth'] }),
    ['auth'],
  );
  assert.deepEqual(
    recoveryAlertReasons({ kind: 'recovery', current: [], lastDown: [] }),
    [],
  );
  assert.equal(platformHealthFromIndependentProbe({ name: 'scheduler', status: 'down', latency_ms: 1, detail: 'stale' }).status, 'critical');
  assert.equal(platformHealthFromIndependentProbe({ name: 'storage', status: 'ok', latency_ms: 1, detail: 'ok' }).status, 'healthy');
  assert.equal(platformHealthFromIndependentProbe({ name: 'auth', status: 'down', latency_ms: 2500, detail: 'probe_timeout' }).status, 'degraded');
  assert.equal(platformHealthFromIndependentProbe({ name: 'auth', status: 'down', latency_ms: 12, detail: 'down' }).status, 'critical');
  assert.equal(
    decideOwnerAlertTransition({
      down: true,
      previousDown: null,
      lastKind: null,
      lastAt: null,
      now: 1,
      minIntervalMs: 15 * 60_000,
    }),
    'accident',
  );
  assert.equal(
    decideOwnerAlertTransition({
      down: false,
      previousDown: null,
      lastKind: null,
      lastAt: null,
      now: 1,
      minIntervalMs: 15 * 60_000,
    }),
    'none',
  );
  assert.equal(
    decideOwnerAlertTransition({
      down: true,
      previousDown: false,
      lastKind: 'recovery',
      lastAt: 1,
      now: 2,
      minIntervalMs: 15 * 60_000,
    }),
    'accident',
  );
  assert.equal(
    decideOwnerAlertTransition({
      down: true,
      previousDown: false,
      lastKind: 'accident',
      lastAt: 1,
      now: 2,
      minIntervalMs: 15 * 60_000,
    }),
    'none',
  );
  assert.equal(
    decideOwnerAlertTransition({
      down: false,
      previousDown: true,
      lastKind: 'accident',
      lastAt: 1,
      now: 2,
      minIntervalMs: 15 * 60_000,
    }),
    'recovery',
  );
  assert.equal(
    decideOwnerAlertTransition({
      down: true,
      previousDown: true,
      lastKind: 'accident',
      lastAt: 1,
      now: 1 + 60 * 60_000,
      minIntervalMs: 15 * 60_000,
    }),
    'none',
  );
  assert.equal(resolveOwnerAlertTo({ PLATFORM_OWNER_EMAIL: '  Owner@Example.com ' }), 'owner@example.com');
  assert.equal(resolveOwnerAlertFrom({ RESILIENCE_ALERT_FROM: 'alerts@nodexpro.com', APP_NAME: 'NodexPro' }), 'NodexPro <alerts@nodexpro.com>');
  const inviteFromOnly = {
    EMAIL_FROM: 'invites@mailer.nodexpro.com',
    INVITE_FROM_EMAIL: 'noreply@mailer.nodexpro.com',
  };
  assert.equal(resolveOwnerAlertFrom(inviteFromOnly), null);
  const mail = ownerAlertEmailPayload({
    kind: 'accident',
    to: 'owner@example.com',
    from: 'NodexPro <alerts@nodexpro.com>',
    reasons: ['api_health'],
    recordedAt: '2026-12-17T00:00:00Z',
  });
  assert.equal(mail.to[0], 'owner@example.com');
  assert.match(mail.subject, /Accident/);
  assert.doesNotMatch(mail.subject, /invit/i);
  assert.match(mail.text, /platform owner/);
});

test('unknown MFA enrollment fails closed for protected operations', () => {
  assert.equal(
    aal1RequestRequiresMfaChallenge({
      identityBootstrap: false,
      assurance: 'aal1',
      enrollment: null,
      highRiskPending: false,
      mfaChallengePending: false,
    }),
    true,
  );
  assert.equal(
    aal1RequestRequiresMfaChallenge({
      identityBootstrap: true,
      assurance: 'aal1',
      enrollment: null,
      highRiskPending: false,
      mfaChallengePending: false,
    }),
    false,
  );
});

test('health handler is liveness; ready is bounded; timedFetch uses deadlines; getUser maps infra to 503', () => {
  const index = readFileSync(join(repoRoot, 'apps/api/src/index.ts'), 'utf8');
  const timing = readFileSync(join(repoRoot, 'apps/api/src/shared/request-timing.ts'), 'utf8');
  const auth = readFileSync(join(repoRoot, 'apps/api/src/middleware/auth.ts'), 'utf8');
  const scheduler = readFileSync(join(repoRoot, '.github/workflows/work-engine-scheduler.yml'), 'utf8');
  assert.match(index, /publicLivenessResponse/);
  assert.match(index, /app\.get\('\/api\/v1\/ready'/);
  assert.match(index, /runBoundedReadinessProbe/);
  assert.match(index, /runWithoutDataPlaneCircuit/);
  assert.doesNotMatch(index, /catch \{\s*recordDependencyFailure\(\);/);
  assert.doesNotMatch(
    index.slice(index.indexOf("app.get('/api/v1/health'"), index.indexOf("app.get('/api/v1/live'")),
    /from\('organizations'\)/,
  );
  assert.match(timing, /fetchWithDeadline/);
  assert.match(timing, /attemptGeneration/);
  assert.match(timing, /AbortSignal \/ HTTP abort is not a PostgreSQL cancel/);
  assert.match(auth, /AUTH_UNAVAILABLE/);
  assert.match(auth, /USER_LOOKUP_UNAVAILABLE/);
  assert.match(auth, /MFA_FACTS_UNAVAILABLE/);
  assert.match(auth, /identityBootstrap/);
  assert.match(auth, /security_facts_opened_at/);
  assert.match(auth, /failure_class/);
  assert.match(scheduler, /READY_URL/);
  assert.match(scheduler, /falling back to GET \/api\/v1\/health/);
  const diagnostics = readFileSync(join(repoRoot, 'apps/api/src/shared/independent-diagnostics.service.ts'), 'utf8');
  assert.doesNotMatch(diagnostics, /tmpdir|history\.jsonl|appendFile|NODEXPRO_DIAGNOSTICS_DIR/);
  assert.match(diagnostics, /parseDiagnosticsR2Config/);
  assert.match(diagnostics, /diagnostic history persist failed/);
  assert.doesNotMatch(diagnostics, /persistSample\(sample\)\.catch\(\(\) => undefined\)/);
  assert.match(diagnostics, /resolveDiagnosticsWebUrl/);
  assert.match(diagnostics, /storage\/v1\/bucket/);
  assert.match(diagnostics, /classifyStorageGateway/);
  assert.match(diagnostics, /circuit\.state !== 'open'/);
  assert.match(diagnostics, /diagnosticDatabasePingPlan/);
  assert.match(diagnostics, /runWithoutDataPlaneCircuit/);
  assert.match(diagnostics, /const pingDatabase = opts\?\.pingDatabase/);
  assert.doesNotMatch(diagnostics, /recordDependencySuccess\(\)/);
  assert.doesNotMatch(diagnostics, /recordDependencyFailure\(\)/);
  assert.match(diagnostics, /backupLastOk/);
  assert.doesNotMatch(diagnostics, /backupLastAt != null/);
  assert.doesNotMatch(diagnostics, /ok: true, latencyMs: 0, detail: 'process_up'/);
  assert.match(diagnostics, /DIAGNOSTIC_PROBE_DEADLINE_MS/);
  assert.match(diagnostics, /recoveryAlertReasons/);
  assert.doesNotMatch(diagnostics, /listBuckets/);
  assert.match(diagnostics, /sendOwnerResilienceAlertEmail/);
  assert.match(diagnostics, /planOwnerAlertSend/);
  assert.match(diagnostics, /applyOwnerAlertSendResult/);
  assert.doesNotMatch(diagnostics, /lastAlertAt = now/);
  assert.doesNotMatch(diagnostics, /from '\.\/email\.service\.js'/);
  const ownerAlert = readFileSync(join(repoRoot, 'apps/api/src/shared/owner-resilience-alert.service.ts'), 'utf8');
  const ownerAlertPure = readFileSync(join(repoRoot, 'apps/api/src/shared/owner-resilience-alert.pure.ts'), 'utf8');
  assert.match(ownerAlert, /RESEND_EMAILS_URL/);
  assert.match(ownerAlert, /parseResendSendResponse/);
  assert.match(ownerAlert, /RESEND_HTTP_USER_AGENT/);
  assert.match(ownerAlertPure, /api\.resend\.com\/emails/);
  assert.match(ownerAlertPure, /isValidResendEmailId/);
  assert.match(ownerAlertPure, /RESEND_HTTP_USER_AGENT/);
  assert.doesNotMatch(ownerAlert, /from '\.\/email\.service\.js'/);
  assert.doesNotMatch(ownerAlert, /supabaseAdmin/);
  assert.doesNotMatch(ownerAlert, /EMAIL_FROM/);
  assert.match(ownerAlert, /RESILIENCE_ALERT_FROM/);
  assert.equal(existsSync(join(repoRoot, 'supabase/migrations/280_financial_command_receipts.sql')), false);
  const feesRoute = readFileSync(join(repoRoot, 'apps/api/src/domains/client-operations/client-operations.routes.ts'), 'utf8');
  const feesBlock = feesRoute.slice(feesRoute.indexOf("router.post('/clients/:clientId/fees/commands'"));
  assert.match(feesBlock.slice(0, 800), /withFeesEdit/);
  assert.doesNotMatch(feesRoute, /withFinancialCommandReceipt/);
  const abRoute = readFileSync(join(repoRoot, 'apps/api/src/domains/accounting-base/accounting-base.routes.ts'), 'utf8');
  assert.doesNotMatch(abRoute, /withFinancialCommandReceipt/);
  const authSrc = auth;
  assert.match(authSrc, /Live GoTrue check every request/);
  assert.match(authSrc, /MFA_FACTS_UNAVAILABLE/);
  const owner = readFileSync(join(repoRoot, 'apps/api/src/shared/platform-owner.ts'), 'utf8');
  assert.match(owner, /PLATFORM_OWNER_TENANT_CONTEXT_FORBIDDEN/);
  const availability = readFileSync(join(repoRoot, '.github/workflows/resilience-availability.yml'), 'utf8');
  assert.match(availability, /www\.nodexpro\.com/);
  assert.match(availability, /\/api\/v1\/health/);
  assert.match(availability, /\/api\/v1\/ready/);
  assert.match(availability, /api\.resend\.com\/emails/);
  assert.match(availability, /secrets\.RESEND_API_KEY/);
  assert.match(availability, /secrets\.PLATFORM_OWNER_EMAIL/);
  assert.match(availability, /secrets\.RESILIENCE_ALERT_FROM/);
  assert.doesNotMatch(availability, /secrets\.EMAIL_FROM/);
  assert.doesNotMatch(availability, /INVITE_FROM_EMAIL/);
  assert.match(availability, /actions\/cache\/save/);
  assert.match(availability, /kind="recovery"/);
  assert.match(availability, /resend_id=/);
  assert.match(availability, /pendingKind/);
  assert.match(availability, /curl/);
  assert.match(availability, /-A/);
  assert.match(availability, /resend-node:6\.34\.1/);
  assert.match(availability, /body_class/);
  assert.match(availability, /cf_ray=/);
  assert.match(availability, /ID_RE/);
  assert.doesNotMatch(availability, /urllib\.request/);
  assert.doesNotMatch(availability, /mail_exit=/);
  assert.doesNotMatch(availability, /--retry [1-9]/);
  assert.doesNotMatch(availability, /SECURITY_ALERT_WEBHOOK_URL/);
  assert.match(availability, /COLD_START/);
  assert.match(availability, /for delay in 8 20 35/);
  assert.match(availability, /lastReasons/);
  assert.match(availability, /incidentId/);
  assert.match(availability, /classification="OUTAGE"/);
  assert.match(availability, /if \[ "\$classification" = "OUTAGE" \]/);
  const resilienceHttp = readFileSync(join(repoRoot, 'apps/api/src/middleware/resilience-http.ts'), 'utf8');
  assert.match(resilienceHttp, /authSessionRequestDeadlineMiddleware/);
  assert.match(resilienceHttp, /AUTH_UNAVAILABLE/);
  assert.match(resilienceHttp, /AUTH_SESSION_REQUEST_DEADLINE_MS/);
  assert.match(resilienceHttp, /abortRequestWallClock/);
  assert.match(resilienceHttp, /armRequestWallClock/);
  const apiIndex = readFileSync(join(repoRoot, 'apps/api/src/index.ts'), 'utf8');
  assert.match(apiIndex, /authSessionRequestDeadlineMiddleware/);
  assert.match(apiIndex, /Retry-After/);
  const requestTiming = readFileSync(join(repoRoot, 'apps/api/src/shared/request-timing.ts'), 'utf8');
  assert.match(requestTiming, /mergeAbortSignals/);
  assert.match(requestTiming, /store\.abort\?\.abort/);
  const authMw = readFileSync(join(repoRoot, 'apps/api/src/middleware/auth.ts'), 'utf8');
  assert.match(authMw, /res\.headersSent/);
  assert.match(authMw, /MFA_FACTS_UNAVAILABLE/);
  assert.match(authMw, /aal1RequestRequiresMfaChallenge/);
  assert.doesNotMatch(availability, /from '\.\/email\.service/);
  const resendTest = readFileSync(join(repoRoot, '.github/workflows/resilience-resend-test.yml'), 'utf8');
  assert.match(resendTest, /workflow_dispatch/);
  assert.match(resendTest, /api\.resend\.com\/emails/);
  assert.match(resendTest, /subprocess\.run/);
  assert.match(resendTest, /resend_http=/);
  assert.match(resendTest, /status < 200 or status >= 300 or not email_id/);
  assert.match(resendTest, /secrets\.RESILIENCE_ALERT_FROM/);
  assert.match(resendTest, /-A/);
  assert.match(resendTest, /resend-node:6\.34\.1/);
  assert.match(resendTest, /body_class/);
  assert.match(resendTest, /cf_ray=/);
  assert.doesNotMatch(resendTest, /urllib\.request\.Request/);
  assert.doesNotMatch(resendTest, /secrets\.EMAIL_FROM/);
  assert.doesNotMatch(resendTest, /INVITE_FROM_EMAIL/);
  assert.doesNotMatch(resendTest, /from '\.\/email\.service/);
  const inviteMail = readFileSync(join(repoRoot, 'apps/api/src/shared/email.service.ts'), 'utf8');
  assert.match(inviteMail, /EMAIL_FROM \?\? process\.env\.INVITE_FROM_EMAIL/);
  assert.doesNotMatch(inviteMail, /RESILIENCE_ALERT_FROM/);
  assert.doesNotMatch(ownerAlertPure, /EMAIL_FROM/);
  assert.doesNotMatch(ownerAlertPure, /INVITE_FROM_EMAIL/);
});
