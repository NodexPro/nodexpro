/**
 * Old (263/245) vs new (271/272) Registry and Case facts on the same isolated data.
 * Requires 259–268 already applied on nodexpro_perf_release_b. Does not touch restore-drill.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('pg') as {
  Client: new (cfg: { connectionString: string }) => {
    connect(): Promise<void>;
    end(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
  };
};

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function assertIsolatedUrl(value: string): void {
  const lower = value.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false);
  assert.equal(lower.includes('nodexpro_restore_drill'), false);
  assert.match(value, /nodexpro_perf_release_b/);
  assert.match(value, /127\.0\.0\.1|localhost/);
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJson).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortJson((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function stripBag(rows: unknown, extraKeys: string[]): unknown {
  if (!Array.isArray(rows)) return rows;
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const copy = { ...(row as Record<string, unknown>) };
    for (const key of extraKeys) delete copy[key];
    return copy;
  });
}

test('Registry 263 vs 271 and Case 245 vs 245+272 on identical seed data', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const def = String(
      (
        await client.query(
          `select pg_get_functiondef(p.oid) as d
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname='public' and p.proname='client_operations_registry_facts' limit 1`,
        )
      ).rows[0]?.d ?? '',
    );
    if (def.includes('office_inactivity_periods')) {
      await client.query(
        readFileSync(
          join(repoRoot, 'supabase/migrations/263_client_operations_registry_facts_filed_period.sql'),
          'utf8',
        ),
      );
    }

    await client.query(`
      delete from public.client_operations_deduction_file_closure_periods
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`
      delete from public.client_operations_office_inactivity_periods
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`
      delete from public.organization_member_client_grants
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`
      delete from public.client_operational_notes
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`
      delete from public.client_tax_settings
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`
      delete from public.client_operational_profiles
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`
      delete from public.clients
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`
      delete from public.organization_memberships
       where organization_id in (select id from public.organizations where name like 'PERF-B-EQ %')`);
    await client.query(`delete from public.users where email like '%@perf-b-eq.example'`);
    await client.query(`delete from public.organizations where name like 'PERF-B-EQ %'`);

    const org = (
      await client.query(
        `insert into public.organizations (name, country_code) values ('PERF-B-EQ Office', 'IL') returning id`,
      )
    ).rows[0].id;
    const user = (
      await client.query(
        `insert into public.users (email, full_name, status, auth_user_id)
         values ('eq@perf-b-eq.example', 'EQ User', 'active', gen_random_uuid()) returning id`,
      )
    ).rows[0].id;
    const other = (
      await client.query(
        `insert into public.users (email, full_name, status, auth_user_id)
         values ('other@perf-b-eq.example', 'Other Office', 'active', gen_random_uuid()) returning id`,
      )
    ).rows[0].id;
    const membershipId = (
      await client.query(
        `insert into public.organization_memberships (organization_id, user_id, role_code, status)
         values ($1, $2, 'owner', 'active') returning id`,
        [org, user],
      )
    ).rows[0].id;
    await client.query(
      `insert into public.client_operational_note_types (code, label_he, sort_order)
       values ('perf_b_eq', 'EQ', 99) on conflict (code) do nothing`,
    );
    const cid = (
      await client.query(
        `insert into public.clients (organization_id, display_name, created_by, status, tax_id, is_archived)
         values ($1, 'PERF-B-EQ Client', $2, 'active', '123456789', false) returning id`,
        [org, user],
      )
    ).rows[0].id;
    await client.query(
      `insert into public.client_operational_profiles (organization_id, client_id, assigned_handler_user_id, business_type)
       values ($1, $2, $3, 'osek_murshe')`,
      [org, cid, other],
    );
    await client.query(
      `insert into public.client_tax_settings (
         organization_id, client_id, vat_type, vat_frequency, vat_due_type,
         income_tax_advance_enabled, income_tax_advance_frequency, income_tax_advance_handling,
         income_tax_deductions_enabled, income_tax_deductions_frequency, income_tax_deductions_handling,
         national_insurance_type
       ) values ($1, $2, 'yes', 'monthly', 'regular', true, 'monthly', 'office', true, 'monthly', 'office', 'yes')`,
      [org, cid],
    );
    await client.query(
      `insert into public.client_operational_notes (organization_id, client_id, type_code, body, operational_period_key)
       values ($1, $2, 'perf_b_eq', 'note-nov', '2026-11')`,
      [org, cid],
    );
    void membershipId;
    await client.query(
      `insert into public.client_operations_office_inactivity_periods (organization_id, client_id, from_period_key, to_period_key)
       values ($1, $2, '2026-01', '2026-03')`,
      [org, cid],
    );
    await client.query(
      `insert into public.client_operations_deduction_file_closure_periods
         (organization_id, client_id, file_kind, from_period_key, to_period_key)
       values ($1, $2, 'income_tax_deductions', '2026-11', null)`,
      [org, cid],
    );

    const oldRegistry = (
      await client.query(`select public.client_operations_registry_facts($1, '2026-11', '2026-11', null) as j`, [org])
    ).rows[0].j as Record<string, unknown>;
    const oldCase = (
      await client.query(`select public.client_operations_case_workspace_inline_facts($1, $2) as j`, [org, cid])
    ).rows[0].j as Record<string, unknown>;
    assert.ok(oldRegistry.clients);
    assert.ok(oldCase.client);

    await client.query(
      readFileSync(join(repoRoot, 'supabase/migrations/271_client_operations_registry_facts_perf.sql'), 'utf8'),
    );
    await client.query(
      readFileSync(join(repoRoot, 'supabase/migrations/272_client_operations_case_aux_facts.sql'), 'utf8'),
    );

    const newRegistry = (
      await client.query(`select public.client_operations_registry_facts($1, '2026-11', '2026-11', null) as j`, [org])
    ).rows[0].j as Record<string, unknown>;
    const newCase = (
      await client.query(`select public.client_operations_case_workspace_inline_facts($1, $2) as j`, [org, cid])
    ).rows[0].j as Record<string, unknown>;
    const aux = (
      await client.query(`select public.client_operations_case_aux_facts($1, $2) as j`, [org, cid])
    ).rows[0].j as Record<string, unknown>;

    const oldKeys = Object.keys(oldRegistry).sort();
    for (const key of oldKeys) {
      assert.equal(Object.prototype.hasOwnProperty.call(newRegistry, key), true, `271 dropped ${key}`);
    }
    const extraKeys = Object.keys(newRegistry).filter((k) => !oldKeys.includes(k)).sort();
    assert.deepEqual(extraKeys, ['deduction_file_closure_periods', 'office_inactivity_periods']);

    for (const key of oldKeys) {
      let oldVal = oldRegistry[key];
      let newVal = newRegistry[key];
      if (key === 'clients') newVal = stripBag(newVal, ['status', 'ended_at']);
      if (key === 'tax_settings') newVal = stripBag(newVal, ['income_tax_advance_handling']);
      if (key === 'notes') newVal = stripBag(newVal, ['type_code', 'operational_period_key']);
      assert.deepEqual(sortJson(newVal), sortJson(oldVal), `bag ${key} diverged`);
    }
    assert.equal(Array.isArray(newRegistry.office_inactivity_periods), true);
    assert.equal((newRegistry.office_inactivity_periods as unknown[]).length, 1);
    assert.equal((newRegistry.deduction_file_closure_periods as unknown[]).length, 1);
    assert.equal(Array.isArray(newRegistry.assignees), true);

    assert.deepEqual(sortJson(newCase), sortJson(oldCase), '245 Case payload changed after 271/272');
    const handler = aux.assigned_handler as { user_id: string; full_name: string | null; email: string | null };
    assert.equal(handler.user_id, other);
    assert.equal(handler.full_name, null);
    assert.equal(handler.email, null);
    const closures = aux.deduction_file_closure as Array<{ file_kind: string }>;
    assert.equal(closures[0]?.file_kind, 'income_tax_deductions');

    const oneArg = await client.query(`select * from public.document_smart_archive_claim_job(120000)`);
    assert.ok(Array.isArray(oneArg.rows));
    const claimBool = await client.query(
      `select public.document_upload_session_claim_job($1, $2, 120000, 8) as ok`,
      ['00000000-0000-0000-0000-000000000000', org],
    );
    assert.equal(claimBool.rows[0].ok, false);
  } finally {
    await client.end();
  }
});
