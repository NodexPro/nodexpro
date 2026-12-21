import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapClientOperationsCaseAuxFactsJson } from '../../src/domains/client-operations/client-operations-case-aux-facts.pure.js';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('migration 272 is a small tenant-scoped companion bag, not a replacement for 245', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/272_client_operations_case_aux_facts.sql'),
    'utf8',
  );
  assert.match(sql, /client_operations_case_aux_facts/);
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = public/);
  assert.match(sql, /grant execute on function public\.client_operations_case_aux_facts[\s\S]*to service_role/);
  assert.match(sql, /revoke all on function public\.client_operations_case_aux_facts[\s\S]*from anon, authenticated/);
  const body = sql.slice(sql.indexOf('as $$'));
  assert.doesNotMatch(body, /audit_log/);
  assert.doesNotMatch(body, /from public\.\w*payment/i);
  assert.doesNotMatch(body, /docflow_active/);
  assert.match(body, /organization_memberships/);
});

test('272 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/272_client_operations_case_aux_facts.sql'),
    'utf8',
  );
  assertCanonicalZentaxMigrationMatchesRepo('272_client_operations_case_aux_facts.sql', sql);
});

test('case GET starts aux facts in parallel with 245; DocFlow stays orgHasActiveModule', () => {
  const src = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  assert.match(src, /loadCaseAuxFactsRpc/);
  assert.match(src, /auxFactsP/);
  assert.match(src, /loadCaseWorkspaceFactsRpc/);
  assert.match(src, /auxFacts\.deductionFileClosureByClient/);
  assert.match(src, /timed\('module_docflow', orgHasActiveModule\(orgId, 'docflow'\)\)/);
});

test('case aux mapper keeps org-scoped closure and handler bags', () => {
  const mapped = mapClientOperationsCaseAuxFactsJson({
    deduction_file_closure: [
      {
        client_id: 'c1',
        file_kind: 'income_tax_deductions',
        from_period_key: '2026-11',
        to_period_key: null,
      },
    ],
    assigned_handler: { user_id: 'u1', full_name: 'Dana', email: 'dana@example.com' },
  });
  assert.equal(mapped?.assignedHandler?.full_name, 'Dana');
  assert.equal(
    mapped?.deductionFileClosureByClient.get('c1')?.income_tax_deductions[0]?.from_period_key,
    '2026-11',
  );
});
