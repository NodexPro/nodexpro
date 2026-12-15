/**
 * Isolated PostgreSQL integration for Release A migration 277.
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

test('Release A migration 277 atomic income-block persist on isolated Postgres', { skip: !enabled }, async () => {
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
    await client.query(
      readFileSync(
        join(repoRoot, 'supabase/migrations/277_save_client_accounting_income_block_atomic.sql'),
        'utf8',
      ),
    );

    const authExec = await scalar(
      client,
      `select has_function_privilege('authenticated', 'public.save_client_accounting_income_block(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)', 'EXECUTE')`,
    );
    const anonExec = await scalar(
      client,
      `select has_function_privilege('anon', 'public.save_client_accounting_income_block(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)', 'EXECUTE')`,
    );
    const serviceExec = await scalar(
      client,
      `select has_function_privilege('service_role', 'public.save_client_accounting_income_block(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)', 'EXECUTE')`,
    );
    assert.equal(authExec, false);
    assert.equal(anonExec, false);
    assert.equal(serviceExec, true);

    await client.query(`
      delete from public.client_accounting_income_custom_fields
       where organization_id in (select id from public.organizations where name like 'REL-A-277 %')`);
    await client.query(`
      delete from public.client_accounting_income_sources
       where organization_id in (select id from public.organizations where name like 'REL-A-277 %')`);
    await client.query(`
      delete from public.client_accounting_settings
       where organization_id in (select id from public.organizations where name like 'REL-A-277 %')`);
    await client.query(`
      delete from public.clients
       where organization_id in (select id from public.organizations where name like 'REL-A-277 %')`);
    await client.query(`delete from public.organizations where name like 'REL-A-277 %'`);
    await client.query(`delete from public.users where email like 'rel-a-277-%@example.test'`);

    const orgA = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('REL-A-277 Office A', 'IL') returning id`,
    );
    const orgB = await scalar(
      client,
      `insert into public.organizations (name, country_code) values ('REL-A-277 Office B', 'IL') returning id`,
    );
    const userA = await scalar(
      client,
      `insert into public.users (email, full_name, status, auth_user_id)
       values ('rel-a-277-a@example.test', 'RelA 277 A', 'active', gen_random_uuid()) returning id`,
    );
    const clientA = await scalar(
      client,
      `insert into public.clients (organization_id, display_name, created_by, status)
       values ($1, 'Client A', $2, 'active') returning id`,
      [orgA, userA],
    );
    await client.query(
      `insert into public.client_accounting_settings (organization_id, client_id, has_vehicles, income_version)
       values ($1, $2, false, 3)`,
      [orgA, clientA],
    );
    await client.query(
      `insert into public.client_accounting_income_sources
         (organization_id, client_id, source_code, monthly_amount, sort_order)
       values ($1, $2, 'salary', 1000, 0)`,
      [orgA, clientA],
    );
    await client.query(
      `insert into public.client_accounting_income_custom_fields
         (organization_id, client_id, field_key, label_he, field_type, options_json, sort_order)
       values ($1, $2, 'inc_cf_one', 'שדה א', 'text', null, 0),
              ($1, $2, 'inc_cf_two', 'שדה ב', 'enum_single', '["א","ב"]'::jsonb, 1)`,
      [orgA, clientA],
    );

    const ok = asJson(
      await scalar(
        client,
        `select public.save_client_accounting_income_block(
           $1::uuid, $2::uuid, $3::uuid, 3,
           $4::jsonb, $5::jsonb, $6::jsonb
         )`,
        [
          orgA,
          clientA,
          userA,
          JSON.stringify([
            {
              source_code: 'business',
              monthly_amount: 2500,
              workplace_name: null,
              employment_scope: null,
              source_details: null,
              sort_order: 0,
            },
          ]),
          JSON.stringify({
            number_of_workplaces: null,
            other_income_details: null,
            additional_business_type: 'osek_patur',
            additional_business_tax_id: '123456789',
            income_management_system: 'sys',
            income_user_code: 'u1',
            income_software_open_link: null,
            income_management_notes: 'הערה',
            notes_mode: 'set',
            password_mode: 'keep',
          }),
          JSON.stringify({ inc_cf_one: 'hello', inc_cf_two: 'א' }),
        ],
      ),
    );
    assert.equal(Number(ok.income_version), 4);
    assert.equal(Number(ok.custom_fields_updated), 2);

    const sources = await client.query(
      `select source_code, monthly_amount, sort_order
         from public.client_accounting_income_sources
        where organization_id = $1 and client_id = $2
        order by sort_order`,
      [orgA, clientA],
    );
    assert.equal(sources.rows.length, 1);
    assert.equal(sources.rows[0]?.source_code, 'business');
    assert.equal(Number(sources.rows[0]?.monthly_amount), 2500);

    const settings = await client.query(
      `select income_version, income_management_notes, additional_business_type, additional_business_tax_id
         from public.client_accounting_settings
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(settings.rows[0]?.income_version), 4);
    assert.equal(settings.rows[0]?.income_management_notes, 'הערה');
    assert.equal(settings.rows[0]?.additional_business_type, 'osek_patur');

    const fields = await client.query(
      `select field_key, value_text, value_enum
         from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2
        order by sort_order`,
      [orgA, clientA],
    );
    assert.equal(fields.rows[0]?.value_text, 'hello');
    assert.equal(fields.rows[1]?.value_enum, 'א');

    await assert.rejects(
      () =>
        client.query(
          `select public.save_client_accounting_income_block(
             $1::uuid, $2::uuid, $3::uuid, 4,
             $4::jsonb, $5::jsonb, $6::jsonb
           )`,
          [
            orgA,
            clientA,
            userA,
            JSON.stringify([{ source_code: 'other', monthly_amount: 1, sort_order: 0, source_details: 'x' }]),
            JSON.stringify({ notes_mode: 'set', income_management_notes: 'should-rollback', password_mode: 'keep' }),
            JSON.stringify({ inc_cf_two: 'לא קיים' }),
          ],
        ),
      /ערך לא חוקי/,
    );

    const afterFailSources = await scalar(
      client,
      `select source_code from public.client_accounting_income_sources
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(afterFailSources, 'business');
    const afterFailSettings = await client.query(
      `select income_version, income_management_notes
         from public.client_accounting_settings
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(afterFailSettings.rows[0]?.income_version), 4);
    assert.equal(afterFailSettings.rows[0]?.income_management_notes, 'הערה');
    const afterFailField = await scalar(
      client,
      `select value_enum from public.client_accounting_income_custom_fields
        where organization_id = $1 and client_id = $2 and field_key = 'inc_cf_two'`,
      [orgA, clientA],
    );
    assert.equal(afterFailField, 'א');

    await assert.rejects(
      () =>
        client.query(
          `select public.save_client_accounting_income_block(
             $1::uuid, $2::uuid, $3::uuid, 3,
             '[]'::jsonb, '{"password_mode":"keep","notes_mode":"keep"}'::jsonb, '{}'::jsonb
           )`,
          [orgA, clientA, userA],
        ),
      /INCOME_BLOCK_VERSION_CONFLICT/,
    );

    await assert.rejects(
      () =>
        client.query(
          `select public.save_client_accounting_income_block(
             $1::uuid, $2::uuid, $3::uuid, 4,
             '[]'::jsonb, '{"password_mode":"keep","notes_mode":"keep"}'::jsonb, '{}'::jsonb
           )`,
          [orgB, clientA, userA],
        ),
      /organization_id must match clients\.organization_id/,
    );

    await assert.rejects(async () => {
      await client.query('begin');
      try {
        await client.query('set local role authenticated');
        await client.query(
          `select public.save_client_accounting_income_block(
             $1::uuid, $2::uuid, $3::uuid, 4,
             '[]'::jsonb, '{"password_mode":"keep","notes_mode":"keep"}'::jsonb, '{}'::jsonb
           )`,
          [orgA, clientA, userA],
        );
      } finally {
        await client.query('rollback');
      }
    });

    const raced = await Promise.allSettled([
      client.query(
        `select public.save_client_accounting_income_block(
           $1::uuid, $2::uuid, $3::uuid, 4,
           $4::jsonb, '{"password_mode":"keep","notes_mode":"keep"}'::jsonb, '{}'::jsonb
         )`,
        [
          orgA,
          clientA,
          userA,
          JSON.stringify([{ source_code: 'allowance', monthly_amount: 10, source_details: 'a', sort_order: 0 }]),
        ],
      ),
      second.query(
        `select public.save_client_accounting_income_block(
           $1::uuid, $2::uuid, $3::uuid, 4,
           $4::jsonb, '{"password_mode":"keep","notes_mode":"keep"}'::jsonb, '{}'::jsonb
         )`,
        [
          orgA,
          clientA,
          userA,
          JSON.stringify([{ source_code: 'other', monthly_amount: 20, source_details: 'b', sort_order: 0 }]),
        ],
      ),
    ]);
    const fulfilled = raced.filter((r) => r.status === 'fulfilled').length;
    const rejected = raced.filter((r) => r.status === 'rejected').length;
    assert.equal(fulfilled, 1);
    assert.equal(rejected, 1);
    const rejectedReason = (raced.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason as {
      message?: string;
    };
    assert.match(String(rejectedReason?.message ?? ''), /INCOME_BLOCK_VERSION_CONFLICT/);
    const versionAfterRace = await scalar(
      client,
      `select income_version from public.client_accounting_settings
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(versionAfterRace), 5);
    const sourceCount = await scalar(
      client,
      `select count(*)::int from public.client_accounting_income_sources
        where organization_id = $1 and client_id = $2`,
      [orgA, clientA],
    );
    assert.equal(Number(sourceCount), 1);
  } finally {
    await second.end().catch(() => undefined);
    await client.end().catch(() => undefined);
  }
});
