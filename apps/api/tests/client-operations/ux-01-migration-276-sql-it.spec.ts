/**
 * Isolated PostgreSQL integration for Release A migration 276.
 * Connects only to nodexpro_perf_release_b on 127.0.0.1. Never production.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_perf_release_b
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
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false, 'refusing production project ref');
  assert.equal(lower.includes('supabase'), false, 'refusing supabase hosts');
  assert.equal(lower.includes('nodexpro_restore_drill'), false, 'refusing restore-drill database');
  assert.match(value, /nodexpro_perf_release_b/);
  assert.match(value, /127\.0\.0\.1|localhost/);
}

async function scalar(
  client: InstanceType<typeof Client>,
  sql: string,
  params: unknown[] = [],
): Promise<unknown> {
  const res = await client.query(sql, params);
  const row = res.rows[0] ?? {};
  return Object.values(row)[0];
}

function asJson(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>;
  return {};
}

test('Release A migration 276 aggregate bag + atomic batch apply on isolated Postgres', { skip: !enabled }, async () => {
  assertIsolatedUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  const second = new Client({ connectionString: url });
  await second.connect();
  try {
    assert.equal(await scalar(client, 'select current_database()'), 'nodexpro_perf_release_b');
    await client.query(
      readFileSync(join(repoRoot, 'supabase/migrations/275_client_accounting_income_custom_fields.sql'), 'utf8'),
    );
    await client.query(
      readFileSync(
        join(repoRoot, 'supabase/migrations/276_income_custom_fields_aggregate_and_batch_apply.sql'),
        'utf8',
      ),
    );

    const authExec = await scalar(
      client,
      `select has_function_privilege('authenticated', 'public.apply_client_accounting_income_custom_field_values(uuid,uuid,uuid,jsonb)', 'EXECUTE')`,
    );
    const anonExec = await scalar(
      client,
      `select has_function_privilege('anon', 'public.apply_client_accounting_income_custom_field_values(uuid,uuid,uuid,jsonb)', 'EXECUTE')`,
    );
    const serviceExec = await scalar(
      client,
      `select has_function_privilege('service_role', 'public.apply_client_accounting_income_custom_field_values(uuid,uuid,uuid,jsonb)', 'EXECUTE')`,
    );
    assert.equal(authExec, false);
    assert.equal(anonExec, false);
    assert.equal(serviceExec, true);

    await client.query(`
      delete from public.client_accounting_income_custom_fields
       where organization_id in (select id from public.organizations where name like 'REL-A-276 %')`);
    await client.query(`
      delete from public.client_accounting_settings
       where organization_id in (select id from public.organizations where name like 'REL-A-276 %')`);
    await client.query(`
      delete from public.clients
       where organization_id in (select id from public.organizations where name like 'REL-A-276 %')`);
    await client.query(`delete from public.organizations where name like 'REL-A-276 %'`);
    await client.query(`delete from public.users where email like 'rel-a-276-%@example.test'`);

    const orgA = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('REL-A-276 Office A', 'IL') returning id`,
    );
    const orgB = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('REL-A-276 Office B', 'IL') returning id`,
    );
    const userA = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('rel-a-276-a@example.test', 'RelA 276 A', 'active', gen_random_uuid()) returning id`,
    );
    const clientA = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client A', $2, 'active') returning id`,
      [orgA, userA],
    );
    const clientB = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client B', $2, 'active') returning id`,
      [orgB, userA],
    );
    await client.query(
      `insert into public.client_accounting_settings (organization_id, client_id, has_vehicles)
       values ($1, $2, false), ($3, $4, false)`,
      [orgA, clientA, orgB, clientB],
    );

    const id1 = await scalar(
      client,
      `insert into public.client_accounting_income_custom_fields
         (organization_id, client_id, field_key, label_he, field_type, sort_order)
       values ($1, $2, 'inc_cf_one', 'שדה א', 'text', 0) returning id`,
      [orgA, clientA],
    );
    await client.query(
      `insert into public.client_accounting_income_custom_fields
         (organization_id, client_id, field_key, label_he, field_type, options_json, sort_order)
       values ($1, $2, 'inc_cf_two', 'שדה ב', 'enum_single', '["א","ב"]'::jsonb, 1)`,
      [orgA, clientA],
    );

    const facts = asJson(
      await scalar(
        client,
        `select public.client_operations_accounting_workspace_facts($1::uuid, $2::uuid)`,
        [orgA, clientA],
      ),
    );
    assert.equal(Array.isArray(facts.income_custom_fields), true);
    assert.equal((facts.income_custom_fields as unknown[]).length, 2);

    const inline = asJson(
      await scalar(
        client,
        `select public.client_operations_case_workspace_inline_facts($1::uuid, $2::uuid)`,
        [orgA, clientA],
      ),
    );
    const accountingBag = asJson(inline.accounting);
    assert.equal((accountingBag.income_custom_fields as unknown[] | undefined)?.length, 2);

    const firstApply = asJson(
      await scalar(
        client,
        `select public.apply_client_accounting_income_custom_field_values($1::uuid, $2::uuid, $3::uuid, $4::jsonb)`,
        [orgA, clientA, userA, JSON.stringify({ inc_cf_one: 'hello', inc_cf_two: 'א' })],
      ),
    );
    assert.equal(Number(firstApply.updated), 2);

    const afterFirst = await client.query(
      `select field_key, value_text, value_enum, updated_at
         from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2
        order by sort_order`,
      [orgA, clientA],
    );
    assert.equal(afterFirst.rows[0]?.value_text, 'hello');
    assert.equal(afterFirst.rows[1]?.value_enum, 'א');
    const stampOne = afterFirst.rows[0]?.updated_at;
    const stampTwo = afterFirst.rows[1]?.updated_at;

    const skipApply = asJson(
      await scalar(
        client,
        `select public.apply_client_accounting_income_custom_field_values($1::uuid, $2::uuid, $3::uuid, $4::jsonb)`,
        [orgA, clientA, userA, JSON.stringify({ inc_cf_one: 'hello', inc_cf_two: 'א' })],
      ),
    );
    assert.equal(Number(skipApply.updated), 0);
    const afterSkip = await client.query(
      `select field_key, updated_at
         from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2
        order by sort_order`,
      [orgA, clientA],
    );
    assert.equal(String(afterSkip.rows[0]?.updated_at), String(stampOne));
    assert.equal(String(afterSkip.rows[1]?.updated_at), String(stampTwo));

    await assert.rejects(
      () =>
        client.query(
          `select public.apply_client_accounting_income_custom_field_values($1::uuid, $2::uuid, $3::uuid, $4::jsonb)`,
          [orgB, clientA, userA, JSON.stringify({ inc_cf_one: 'x' })],
        ),
      /organization_id must match clients\.organization_id/,
    );

    await assert.rejects(async () => {
      await client.query('begin');
      try {
        await client.query('set local role authenticated');
        await client.query(
          `select public.apply_client_accounting_income_custom_field_values($1::uuid, $2::uuid, $3::uuid, $4::jsonb)`,
          [orgA, clientA, userA, JSON.stringify({ inc_cf_one: 'x' })],
        );
      } finally {
        await client.query('rollback');
      }
    });

    await client.query(
      `insert into public.client_accounting_income_custom_fields
         (organization_id, client_id, field_key, label_he, field_type, sort_order)
       select $1, $2, 'inc_cf_fill_' || gs::text, 'מילוי', 'text', gs + 1
         from generate_series(1, 5) gs`,
      [orgA, clientA],
    );
    const filled = await scalar(
      client,
      `select count(*)::int from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(filled), 7);

    const raced = await Promise.allSettled([
      client.query(
        `select public.apply_client_accounting_income_custom_field_values($1::uuid, $2::uuid, $3::uuid, $4::jsonb)`,
        [orgA, clientA, userA, JSON.stringify({ inc_cf_one: 'locked-save' })],
      ),
      second.query(
        `insert into public.client_accounting_income_custom_fields
           (organization_id, client_id, field_key, label_he, field_type, sort_order)
         values ($1, $2, 'inc_cf_race', 'מירוץ', 'text', 7)`,
        [orgA, clientA],
      ),
    ]);
    assert.equal(raced.filter((r) => r.status === 'fulfilled').length, 2);
    const afterRace = await scalar(
      client,
      `select count(*)::int from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(afterRace), 8);
    const saved = await scalar(
      client,
      `select value_text from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2 and field_key = 'inc_cf_one'`,
      [orgA, clientA],
    );
    assert.equal(saved, 'locked-save');
    void id1;
  } finally {
    await second.end().catch(() => undefined);
    await client.end().catch(() => undefined);
  }
});
