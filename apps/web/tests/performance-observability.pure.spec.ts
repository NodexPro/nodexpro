import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFrontendOperation,
  encodeFePerfHeader,
  toRouteTemplate,
} from '../src/lib/performance-observability.pure.js';

test('frontend route templates never keep client ids', () => {
  assert.equal(
    toRouteTemplate('/m/client-operations/clients/3fa85f64-5717-4562-b3fc-2c963f66afa6'),
    '/m/client-operations/clients/:id',
  );
});

test('frontend piggyback payload is allowlisted and has no secrets', () => {
  const encoded = encodeFePerfHeader({
    operation_key: 'co.registry.read',
    fe_action_to_send_ms: 12,
    fe_api_wait_ms: 400,
    fe_apply_ms: 8,
    fe_render_ms: 16,
    fe_ready_ms: 436,
    fe_requests: 1,
    fe_cancelled: 0,
    fe_duplicate: 0,
    fe_long_tasks: 0,
    correlation_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  });
  assert.doesNotMatch(encoded, /password|token|authorization|@/);
  assert.equal(classifyFrontendOperation('GET', '/m/client-operations/registry'), 'co.registry.read');
});
