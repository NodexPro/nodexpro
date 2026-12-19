/**
 * Stage 04 FAIL 8 — case workspace ALS must bind org+client, use run() not
 * enterWith, and must not leak facts across clients, orgs, or after a command
 * refresh completes.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  peekCaseWorkspaceFacts,
  runCaseWorkspaceFacts,
} from '../../src/domains/client-operations/client-operations-case-workspace-als.js';
import { mapPool } from '../../src/domains/client-operations/client-operations-bounded-pool.js';

test('peek requires both organizationId and clientId to match the bound store', async () => {
  const facts = { bags: ['raw'], empty: [] as string[] };
  await runCaseWorkspaceFacts('org-a', 'client-a', facts, async () => {
    assert.deepEqual(peekCaseWorkspaceFacts('org-a', 'client-a'), facts);
    assert.equal(peekCaseWorkspaceFacts('org-b', 'client-a'), null);
    assert.equal(peekCaseWorkspaceFacts('org-a', 'client-b'), null);
    assert.equal(peekCaseWorkspaceFacts('', 'client-a'), null);
    assert.equal(peekCaseWorkspaceFacts('org-a', ''), null);
    const peeked = peekCaseWorkspaceFacts<{ empty: string[] }>('org-a', 'client-a');
    assert.ok(peeked);
    assert.deepEqual(peeked.empty, []);
  });
});

test('run() restores the store so command refresh cannot leak stale facts', async () => {
  assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
  await runCaseWorkspaceFacts('org-a', 'client-a', { n: 1 }, async () => {
    assert.equal(peekCaseWorkspaceFacts<{ n: number }>('org-a', 'client-a')?.n, 1);
  });
  assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
  await runCaseWorkspaceFacts('org-a', 'client-b', { n: 2 }, async () => {
    assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
    assert.equal(peekCaseWorkspaceFacts<{ n: number }>('org-a', 'client-b')?.n, 2);
  });
  assert.equal(peekCaseWorkspaceFacts('org-a', 'client-b'), null);
});

test('nested run isolates another client and restores the outer identity', async () => {
  await runCaseWorkspaceFacts('org-a', 'client-a', { n: 1 }, async () => {
    await runCaseWorkspaceFacts('org-a', 'client-b', { n: 2 }, async () => {
      assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
      assert.equal(peekCaseWorkspaceFacts<{ n: number }>('org-a', 'client-b')?.n, 2);
    });
    assert.equal(peekCaseWorkspaceFacts<{ n: number }>('org-a', 'client-a')?.n, 1);
    assert.equal(peekCaseWorkspaceFacts('org-a', 'client-b'), null);
  });
  assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
});

test('empty organizationId or clientId does not bind facts', async () => {
  await runCaseWorkspaceFacts('', 'client-a', { n: 1 }, async () => {
    assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
  });
  await runCaseWorkspaceFacts('org-a', '  ', { n: 1 }, async () => {
    assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
  });
});

test('concurrent runs for different orgs/clients/users never mix facts', async () => {
  const seen = await Promise.all([
    runCaseWorkspaceFacts('org-a', 'client-a', { n: 'aa' }, async () => {
      await new Promise((r) => setTimeout(r, 20));
      return peekCaseWorkspaceFacts<{ n: string }>('org-a', 'client-a')?.n ?? null;
    }),
    runCaseWorkspaceFacts('org-b', 'client-b', { n: 'bb' }, async () => {
      await new Promise((r) => setTimeout(r, 20));
      return peekCaseWorkspaceFacts<{ n: string }>('org-b', 'client-b')?.n ?? null;
    }),
    runCaseWorkspaceFacts('org-a', 'client-c', { n: 'ac' }, async () => {
      await new Promise((r) => setTimeout(r, 20));
      return peekCaseWorkspaceFacts<{ n: string }>('org-a', 'client-c')?.n ?? null;
    }),
  ]);
  assert.deepEqual(seen, ['aa', 'bb', 'ac']);
  assert.equal(peekCaseWorkspaceFacts('org-a', 'client-a'), null);
});

test('fallback pool never exceeds concurrency 3', async () => {
  let inflight = 0;
  let max = 0;
  const out = await mapPool([1, 2, 3, 4, 5, 6, 7, 8, 9], 3, async (item) => {
    inflight += 1;
    max = Math.max(max, inflight);
    await new Promise((resolve) => setTimeout(resolve, 15));
    inflight -= 1;
    return item * 10;
  });
  assert.equal(max, 3);
  assert.deepEqual(out, [10, 20, 30, 40, 50, 60, 70, 80, 90]);
});
