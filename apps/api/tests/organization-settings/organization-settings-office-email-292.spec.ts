/**
 * Migration 292: canonical office email on existing organization_settings.
 * Isolated SQL IT only against nodexpro_perf_release_b on 127.0.0.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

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
const migration292 = readFileSync(join(repoRoot, 'supabase/migrations/292_organization_settings_office_email.sql'), 'utf8');
const settingsService = readFileSync(
  join(dir, '../../src/domains/organization-settings/organization-settings.service.ts'),
  'utf8',
);
const pdfService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-annual-client-document-list.service.ts'),
  'utf8',
);
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

test('292 adds office email to organization_settings and PDF reads that column only', () => {
  assert.match(migration292, /add column if not exists email text/);
  assert.match(migration292, /display_email_on_documents boolean not null default true/);
  assert.match(migration292, /Not a user login email and not a client email/);
  assert.doesNotMatch(migration292, /create table.*organization_settings/i);
  assert.match(settingsService, /sanitizeOfficeEmail/);
  assert.match(settingsService, /display_email_on_documents/);
  assert.match(pdfService, /email, display_email_on_documents/);
  assert.match(pdfService, /officeEmail,/);
  assert.doesNotMatch(pdfService, /officeEmail:\s*null/);
  assert.doesNotMatch(pdfService, /from\('users'\)/);
  assert.doesNotMatch(pdfService, /officeEmail:\s*.*clients/);
  assert.equal(sha256(migration292).length, 64);
});

test('292 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo('292_organization_settings_office_email.sql', migration292);
});

test('292 live SQL on isolated local Postgres', { skip: !enabled }, async () => {
  const lower = url.toLowerCase();
  assert.equal(lower.includes('ttysmceteiknzputejvc'), false);
  assert.equal(lower.includes('supabase'), false);
  assert.match(url, /nodexpro_perf_release_b/);
  assert.match(url, /127\.0\.0\.1|localhost/);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const db = await client.query('select current_database() as n');
    assert.equal(db.rows[0]?.n, 'nodexpro_perf_release_b');
    await client.query(migration292);
    const cols = await client.query(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'organization_settings'
          and column_name in ('email', 'display_email_on_documents')
        order by column_name`,
    );
    assert.deepEqual(
      cols.rows.map((r) => r.column_name),
      ['display_email_on_documents', 'email'],
    );
  } finally {
    await client.end();
  }
});
