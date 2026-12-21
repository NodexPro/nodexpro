/**
 * Isolated apply of 282+283 and concurrent proofs. Never production.
 *
 *   NODEXPRO_SQL_IT=1
 *   NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/postgres
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  copyRepoMigrationToCanonicalIfAbsent,
  resolveCanonicalZentaxMigrationsDir,
} from './canonical-zentax-migrations.lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const adminUrl = process.env.NODEXPRO_SQL_IT_URL ?? '';
const dbName = 'nodexpro_resilience_282_283';
const templateCandidates = ['nodexpro_resilience_00c_full', 'nodexpro_resilience_00c'];
const zentaxDir = resolveCanonicalZentaxMigrationsDir() ?? '';
const migDir = join(root, 'supabase', 'migrations');

function refuseProduction(value) {
  const lower = value.toLowerCase();
  if (lower.includes('ttysmceteiknzputejvc') || lower.includes('supabase.co') || lower.includes('render.com')) {
    throw new Error('refusing production-like database URL');
  }
  if (!/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error('isolated 282/283 requires localhost Postgres');
  }
}

function dbUrl(name) {
  return adminUrl.replace(/\/[^/]+(\?.*)?$/, `/${name}$1`);
}

const report = {
  generated_at: new Date().toISOString(),
  ran: false,
  production_sql: false,
  zentax_dir: zentaxDir,
  zentax_copied: [],
  zentax_copy_blocked: [],
  applied: [],
  concurrent: {},
  first_failure: null,
};

if (process.env.NODEXPRO_SQL_IT !== '1' || !adminUrl) {
  report.reason = 'NODEXPRO_SQL_IT=1 and isolated NODEXPRO_SQL_IT_URL required';
  writeReport(report);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

refuseProduction(adminUrl);

for (const name of [
  '282_accounting_invoice_payment_financial_version.sql',
  '283_delivery_attempts_pending_unique.sql',
  '284_drop_legacy_income_payment_rpc.sql',
]) {
  try {
    const action = copyRepoMigrationToCanonicalIfAbsent(migDir, zentaxDir, name);
    report.zentax_copied.push({ name, action });
  } catch (error) {
    report.zentax_copy_blocked.push({ name, error: error instanceof Error ? error.message : String(error) });
  }
}

const sql282 = readFileSync(join(migDir, '282_accounting_invoice_payment_financial_version.sql'), 'utf8');
const sql283 = readFileSync(join(migDir, '283_delivery_attempts_pending_unique.sql'), 'utf8');
const sql284 = readFileSync(join(migDir, '284_drop_legacy_income_payment_rpc.sql'), 'utf8');

const admin = new Client({ connectionString: adminUrl });
await admin.connect();
let template = null;
try {
  const dbs = await admin.query(
    `select datname from pg_database where datname = any($1::text[])`,
    [templateCandidates],
  );
  const names = new Set(dbs.rows.map((row) => String(row.datname)));
  template = templateCandidates.find((name) => names.has(name)) ?? null;
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [dbName],
  );
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  if (template) {
    await admin.query(`CREATE DATABASE ${dbName} TEMPLATE ${template}`);
    report.template = template;
  } else {
    await admin.query(`CREATE DATABASE ${dbName}`);
    report.template = null;
    report.reason_note = 'no 00c template; applying 282/283 on empty DB will fail if prerequisites missing';
  }
} finally {
  await admin.end();
}

const url = dbUrl(dbName);
refuseProduction(url);
const client = new Client({ connectionString: url });
await client.connect();

try {
  if (!template) {
    throw new Error('isolated 00c template database not found; cannot apply 282/283 without 145/148/154');
  }
  const seed = await seedMinimalTenant(client);
  report.seed = { org_a: seed.orgA, org_b: seed.orgB };

  const pendingDupes = await client.query(`
    select count(*)::int as groups
    from (
      select 1
      from public.delivery_attempts
      where result = 'pending'
      group by organization_id, source_module, source_entity_type, source_entity_id, channel
      having count(*) > 1
    ) d
  `);
  report.pending_duplicate_groups_readonly = pendingDupes.rows[0].groups;

  await client.query(sql282);
  report.applied.push('282_accounting_invoice_payment_financial_version.sql');

  const versionsAfter282 = await client.query(
    `select count(*)::int as n from accounting_invoice_payment_state where organization_id = $1`,
    [seed.orgA],
  );
  report.existing_invoice_init_after_282 = {
    invoices: seed.issuedInvoiceCount,
    versions: versionsAfter282.rows[0].n,
  };

  await client.query(sql283);
  report.applied.push('283_delivery_attempts_pending_unique.sql');

  report.concurrent = await runProofs(client, url, seed);

  await client.query(sql284);
  report.applied.push('284_drop_legacy_income_payment_rpc.sql');
  const after284 = await client.query(`
    select p.proname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'accounting_base_record_and_allocate_income_payment',
        'accounting_base_reverse_income_payment_allocation'
      )
    order by p.proname, args
  `);
  report.legacy_after_284 = {
    signatures: after284.rows,
    allocate_13_gone: !after284.rows.some(
      (row) =>
        row.proname === 'accounting_base_record_and_allocate_income_payment' &&
        String(row.args).split(',').length === 13,
    ),
    reverse_4_gone: !after284.rows.some(
      (row) =>
        row.proname === 'accounting_base_reverse_income_payment_allocation' &&
        String(row.args).split(',').length === 4,
    ),
  };
  report.ran = true;
} catch (error) {
  report.first_failure = error instanceof Error ? error.message : String(error);
  report.ran = true;
} finally {
  await client.end();
}

writeReport(report);
console.log(JSON.stringify(report, null, 2));
if (report.first_failure) process.exit(1);

function writeReport(value) {
  const outDir = join(root, 'docs', 'resilience');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, '282-283-isolated-apply.json'), JSON.stringify(value, null, 2));
}

async function scalar(db, sql, params = []) {
  const result = await db.query(sql, params);
  return result.rows[0] ? Object.values(result.rows[0])[0] : null;
}

async function seedMinimalTenant(db) {
  const orgA = await scalar(
    db,
    `insert into public.organizations (name, country_code) values ('282-IT Office A', 'IL') returning id`,
  );
  const orgB = await scalar(
    db,
    `insert into public.organizations (name, country_code) values ('282-IT Office B', 'IL') returning id`,
  );
  const userId = await scalar(
    db,
    `insert into public.users (email, full_name, status)
     values ('282-it@example.test', '282 IT', 'active') returning id`,
  );
  const clientId = await scalar(
    db,
    `insert into public.clients (organization_id, display_name, created_by, status)
     values ($1, '282 Client', $2, 'active') returning id`,
    [orgA, userId],
  );
  const issuerId = await scalar(
    db,
    `insert into public.income_issuer_profiles (organization_id, display_name, country_code, default_currency, default_language)
     values ($1, '282 Issuer', 'IL', 'ILS', 'he') returning id`,
    [orgA],
  );
  const invoiceId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','282-IT-SEED', current_date, 'ILS', 'he',
       jsonb_build_object('grand_total_reference', 1000)
     ) returning id`,
    [orgA, issuerId, userId],
  );
  const payDocId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','282-IT-PAY', current_date, 'ILS', 'he',
       jsonb_build_object('grand_total_reference', 1000)
     ) returning id`,
    [orgA, issuerId, userId],
  );
  const raceDocId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','282-IT-RACE', current_date, 'ILS', 'he',
       jsonb_build_object('grand_total_reference', 1000)
     ) returning id`,
    [orgA, issuerId, userId],
  );
  const creditReplayDocId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','282-IT-CREDIT-REPLAY', current_date, 'ILS', 'he',
       jsonb_build_object('grand_total_reference', 1000)
     ) returning id`,
    [orgA, issuerId, userId],
  );
  const reverseReplayDocId = await scalar(
    db,
    `insert into public.income_documents (
       organization_id, issuer_business_id, actor_user_id, acting_mode,
       document_type, document_status, document_number, issue_date, currency,
       language, totals_snapshot_json
     ) values (
       $1,$2,$3,'self','tax_invoice','issued','282-IT-REV-REPLAY', current_date, 'ILS', 'he',
       jsonb_build_object('grand_total_reference', 1000)
     ) returning id`,
    [orgA, issuerId, userId],
  );
  const issuedInvoiceCount = Number(
    await scalar(
      db,
      `select count(*)::int from income_documents
        where organization_id = $1 and document_status = 'issued' and document_type = 'tax_invoice'`,
      [orgA],
    ),
  );
  return {
    orgA,
    orgB,
    userId,
    clientId,
    issuerId,
    invoiceId,
    payDocId,
    raceDocId,
    creditReplayDocId,
    reverseReplayDocId,
    issuedInvoiceCount,
    pendingSource: (await db.query(`select gen_random_uuid() as id`)).rows[0].id,
  };
}

async function insertPendingDuplicates(db, seed) {
  const a = await db.query(
    `insert into public.delivery_attempts (
       organization_id, represented_client_id, source_module, source_entity_type, source_entity_id,
       channel, result, sender_snapshot_json, message_snapshot_json, idempotency_key
     ) values ($1,$2,'income','income_document',$3,'email','pending',
       jsonb_build_object('kind','oldest'), jsonb_build_object('subject','keep'), $4)
     returning id, idempotency_key, result, sender_snapshot_json, message_snapshot_json`,
    [seed.orgA, seed.clientId, seed.pendingSource, `pend-keep-${seed.pendingSource}`],
  );
  const b = await db.query(
    `insert into public.delivery_attempts (
       organization_id, represented_client_id, source_module, source_entity_type, source_entity_id,
       channel, result, sender_snapshot_json, message_snapshot_json, idempotency_key
     ) values ($1,$2,'income','income_document',$3,'email','pending',
       jsonb_build_object('kind','extra'), jsonb_build_object('subject','retain'), $4)
     returning id, idempotency_key, result, sender_snapshot_json, message_snapshot_json`,
    [seed.orgA, seed.clientId, seed.pendingSource, `pend-extra-${seed.pendingSource}`],
  );
  return {
    count: 2,
    oldest_id: a.rows[0].id,
    extra_id: b.rows[0].id,
    oldest_key: a.rows[0].idempotency_key,
    extra_key: b.rows[0].idempotency_key,
    snapshots_preserved_before: true,
  };
}

async function inspectPendingDuplicates(db, seed) {
  const rows = await db.query(
    `select id, result, failure_reason, idempotency_key, sender_snapshot_json, message_snapshot_json, sent_at
       from public.delivery_attempts
      where organization_id = $1 and source_entity_id = $2
      order by created_at, id`,
    [seed.orgA, seed.pendingSource],
  );
  const pending = rows.rows.filter((row) => row.result === 'pending');
  const failed = rows.rows.filter((row) => row.result === 'failed');
  return {
    row_count: rows.rows.length,
    deleted: rows.rows.length !== 2,
    pending_ids: pending.map((row) => row.id),
    failed: failed.map((row) => ({
      id: row.id,
      failure_reason: row.failure_reason,
      idempotency_key: row.idempotency_key,
      sender_snapshot_json: row.sender_snapshot_json,
      message_snapshot_json: row.message_snapshot_json,
    })),
    history_retained:
      rows.rows.length === 2 &&
      pending.length === 1 &&
      failed.length === 1 &&
      failed[0].failure_reason === 'DELIVERY_PENDING_UNIQUE_CONFLICT' &&
      Boolean(failed[0].idempotency_key) &&
      failed[0].sender_snapshot_json?.kind === 'extra',
  };
}

async function runProofs(db, isolatedUrl, seed) {
  const out = {};
  const oldAlloc = await db.query(`
    select pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'accounting_base_record_and_allocate_income_payment'
  `);
  out.allocate_signatures = oldAlloc.rows.map((r) => r.args);
  out.old_13_arg_allocate_kept = oldAlloc.rows.some(
    (r) => String(r.args).split(',').length === 13,
  );
  out.new_15_arg_allocate_present = oldAlloc.rows.some(
    (r) => String(r.args).split(',').length === 15,
  );

  const reverseSigs = await db.query(`
    select pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'accounting_base_reverse_income_payment_allocation'
  `);
  out.reverse_signatures = reverseSigs.rows.map((r) => r.args);
  out.old_4_arg_reverse_kept = reverseSigs.rows.some(
    (r) => String(r.args).split(',').length === 4,
  );
  out.new_5_arg_reverse_present = reverseSigs.rows.some(
    (r) => String(r.args).split(',').length === 5,
  );

  const grants = await db.query(`
    select grantee, privilege_type
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name = 'accounting_invoice_payment_state'
    order by grantee, privilege_type
  `);
  out.table_grants = grants.rows;
  out.anon_select = await scalar(
    db,
    `select has_table_privilege('anon', 'public.accounting_invoice_payment_state', 'SELECT')`,
  );
  out.authenticated_select = await scalar(
    db,
    `select has_table_privilege('authenticated', 'public.accounting_invoice_payment_state', 'SELECT')`,
  );
  out.service_role_insert = await scalar(
    db,
    `select has_table_privilege('service_role', 'public.accounting_invoice_payment_state', 'INSERT')`,
  );
  out.service_role_bypassrls = await scalar(
    db,
    `select rolbypassrls from pg_roles where rolname = 'service_role'`,
  );

  const rls = await db.query(`
    select c.relrowsecurity, c.relforcerowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'accounting_invoice_payment_state'
  `);
  out.force_rls = rls.rows[0] ?? null;

  const policies = await db.query(`
    select policyname, cmd, roles
    from pg_policies
    where schemaname = 'public' and tablename = 'accounting_invoice_payment_state'
  `);
  out.rls_policies = policies.rows;

  const paySql = `select public.accounting_base_record_and_allocate_income_payment(
    $1::uuid,$2::uuid,$3::uuid,null, current_date, 'bank_transfer', $4::numeric, 'ILS',
    null, null, $5::text, $6::uuid, 1000::numeric, $7::int, $8::boolean
  ) as r`;

  const first = await db.query(paySql, [
    seed.orgA,
    seed.payDocId,
    seed.issuerId,
    100,
    'k-concurrent-a',
    seed.userId,
    1,
    false,
  ]);
  out.first_allocate = first.rows[0].r;

  let secondErr = null;
  try {
    await db.query(paySql, [
      seed.orgA,
      seed.payDocId,
      seed.issuerId,
      100,
      'k-concurrent-b',
      seed.userId,
      1,
      false,
    ]);
  } catch (error) {
    secondErr = error instanceof Error ? error.message : String(error);
  }
  out.stale_version_second = secondErr;

  const replay = await db.query(paySql, [
    seed.orgA,
    seed.payDocId,
    seed.issuerId,
    100,
    'k-concurrent-a',
    seed.userId,
    1,
    false,
  ]);
  out.same_key_replay = replay.rows[0].r;

  let payloadErr = null;
  try {
    await db.query(paySql, [
      seed.orgA,
      seed.payDocId,
      seed.issuerId,
      200,
      'k-concurrent-a',
      seed.userId,
      1,
      false,
    ]);
  } catch (error) {
    payloadErr = error instanceof Error ? error.message : String(error);
  }
  out.payload_mismatch = payloadErr;

  let noteErr = null;
  try {
    await db.query(
      `select public.accounting_base_record_and_allocate_income_payment(
        $1::uuid,$2::uuid,$3::uuid,null, current_date, 'bank_transfer', $4::numeric, 'ILS',
        null, 'changed-note', $5::text, $6::uuid, 1000::numeric, $7::int, $8::boolean
      ) as r`,
      [seed.orgA, seed.payDocId, seed.issuerId, 100, 'k-concurrent-a', seed.userId, 1, false],
    );
  } catch (error) {
    noteErr = error instanceof Error ? error.message : String(error);
  }
  out.replay_note_mismatch = noteErr;

  let lockCross = null;
  try {
    await db.query(
      `select public.accounting_base_lock_invoice_payment_state($1::uuid,$2::uuid) as v`,
      [seed.orgB, seed.payDocId],
    );
  } catch (error) {
    lockCross = error instanceof Error ? error.message : String(error);
  }
  out.lock_cross_org = lockCross;

  const orgIndex = await db.query(`
    select indexname from pg_indexes
    where schemaname = 'public' and indexname = 'idx_accounting_invoice_payment_state_org'
  `);
  out.redundant_org_index = orgIndex.rows.length;

  const legacySql = `select public.accounting_base_record_and_allocate_income_payment(
    $1::uuid,$2::uuid,$3::uuid,null, current_date, 'bank_transfer', $4::numeric, 'ILS',
    null, null, $5::text, $6::uuid, 1000::numeric
  ) as r`;
  const legacyFirst = await db.query(legacySql, [
    seed.orgA,
    seed.invoiceId,
    seed.issuerId,
    100,
    'k-legacy-a',
    seed.userId,
  ]);
  out.legacy_13_arg_first = legacyFirst.rows[0].r;
  const legacySecond = await db.query(legacySql, [
    seed.orgA,
    seed.invoiceId,
    seed.issuerId,
    50,
    'k-legacy-b',
    seed.userId,
  ]);
  out.legacy_13_arg_additional_without_client_confirm = legacySecond.rows[0].r;

  const v2 = Number(out.first_allocate.financial_version);
  let confirmErr = null;
  try {
    await db.query(paySql, [
      seed.orgA,
      seed.payDocId,
      seed.issuerId,
      50,
      'k-extra',
      seed.userId,
      v2,
      false,
    ]);
  } catch (error) {
    confirmErr = error instanceof Error ? error.message : String(error);
  }
  out.additional_without_confirm = confirmErr;

  const extra = await db.query(paySql, [
    seed.orgA,
    seed.payDocId,
    seed.issuerId,
    50,
    'k-extra',
    seed.userId,
    v2,
    true,
  ]);
  out.additional_with_confirm = extra.rows[0].r;

  const allocId = String(out.first_allocate.allocation_id);
  const v3 = Number(out.additional_with_confirm.financial_version);
  const reversed = await db.query(
    `select public.accounting_base_reverse_income_payment_allocation($1::uuid,$2::uuid,$3::uuid,'test reverse',$4::int) as r`,
    [seed.orgA, allocId, seed.userId, v3],
  );
  out.reverse = reversed.rows[0].r;

  const cross = await db.query(
    `select count(*)::int as n from accounting_invoice_payment_state
      where organization_id = $1 and income_document_id = $2`,
    [seed.orgB, seed.payDocId],
  );
  out.cross_org_state_rows = cross.rows[0].n;

  const source = (await db.query(`select gen_random_uuid() as id`)).rows[0].id;
  const pendingA = await db.query(
    `insert into delivery_attempts (
      organization_id, represented_client_id, source_module, source_entity_type, source_entity_id,
      channel, result, sender_snapshot_json, message_snapshot_json, idempotency_key
    ) values ($1,$2,'income','income_document',$3,'email','pending','{}'::jsonb,'{}'::jsonb,$4)
    returning id`,
    [seed.orgA, seed.clientId, source, `pend-a-${source}`],
  );
  let pendingBErr = null;
  try {
    await db.query(
      `insert into delivery_attempts (
        organization_id, represented_client_id, source_module, source_entity_type, source_entity_id,
        channel, result, sender_snapshot_json, message_snapshot_json, idempotency_key
      ) values ($1,$2,'income','income_document',$3,'email','pending','{}'::jsonb,'{}'::jsonb,$4)`,
      [seed.orgA, seed.clientId, source, `pend-b-${source}`],
    );
  } catch (error) {
    pendingBErr = error instanceof Error ? error.message : String(error);
  }
  const remaining = await db.query(
    `select result, failure_reason, id from delivery_attempts
     where organization_id = $1 and source_entity_id = $2 order by created_at, id`,
    [seed.orgA, source],
  );
  out.pending_unique = {
    first_id: pendingA.rows[0].id,
    second_error: pendingBErr,
    rows: remaining.rows,
  };

  await db.query(
    `update delivery_attempts set result = 'sent' where id = $1 and organization_id = $2 and result = 'pending'`,
    [pendingA.rows[0].id, seed.orgA],
  );
  const afterSent = await db.query(
    `insert into delivery_attempts (
      organization_id, represented_client_id, source_module, source_entity_type, source_entity_id,
      channel, result, sender_snapshot_json, message_snapshot_json, idempotency_key
    ) values ($1,$2,'income','income_document',$3,'email','pending','{}'::jsonb,'{}'::jsonb,$4)
    returning id, result`,
    [seed.orgA, seed.clientId, source, `pend-after-sent-${source}`],
  );
  out.sent_then_second_insert = {
    first_result: 'sent',
    second_id: afterSent.rows[0].id,
    second_result: afterSent.rows[0].result,
  };

  const idx = await db.query(`
    select indexdef from pg_indexes
    where schemaname = 'public' and indexname = 'uq_delivery_attempts_pending_source_channel'
  `);
  out.pending_index = idx.rows[0]?.indexdef ?? null;

  const rpcGrant = await db.query(`
    select grantee, privilege_type
    from information_schema.routine_privileges
    where routine_schema = 'public'
      and routine_name = 'accounting_base_record_and_allocate_income_payment'
  `);
  out.rpc_grants = rpcGrant.rows.filter((row) =>
    ['anon', 'authenticated', 'service_role', 'PUBLIC', 'public'].includes(String(row.grantee)),
  );

  out.two_connection_allocate = await raceAllocate(isolatedUrl, seed, paySql);
  out.two_connection_pending = await racePendingInsert(isolatedUrl, seed);

  const versionBeforeCredit = await scalar(
    db,
    `select financial_version from accounting_invoice_payment_state
      where organization_id = $1 and income_document_id = $2`,
    [seed.orgA, seed.payDocId],
  );
  const bumped = await db.query(
    `select public.accounting_base_bump_invoice_payment_version($1::uuid,$2::uuid) as v`,
    [seed.orgA, seed.payDocId],
  );
  let staleAfterCredit = null;
  try {
    await db.query(paySql, [
      seed.orgA,
      seed.payDocId,
      seed.issuerId,
      10,
      'k-after-credit',
      seed.userId,
      Number(versionBeforeCredit),
      true,
    ]);
  } catch (error) {
    staleAfterCredit = error instanceof Error ? error.message : String(error);
  }
  out.credit_collectible_version = {
    before: Number(versionBeforeCredit),
    after: Number(bumped.rows[0].v),
    stale_form: staleAfterCredit,
  };

  const creditPay = await db.query(paySql, [
    seed.orgA,
    seed.creditReplayDocId,
    seed.issuerId,
    100,
    'k-credit-replay',
    seed.userId,
    1,
    false,
  ]);
  const creditDraftId = await scalar(
    db,
    `insert into public.income_document_drafts (
       organization_id, issuer_business_id, actor_user_id, acting_mode, document_type, status
     ) values ($1,$2,$3,'self','credit_tax_invoice','draft') returning id`,
    [seed.orgA, seed.issuerId, seed.userId],
  );
  const creditLinkId = await scalar(
    db,
    `insert into public.income_document_credit_links (
       organization_id, issuer_business_id, source_invoice_id, credit_draft_id,
       credit_mode, reason_key, status, credited_amount_reference, idempotency_key
     ) values ($1,$2,$3,$4,'full','billing_error','draft', null, $5) returning id`,
    [seed.orgA, seed.issuerId, seed.creditReplayDocId, creditDraftId, `credit-link-${seed.creditReplayDocId}`],
  );
  await db.query(
    `update public.income_document_credit_links
        set status = 'issued', credited_amount_reference = 1000
      where organization_id = $1 and id = $2`,
    [seed.orgA, creditLinkId],
  );
  const creditReplay = await db.query(paySql, [
    seed.orgA,
    seed.creditReplayDocId,
    seed.issuerId,
    100,
    'k-credit-replay',
    seed.userId,
    1,
    false,
  ]);
  let creditNewKeyErr = null;
  try {
    await db.query(paySql, [
      seed.orgA,
      seed.creditReplayDocId,
      seed.issuerId,
      10,
      'k-credit-new-after-full',
      seed.userId,
      1,
      true,
    ]);
  } catch (error) {
    creditNewKeyErr = error instanceof Error ? error.message : String(error);
  }
  const creditPaymentRows = await scalar(
    db,
    `select count(*)::int from accounting_payments
      where organization_id = $1 and idempotency_key = 'k-credit-replay'`,
    [seed.orgA],
  );
  out.replay_after_full_credit = {
    first: creditPay.rows[0].r,
    replay: creditReplay.rows[0].r,
    payment_rows: Number(creditPaymentRows),
    new_key_after_full_credit: creditNewKeyErr,
  };

  const reversePay = await db.query(paySql, [
    seed.orgA,
    seed.reverseReplayDocId,
    seed.issuerId,
    100,
    'k-rev-replay',
    seed.userId,
    1,
    false,
  ]);
  const reverseAllocId = String(reversePay.rows[0].r.allocation_id);
  const reverseVersion = Number(reversePay.rows[0].r.financial_version);
  await db.query(
    `select public.accounting_base_reverse_income_payment_allocation($1::uuid,$2::uuid,$3::uuid,'test reverse replay',$4::int) as r`,
    [seed.orgA, reverseAllocId, seed.userId, reverseVersion],
  );
  const paymentCountBefore = Number(
    await scalar(
      db,
      `select count(*)::int from accounting_payments
        where organization_id = $1 and idempotency_key = 'k-rev-replay'`,
      [seed.orgA],
    ),
  );
  let reverseReplayErr = null;
  let reverseReplayResult = null;
  try {
    const reverseReplay = await db.query(paySql, [
      seed.orgA,
      seed.reverseReplayDocId,
      seed.issuerId,
      100,
      'k-rev-replay',
      seed.userId,
      1,
      false,
    ]);
    reverseReplayResult = reverseReplay.rows[0].r;
  } catch (error) {
    reverseReplayErr = error instanceof Error ? error.message : String(error);
  }
  const paymentCountAfter = Number(
    await scalar(
      db,
      `select count(*)::int from accounting_payments
        where organization_id = $1 and idempotency_key = 'k-rev-replay'`,
      [seed.orgA],
    ),
  );
  const postedAfterReverse = Number(
    await scalar(
      db,
      `select count(*)::int from accounting_payment_allocations a
        join accounting_payments p on p.id = a.payment_id and p.organization_id = a.organization_id
       where a.organization_id = $1
         and p.idempotency_key = 'k-rev-replay'
         and a.source_entity_id = $2
         and a.status = 'posted'
         and a.reversal_of_allocation_id is null`,
      [seed.orgA, seed.reverseReplayDocId],
    ),
  );
  out.replay_after_reversal = {
    first: reversePay.rows[0].r,
    replay: reverseReplayResult,
    error: reverseReplayErr,
    payment_rows_before: paymentCountBefore,
    payment_rows_after: paymentCountAfter,
    posted_original_allocations: postedAfterReverse,
  };

  if (out.replay_after_full_credit.replay?.replay !== true) {
    throw new Error('same-key replay after full credit must return replay=true');
  }
  if (String(out.replay_after_full_credit.replay?.payment_id) !== String(out.replay_after_full_credit.first?.payment_id)) {
    throw new Error('same-key replay after full credit must return the original payment_id');
  }
  if (out.replay_after_full_credit.payment_rows !== 1) {
    throw new Error('same-key replay after full credit must not insert a second payment');
  }
  if (!String(out.replay_after_full_credit.new_key_after_full_credit || '').includes('original_amount must be a positive number')) {
    throw new Error('new payment after full credit must still be blocked by collectible amount');
  }
  if (out.replay_after_reversal.replay) {
    throw new Error('allocate replay after reversal must not return a posted payment');
  }
  if (!String(out.replay_after_reversal.error || '').includes('PAYMENT_ALLOCATION_REVERSED')) {
    throw new Error('allocate replay after reversal must raise PAYMENT_ALLOCATION_REVERSED');
  }
  if (out.replay_after_reversal.payment_rows_before !== 1 || out.replay_after_reversal.payment_rows_after !== 1) {
    throw new Error('allocate replay after reversal must not create a new payment');
  }
  if (out.replay_after_reversal.posted_original_allocations !== 0) {
    throw new Error('reversed allocation must not remain posted');
  }
  return out;
}

async function raceAllocate(isolatedUrl, seed, paySql) {
  const a = new Client({ connectionString: isolatedUrl });
  const b = new Client({ connectionString: isolatedUrl });
  await a.connect();
  await b.connect();
  try {
    const [left, right] = await Promise.allSettled([
      a.query(paySql, [
        seed.orgA,
        seed.raceDocId,
        seed.issuerId,
        100,
        'k-race-a',
        seed.userId,
        1,
        false,
      ]),
      b.query(paySql, [
        seed.orgA,
        seed.raceDocId,
        seed.issuerId,
        80,
        'k-race-b',
        seed.userId,
        1,
        false,
      ]),
    ]);
    const payments = await a.query(
      `select count(*)::int as n from accounting_payments
        where organization_id = $1 and idempotency_key in ('k-race-a','k-race-b')`,
      [seed.orgA],
    );
    return {
      left: summarizeSettled(left),
      right: summarizeSettled(right),
      payment_rows: payments.rows[0].n,
    };
  } finally {
    await a.end();
    await b.end();
  }
}

async function racePendingInsert(isolatedUrl, seed) {
  const a = new Client({ connectionString: isolatedUrl });
  const b = new Client({ connectionString: isolatedUrl });
  await a.connect();
  await b.connect();
  const entityId = (await a.query(`select gen_random_uuid() as id`)).rows[0].id;
  try {
    const [left, right] = await Promise.allSettled([
      a.query(
        `insert into delivery_attempts (
          organization_id, represented_client_id, source_module, source_entity_type, source_entity_id,
          channel, result, sender_snapshot_json, message_snapshot_json, idempotency_key
        ) values ($1,$2,'income','income_document',$3,'email','pending','{}'::jsonb,'{}'::jsonb,$4)
        returning id`,
        [seed.orgA, seed.clientId, entityId, `race-pend-a-${entityId}`],
      ),
      b.query(
        `insert into delivery_attempts (
          organization_id, represented_client_id, source_module, source_entity_type, source_entity_id,
          channel, result, sender_snapshot_json, message_snapshot_json, idempotency_key
        ) values ($1,$2,'income','income_document',$3,'email','pending','{}'::jsonb,'{}'::jsonb,$4)
        returning id`,
        [seed.orgA, seed.clientId, entityId, `race-pend-b-${entityId}`],
      ),
    ]);
    const remaining = await a.query(
      `select count(*)::int as n, count(*) filter (where result = 'pending')::int as pending
         from delivery_attempts
        where organization_id = $1 and source_entity_id = $2`,
      [seed.orgA, entityId],
    );
    return {
      left: summarizeSettled(left),
      right: summarizeSettled(right),
      rows: remaining.rows[0],
    };
  } finally {
    await a.end();
    await b.end();
  }
}

function summarizeSettled(result) {
  if (result.status === 'fulfilled') {
    const row = result.value.rows?.[0];
    return { ok: true, r: row?.r ?? row?.id ?? true };
  }
  return { ok: false, error: result.reason instanceof Error ? result.reason.message : String(result.reason) };
}

