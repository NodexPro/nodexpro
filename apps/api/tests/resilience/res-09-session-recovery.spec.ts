/**
 * Isolated recovery: Auth 200 must not hide PostgREST security-facts failures,
 * CircuitOpenError must not extend OPEN, and a restored data plane receives a probe.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CIRCUIT_FAILURE_THRESHOLD, CIRCUIT_OPEN_MS } from '../../src/shared/resilience-deadlines.pure.js';
import { CircuitOpenError } from '../../src/shared/fetch-deadline.js';
import { timedFetch } from '../../src/shared/request-timing.js';
import {
  acquireRequestSlot,
  admissionCountersForTests,
  assertCircuitAllowsTraffic,
  circuitLoadSnapshot,
  forceCircuitSnapshotForTests,
  getCircuitSnapshot,
  recordDependencyFailure,
  resetResilienceCircuitForTests,
  runBoundedReadinessProbe,
  runWithCircuitProbeStore,
} from '../../src/shared/resilience-circuit.service.js';
import { classifySecurityFactsFailure } from '../../src/shared/auth-error-class.pure.js';
import { isDependencyTransportFailure } from '../../src/shared/resilience-transport.pure.js';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test.beforeEach(() => {
  resetResilienceCircuitForTests();
});

test('Auth fetch still runs while the PostgREST circuit is OPEN', async () => {
  const original = globalThis.fetch;
  let authHits = 0;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('/auth/v1/')) {
      authHits += 1;
      return new Response('{}', { status: 200 });
    }
    throw new Error('postgrest should be gated');
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
    assert.equal(getCircuitSnapshot().state, 'open');
    const auth = await timedFetch('https://example.supabase.co/auth/v1/user');
    assert.equal(auth.status, 200);
    assert.equal(authHits, 1);
    await assert.rejects(
      () => timedFetch('https://example.supabase.co/rest/v1/rpc/client_operations_registry_facts'),
      CircuitOpenError,
    );
    assert.equal(getCircuitSnapshot().state, 'open');
    assert.equal(getCircuitSnapshot('security_facts').state, 'closed');
  } finally {
    globalThis.fetch = original;
  }
});

test('optional PostgREST 200 does not hide five security-facts 503s', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('core_request_security_facts')) return new Response('{}', { status: 503 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      const shell = await timedFetch('https://example.supabase.co/rest/v1/rpc/core_session_shell_facts');
      assert.equal(shell.status, 200);
      const modules = await timedFetch('https://example.supabase.co/rest/v1/modules?select=id');
      assert.equal(modules.status, 200);
      const facts = await timedFetch(
        'https://example.supabase.co/rest/v1/rpc/core_request_security_facts',
      );
      assert.equal(facts.status, 503);
    }
    assert.equal(getCircuitSnapshot('security_facts').state, 'open');
    assert.equal(getCircuitSnapshot().state, 'closed');
  } finally {
    globalThis.fetch = original;
  }
});

test('registry 503s open the registry circuit without opening data-plane or security-facts', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('client_operations_registry_facts')) return new Response('{}', { status: 503 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      const facts = await timedFetch(
        'https://example.supabase.co/rest/v1/rpc/core_request_security_facts',
      );
      assert.equal(facts.status, 200);
      const registry = await timedFetch(
        'https://example.supabase.co/rest/v1/rpc/client_operations_registry_facts',
      );
      assert.equal(registry.status, 503);
    }
    assert.equal(getCircuitSnapshot('registry').state, 'open');
    assert.equal(getCircuitSnapshot().state, 'closed');
    assert.equal(getCircuitSnapshot('security_facts').state, 'closed');
    const org = await timedFetch('https://example.supabase.co/rest/v1/organizations?select=id&id=eq.org-b');
    assert.equal(org.status, 200);
    assert.equal(await org.text(), '{}');
  } finally {
    globalThis.fetch = original;
  }
});

test('CLOSED readiness 200 does not reset security-facts failures', async () => {
  recordDependencyFailure();
  recordDependencyFailure();
  recordDependencyFailure();
  recordDependencyFailure();
  assert.equal(getCircuitSnapshot().consecutiveFailures, 4);
  assert.equal(getCircuitSnapshot().state, 'closed');
  const ok = await runBoundedReadinessProbe(async () => true);
  assert.equal(ok, true);
  assert.equal(getCircuitSnapshot().consecutiveFailures, 4);
  assert.equal(getCircuitSnapshot().state, 'closed');
});

test('five PostgREST 503s open the circuit even when Auth 200s sit between them', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('/auth/v1/')) return new Response('{}', { status: 200 });
    return new Response('{}', { status: 503 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      const auth = await timedFetch('https://example.supabase.co/auth/v1/user');
      assert.equal(auth.status, 200);
      const facts = await timedFetch(
        'https://example.supabase.co/rest/v1/rpc/core_request_security_facts',
      );
      assert.equal(facts.status, 503);
    }
    assert.equal(getCircuitSnapshot('security_facts').state, 'open');
    assert.equal(getCircuitSnapshot('security_facts').consecutiveFailures, CIRCUIT_FAILURE_THRESHOLD);
    assert.equal(getCircuitSnapshot().state, 'closed');
  } finally {
    globalThis.fetch = original;
  }
});

test('continuing requests while OPEN do not refresh openedAt', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openedAt = getCircuitSnapshot().openedAt;
  assert.equal(getCircuitSnapshot().state, 'open');
  recordDependencyFailure(new CircuitOpenError());
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      await acquireRequestSlot({ tenantId: 'office-a' }).then(
        (release) => release(),
        () => undefined,
      );
    }),
  );
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
  assert.equal(classifySecurityFactsFailure(new CircuitOpenError()), 'circuit_open');
});

test('restored PostgREST receives the half-open probe and closes', async () => {
  const original = globalThis.fetch;
  let postgrestHits = 0;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('/rest/v1/')) {
      postgrestHits += 1;
      return new Response('{"id":1}', { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    forceCircuitSnapshotForTests({
      state: 'open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
    });
    const ready = await runBoundedReadinessProbe(async () => {
      const response = await timedFetch('https://example.supabase.co/rest/v1/organizations?select=id');
      return response.ok;
    });
    assert.equal(ready, true);
    assert.ok(postgrestHits >= 1);
    assert.equal(getCircuitSnapshot().state, 'closed');
    const release = await acquireRequestSlot({ tenantId: 'recovered' });
    assert.doesNotThrow(() => assertCircuitAllowsTraffic());
    release();
    await delay(20);
    assert.equal(admissionCountersForTests().global, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('half-open probe owner is not blocked by the later timedFetch check', async () => {
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
  });
  const original = globalThis.fetch;
  let hits = 0;
  globalThis.fetch = (async () => {
    hits += 1;
    return new Response('{"ok":true}', { status: 200 });
  }) as typeof fetch;
  try {
    const outcome = await runWithCircuitProbeStore(async () => {
      const release = await acquireRequestSlot({ tenantId: 'probe-office' });
      assert.doesNotThrow(() => assertCircuitAllowsTraffic());
      const response = await timedFetch(
        'https://example.supabase.co/rest/v1/organizations?select=id',
      );
      release();
      return response.status;
    });
    assert.equal(outcome, 200);
    assert.equal(hits, 1);
    assert.equal(getCircuitSnapshot().state, 'closed');
  } finally {
    globalThis.fetch = original;
  }
});

test('in-process soak: open/recover cycles do not leak slots or extend OPEN', async () => {
  const cycles = Number.parseInt(String(process.env.NODEXPRO_RESILIENCE_SOAK_CYCLES ?? '80'), 10) || 80;
  for (let i = 0; i < cycles; i++) {
    resetResilienceCircuitForTests();
    for (let n = 0; n < CIRCUIT_FAILURE_THRESHOLD; n++) recordDependencyFailure();
    const openedAt = getCircuitSnapshot().openedAt;
    recordDependencyFailure(new CircuitOpenError());
    assert.equal(getCircuitSnapshot().openedAt, openedAt);
    forceCircuitSnapshotForTests({
      state: 'open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
      generation: getCircuitSnapshot().generation,
    });
    assert.equal(await runBoundedReadinessProbe(async () => true), true);
    assert.equal(getCircuitSnapshot().state, 'closed');
    assert.equal(admissionCountersForTests().global, 0);
    assert.equal(admissionCountersForTests().queued, 0);
  }
});

const FACTS = 'https://example.supabase.co/rest/v1/rpc/core_request_security_facts';
const SHELL = 'https://example.supabase.co/rest/v1/rpc/core_session_shell_facts';
const REGISTRY = 'https://example.supabase.co/rest/v1/rpc/client_operations_registry_facts';

function transportError(code: string, message = 'fetch failed'): Error {
  const cause = Object.assign(new Error(message), { code });
  return Object.assign(new TypeError('fetch failed'), { cause });
}

test('optional shell 503 does not open data_plane or block another office', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('core_session_shell_facts')) return new Response('{}', { status: 503 });
    if (url.includes('/rest/v1/organizations')) {
      return new Response(JSON.stringify({ id: 'org-b' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/modules')) {
      return new Response(JSON.stringify([{ id: 'mod-1' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      const facts = await timedFetch(FACTS, { method: 'POST' });
      assert.equal(facts.status, 200);
      const shell = await timedFetch(SHELL, { method: 'POST' });
      assert.equal(shell.status, 503);
    }
    assert.equal(getCircuitSnapshot('optional').state, 'open');
    assert.equal(getCircuitSnapshot().state, 'closed');
    assert.equal(getCircuitSnapshot('security_facts').state, 'closed');
    const release = await acquireRequestSlot({ tenantId: 'other-office' });
    const org = await timedFetch(
      'https://example.supabase.co/rest/v1/organizations?select=id&id=eq.org-b',
      { method: 'GET' },
    );
    assert.equal(org.status, 200);
    assert.deepEqual(await org.json(), { id: 'org-b' });
    const modules = await timedFetch('https://example.supabase.co/rest/v1/modules?select=id', {
      method: 'GET',
    });
    assert.equal(modules.status, 200);
    assert.deepEqual(await modules.json(), [{ id: 'mod-1' }]);
    const registry = await timedFetch(REGISTRY, { method: 'POST' });
    assert.equal(registry.status, 200);
    release();
    await assert.rejects(() => timedFetch(SHELL, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('rate-limit 200 does not mask five registry 503s or block organization reads', async () => {
  const original = globalThis.fetch;
  const RATE = 'https://example.supabase.co/rest/v1/rpc/consume_security_rate_bucket';
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('client_operations_registry_facts')) return new Response('{}', { status: 503 });
    if (url.includes('/rest/v1/organizations')) {
      return new Response(JSON.stringify({ id: 'org-b' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      const rate = await timedFetch(RATE, { method: 'POST' });
      assert.equal(rate.status, 200);
      const registry = await timedFetch(REGISTRY, { method: 'POST' });
      assert.equal(registry.status, 503);
      assert.equal(getCircuitSnapshot().state, 'closed');
    }
    assert.equal(getCircuitSnapshot('registry').state, 'open');
    assert.equal(getCircuitSnapshot().state, 'closed');
    assert.equal(getCircuitSnapshot('security_facts').state, 'closed');
    const org = await timedFetch(
      'https://example.supabase.co/rest/v1/organizations?select=id&id=eq.org-b',
      { method: 'GET' },
    );
    assert.equal(org.status, 200);
    assert.deepEqual(await org.json(), { id: 'org-b' });
    await assert.rejects(() => timedFetch(REGISTRY, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('POST organizations is required data-plane, not optional', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{}', { status: 503 })) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      await timedFetch('https://example.supabase.co/rest/v1/organizations', { method: 'POST' });
    }
    assert.equal(getCircuitSnapshot().state, 'open');
    assert.equal(getCircuitSnapshot('optional').state, 'closed');
  } finally {
    globalThis.fetch = original;
  }
});

test('security_facts HALF_OPEN allows one in-flight probe; B and C do not release A', async () => {
  forceCircuitSnapshotForTests(
    {
      state: 'half_open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
    },
    'security_facts',
  );
  let inFlight = 0;
  let maxInFlight = 0;
  let started = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    if (!String(input).includes('core_request_security_facts')) return new Response('{}', { status: 200 });
    started += 1;
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await delay(40);
    inFlight -= 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const a = timedFetch(FACTS, { method: 'POST' });
    await delay(8);
    const b = timedFetch(FACTS, { method: 'POST' });
    const c = timedFetch(FACTS, { method: 'POST' });
    await assert.rejects(b, CircuitOpenError);
    await assert.rejects(c, CircuitOpenError);
    assert.equal((await a).status, 200);
    assert.equal(started, 1);
    assert.equal(maxInFlight, 1);
    assert.equal(getCircuitSnapshot('security_facts').state, 'closed');
    assert.equal(getCircuitSnapshot('security_facts').halfOpenProbes, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('five ECONNREFUSED on registry open registry, not data_plane; TypeError programming errors do not', async () => {
  const original = globalThis.fetch;
  let hits = 0;
  globalThis.fetch = (async () => {
    hits += 1;
    throw transportError('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:1');
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      await assert.rejects(() => timedFetch(REGISTRY, { method: 'POST' }));
    }
    assert.equal(getCircuitSnapshot('registry').state, 'open');
    assert.equal(getCircuitSnapshot().state, 'closed');
    assert.equal(hits, CIRCUIT_FAILURE_THRESHOLD);
  } finally {
    globalThis.fetch = original;
  }
  resetResilienceCircuitForTests();
  globalThis.fetch = (async () => {
    throw new TypeError('x is not a function');
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      await assert.rejects(() => timedFetch(REGISTRY, { method: 'POST' }));
    }
    assert.equal(getCircuitSnapshot('registry').state, 'closed');
    assert.equal(getCircuitSnapshot().state, 'closed');
    assert.equal(getCircuitSnapshot().consecutiveFailures, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('UND_ERR_SOCKET five times opens the lane; recovery success closes it', async () => {
  const original = globalThis.fetch;
  let mode: 'down' | 'up' = 'down';
  globalThis.fetch = (async () => {
    if (mode === 'down') {
      throw Object.assign(new TypeError('fetch failed'), { code: 'UND_ERR_SOCKET' });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      await assert.rejects(() => timedFetch(FACTS, { method: 'POST' }));
    }
    assert.equal(getCircuitSnapshot('security_facts').state, 'open');
    assert.equal(getCircuitSnapshot().state, 'closed');
    forceCircuitSnapshotForTests(
      {
        state: 'open',
        consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
        openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
        halfOpenProbes: 0,
        generation: getCircuitSnapshot('security_facts').generation,
      },
      'security_facts',
    );
    mode = 'up';
    const recovered = await timedFetch(FACTS, { method: 'POST' });
    assert.equal(recovered.status, 200);
    assert.equal(getCircuitSnapshot('security_facts').state, 'closed');
  } finally {
    globalThis.fetch = original;
  }
});

test('CLOSED opened_at is null and is not last_state_change_at', () => {
  const load = circuitLoadSnapshot();
  assert.equal(load.state, 'closed');
  assert.equal(load.data_plane_opened_at, null);
  assert.equal(load.security_facts_opened_at, null);
  assert.equal(load.optional_opened_at, null);
  assert.equal(load.registry_opened_at, null);
  assert.equal(load.docflow_opened_at, null);
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const open = circuitLoadSnapshot();
  assert.equal(open.state, 'open');
  assert.ok(open.data_plane_opened_at);
  assert.equal(open.security_facts_opened_at, null);
  assert.equal(open.registry_opened_at, null);
  assert.equal(open.docflow_opened_at, null);
});

test('transport classifier ignores CircuitOpenError and user abort', () => {
  assert.equal(isDependencyTransportFailure(new CircuitOpenError()), false);
  const abort = new Error('aborted');
  abort.name = 'AbortError';
  assert.equal(isDependencyTransportFailure(abort), false);
  assert.equal(isDependencyTransportFailure(transportError('ECONNRESET')), true);
});

const DOCFLOW = 'https://example.supabase.co/rest/v1/rpc/docflow_task_center_metrics';
const CASE_RPC = 'https://example.supabase.co/rest/v1/rpc/client_operations_case_aux_facts';
const WORK_ENGINE = 'https://example.supabase.co/rest/v1/rpc/work_engine_scheduler_due_org_ids';

test('five Registry 503s do not block healthy DocFlow, Client Case, or Work Engine', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('client_operations_registry_facts')) return new Response('{}', { status: 503 });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      assert.equal((await timedFetch(REGISTRY, { method: 'POST' })).status, 503);
    }
    assert.equal(getCircuitSnapshot('registry').state, 'open');
    const docflow = await timedFetch(DOCFLOW, { method: 'POST' });
    assert.equal(docflow.status, 200);
    assert.deepEqual(await docflow.json(), { ok: true });
    const clientCase = await timedFetch(CASE_RPC, { method: 'POST' });
    assert.equal(clientCase.status, 200);
    const workEngine = await timedFetch(WORK_ENGINE, { method: 'POST' });
    assert.equal(workEngine.status, 200);
    assert.equal(getCircuitSnapshot('docflow').state, 'closed');
    assert.equal(getCircuitSnapshot('client_case').state, 'closed');
    assert.equal(getCircuitSnapshot('work_engine').state, 'closed');
    assert.equal(getCircuitSnapshot().state, 'closed');
    await assert.rejects(() => timedFetch(REGISTRY, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('interleaved DocFlow 200 does not reset Registry failures', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('client_operations_registry_facts')) return new Response('{}', { status: 503 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      assert.equal((await timedFetch(REGISTRY, { method: 'POST' })).status, 503);
      assert.equal((await timedFetch(DOCFLOW, { method: 'POST' })).status, 200);
    }
    assert.equal(getCircuitSnapshot('registry').state, 'open');
    assert.equal(getCircuitSnapshot('registry').consecutiveFailures, CIRCUIT_FAILURE_THRESHOLD);
    assert.equal(getCircuitSnapshot('docflow').state, 'closed');
    assert.equal(getCircuitSnapshot('docflow').consecutiveFailures, 0);
    assert.equal((await timedFetch(DOCFLOW, { method: 'POST' })).status, 200);
    await assert.rejects(() => timedFetch(REGISTRY, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('five DocFlow 503s interleaved with Registry 200 open only DocFlow', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('docflow_task_center_metrics')) return new Response('{}', { status: 503 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      assert.equal((await timedFetch(DOCFLOW, { method: 'POST' })).status, 503);
      assert.equal((await timedFetch(REGISTRY, { method: 'POST' })).status, 200);
    }
    assert.equal(getCircuitSnapshot('docflow').state, 'open');
    assert.equal(getCircuitSnapshot('registry').state, 'closed');
    assert.equal((await timedFetch(REGISTRY, { method: 'POST' })).status, 200);
    await assert.rejects(() => timedFetch(DOCFLOW, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('five Client Case 503s interleaved with Work Engine 200 open only Client Case', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('client_operations_case_aux_facts')) return new Response('{}', { status: 503 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      assert.equal((await timedFetch(CASE_RPC, { method: 'POST' })).status, 503);
      assert.equal((await timedFetch(WORK_ENGINE, { method: 'POST' })).status, 200);
    }
    assert.equal(getCircuitSnapshot('client_case').state, 'open');
    assert.equal(getCircuitSnapshot('work_engine').state, 'closed');
    assert.equal((await timedFetch(WORK_ENGINE, { method: 'POST' })).status, 200);
    await assert.rejects(() => timedFetch(CASE_RPC, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('five Work Engine 503s interleaved with Client Case 200 open only Work Engine', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('work_engine_scheduler_due_org_ids')) return new Response('{}', { status: 503 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      assert.equal((await timedFetch(WORK_ENGINE, { method: 'POST' })).status, 503);
      assert.equal((await timedFetch(CASE_RPC, { method: 'POST' })).status, 200);
    }
    assert.equal(getCircuitSnapshot('work_engine').state, 'open');
    assert.equal(getCircuitSnapshot('client_case').state, 'closed');
    assert.equal((await timedFetch(CASE_RPC, { method: 'POST' })).status, 200);
    await assert.rejects(() => timedFetch(WORK_ENGINE, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('independent HALF_OPEN probes: one per domain, concurrent domains allowed', async () => {
  forceCircuitSnapshotForTests(
    {
      state: 'half_open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
    },
    'registry',
  );
  forceCircuitSnapshotForTests(
    {
      state: 'half_open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
    },
    'docflow',
  );
  let registryInFlight = 0;
  let docflowInFlight = 0;
  let registryMax = 0;
  let docflowMax = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('client_operations_registry_facts')) {
      registryInFlight += 1;
      registryMax = Math.max(registryMax, registryInFlight);
      await delay(20);
      registryInFlight -= 1;
      return new Response('{}', { status: 200 });
    }
    if (url.includes('docflow_task_center_metrics')) {
      docflowInFlight += 1;
      docflowMax = Math.max(docflowMax, docflowInFlight);
      await delay(20);
      docflowInFlight -= 1;
      return new Response('{}', { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const registryA = timedFetch(REGISTRY, { method: 'POST' });
    const docflowA = timedFetch(DOCFLOW, { method: 'POST' });
    await delay(5);
    await assert.rejects(() => timedFetch(REGISTRY, { method: 'POST' }), CircuitOpenError);
    await assert.rejects(() => timedFetch(DOCFLOW, { method: 'POST' }), CircuitOpenError);
    assert.equal((await registryA).status, 200);
    assert.equal((await docflowA).status, 200);
    assert.equal(registryMax, 1);
    assert.equal(docflowMax, 1);
    assert.equal(getCircuitSnapshot('registry').state, 'closed');
    assert.equal(getCircuitSnapshot('docflow').state, 'closed');
  } finally {
    globalThis.fetch = original;
  }
});

test('recovering Registry does not close an open DocFlow lane', async () => {
  const original = globalThis.fetch;
  let registryMode: 'down' | 'up' = 'down';
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes('client_operations_registry_facts') && registryMode === 'down') {
      return new Response('{}', { status: 503 });
    }
    if (url.includes('docflow_task_center_metrics')) return new Response('{}', { status: 503 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
      assert.equal((await timedFetch(REGISTRY, { method: 'POST' })).status, 503);
      assert.equal((await timedFetch(DOCFLOW, { method: 'POST' })).status, 503);
    }
    assert.equal(getCircuitSnapshot('registry').state, 'open');
    assert.equal(getCircuitSnapshot('docflow').state, 'open');
    forceCircuitSnapshotForTests(
      {
        state: 'open',
        consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
        openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
        halfOpenProbes: 0,
        generation: getCircuitSnapshot('registry').generation,
      },
      'registry',
    );
    registryMode = 'up';
    assert.equal((await timedFetch(REGISTRY, { method: 'POST' })).status, 200);
    assert.equal(getCircuitSnapshot('registry').state, 'closed');
    assert.equal(getCircuitSnapshot('docflow').state, 'open');
    await assert.rejects(() => timedFetch(DOCFLOW, { method: 'POST' }), CircuitOpenError);
  } finally {
    globalThis.fetch = original;
  }
});

test('data_plane OPEN still gates isolated domain RPCs', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  assert.equal(getCircuitSnapshot().state, 'open');
  await assert.rejects(() => timedFetch(REGISTRY, { method: 'POST' }), CircuitOpenError);
  await assert.rejects(() => timedFetch(DOCFLOW, { method: 'POST' }), CircuitOpenError);
  await assert.rejects(() => timedFetch(CASE_RPC, { method: 'POST' }), CircuitOpenError);
  await assert.rejects(() => timedFetch(WORK_ENGINE, { method: 'POST' }), CircuitOpenError);
});

test('circuit snapshot exposes independent lane diagnostics without rpc alias', () => {
  const load = circuitLoadSnapshot();
  assert.equal(load.registry_state, 'closed');
  assert.equal(load.client_case_state, 'closed');
  assert.equal(load.work_engine_state, 'closed');
  assert.equal(load.docflow_state, 'closed');
  assert.equal(load.lanes.registry.state, 'closed');
  assert.equal(load.lanes.docflow.failures, 0);
  assert.equal('rpc' in load.lanes, false);
});

