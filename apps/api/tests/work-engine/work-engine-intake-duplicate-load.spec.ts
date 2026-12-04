import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { overdueIntakeDedupKey } from '../../src/domains/income/income-work-engine-bridge.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('routine duplicate intake does not write received or duplicate-skipped audit', () => {
  const intake = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.event-intake.service.ts'), 'utf8');
  const boot = readFileSync(join(dir, '../../src/index.ts'), 'utf8');
  assert.match(intake, /WORK_EVENT_DUPLICATE_SKIPPED/);
  assert.match(intake, /if \(existing\) \{/);
  assert.doesNotMatch(
    intake,
    /if \(existing\) \{[\s\S]*WORK_EVENT_DUPLICATE_SKIPPED[\s\S]*return \{/,
  );
  assert.match(intake, /loadExistingWorkEventDedupKeys/);
  assert.match(intake, /code === '23505'/);
  assert.doesNotMatch(boot, /MODULE_LOADED/);
  assert.doesNotMatch(boot, /writeAudit/);
  assert.match(boot, /event: 'api.boot'/);
});

test('overdue scan uses one batched dedup lookup, not one SELECT per invoice', () => {
  const bridge = readFileSync(join(dir, '../../src/domains/income/income-work-engine-bridge.ts'), 'utf8');
  const sla = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.sla.service.ts'), 'utf8');
  assert.match(bridge, /loadExistingWorkEventDedupKeys/);
  assert.match(bridge, /overdueIntakeDedupKey/);
  assert.match(sla, /dueUnchanged/);
  assert.match(sla, /nextStatus !== previousStatus \|\| !dueUnchanged/);
  const docId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  assert.equal(overdueIntakeDedupKey(docId), `${docId}|income.invoice_overdue|invoice:${docId}`);
});
