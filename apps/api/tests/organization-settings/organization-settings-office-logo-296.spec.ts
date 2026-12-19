/**
 * Migration 296: office logo display flags and WhatsApp on existing organization_settings.
 * Isolated SQL IT only against nodexpro_perf_release_b on 127.0.0.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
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
const migration296 = readFileSync(
  join(repoRoot, 'supabase/migrations/296_organization_office_logo_email_branding.sql'),
  'utf8',
);
const settingsService = readFileSync(
  join(dir, '../../src/domains/organization-settings/organization-settings.service.ts'),
  'utf8',
);
const settingsRoutes = readFileSync(
  join(dir, '../../src/domains/organization-settings/organization-settings.routes.ts'),
  'utf8',
);
const annualService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-annual-client-document-list.service.ts'),
  'utf8',
);
const incomeBranding = readFileSync(
  join(dir, '../../src/domains/income/income-document-branding.service.ts'),
  'utf8',
);
const url = process.env.NODEXPRO_SQL_IT_URL ?? '';
const enabled = process.env.NODEXPRO_SQL_IT === '1' && Boolean(url);

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function zentaxPath(name: string): string {
  return join(homedir(), 'OneDrive', 'שולחן העבודה', 'Zentax', 'supabase', 'migrations', name);
}

test('296 reuses organization_settings.logo_file_asset_id and does not create a second bucket', () => {
  assert.match(migration296, /display_logo_on_documents boolean not null default true/);
  assert.match(migration296, /display_logo_on_emails boolean not null default true/);
  assert.match(migration296, /whatsapp_number text/);
  assert.doesNotMatch(migration296, /create table/i);
  assert.doesNotMatch(migration296, /create bucket/i);
  assert.doesNotMatch(migration296, /add column if not exists logo_file_asset_id/i);
  assert.match(settingsService, /uploadOfficeLogo/);
  assert.match(settingsService, /removeOfficeLogo/);
  assert.match(settingsService, /sanitizeOfficeLogoBuffer/);
  assert.match(settingsService, /OFFICE_LOGO_MAX_BYTES/);
  assert.match(settingsService, /display_logo_on_documents/);
  assert.match(settingsService, /display_logo_on_emails/);
  assert.match(settingsService, /whatsapp_number/);
  assert.match(settingsRoutes, /upload_office_logo/);
  assert.match(settingsRoutes, /remove_office_logo/);
  assert.match(annualService, /loadLinkedOfficeLogoBytes/);
  assert.match(annualService, /OFFICE_LOGO_CONTENT_ID/);
  assert.doesNotMatch(annualService, /income_document_branding/);
  assert.doesNotMatch(incomeBranding, /display_logo_on_emails/);
  const zentax = zentaxPath('296_organization_office_logo_email_branding.sql');
  if (existsSync(join(homedir(), 'OneDrive', 'שולחן העבודה', 'Zentax', 'supabase', 'migrations'))) {
    assert.equal(existsSync(zentax), true, 'canonical 296 must live in the Zentax migrations folder');
    assert.equal(readFileSync(zentax, 'utf8'), migration296);
  }
  assert.equal(sha256(migration296).length, 64);
});

test('296 live SQL on isolated local Postgres', { skip: !enabled }, async () => {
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
    await client.query(migration296);
    const cols = await client.query(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'organization_settings'
          and column_name in ('display_logo_on_documents', 'display_logo_on_emails', 'whatsapp_number', 'logo_file_asset_id')
        order by column_name`,
    );
    assert.deepEqual(
      cols.rows.map((r) => r.column_name),
      ['display_logo_on_documents', 'display_logo_on_emails', 'logo_file_asset_id', 'whatsapp_number'],
    );
  } finally {
    await client.end();
  }
});
