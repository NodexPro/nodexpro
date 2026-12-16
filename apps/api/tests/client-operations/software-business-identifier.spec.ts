/**
 * Production BUG-017: independent migration 279 for מזהה עסק.
 * Must not depend on 09A / migration 278 / Secure Login Assistant.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migration279 = readFileSync(
  join(repoRoot, 'supabase/migrations/279_software_business_identifier.sql'),
  'utf8',
);
const accounting = readFileSync(
  join(dir, '../../src/domains/client-operations/client-accounting-tab.service.ts'),
  'utf8',
);
const webAccounting = readFileSync(
  join(dir, '../../../web/src/components/ClientAccountingSettingsTab.tsx'),
  'utf8',
);

test('migration 279 is independent of 09A and 278 and persists opaque מזהה עסק', () => {
  assert.doesNotMatch(migration279, /09A|Secure Login Assistant|secure_login_assistant|278_/i);
  assert.match(migration279, /income_software_business_identifier/);
  assert.match(migration279, /expense_software_business_identifier/);
  assert.match(migration279, /char_length\(income_software_business_identifier\) <= 200/);
  assert.match(migration279, /save_client_accounting_income_block/);
  assert.match(migration279, /from anon, authenticated/);
  assert.doesNotMatch(migration279, /grant execute[\s\S]{0,120}to authenticated/);
  assert.doesNotMatch(migration279, /office.?vault/i);
  assert.doesNotMatch(migration279, /income_software_business_identifier\s*=\s*.*tax_id/);
  assert.match(accounting, /sanitizeSoftwareBusinessIdentifier/);
  assert.match(accounting, /income_software_business_identifier/);
  assert.match(accounting, /expense_software_business_identifier/);
  assert.doesNotMatch(accounting, /income_software_business_identifier:\s*toStrOrNull\(body\.tax_id\)/);
  assert.match(migration279, /v_settings \? 'income_software_business_identifier'/);
  assert.match(migration279, /else s\.income_software_business_identifier/);
  assert.match(accounting, /hasOwnProperty\.call\(body, 'income_software_business_identifier'\)/);
  assert.match(accounting, /hasOwnProperty\.call\([\s\S]{0,80}'expense_software_business_identifier'/);
  const migration277 = readFileSync(
    join(repoRoot, 'supabase/migrations/277_save_client_accounting_income_block_atomic.sql'),
    'utf8',
  );
  assert.doesNotMatch(migration277, /income_software_business_identifier/);
  assert.doesNotMatch(webAccounting, /enterSoftwareWithAssistant|slaHandshake|secure-login-assistant/i);
  const zentaxDir = join(homedir(), 'OneDrive', 'שולחן העבודה', 'Zentax', 'supabase', 'migrations');
  if (existsSync(zentaxDir)) {
    const zentax279 = join(zentaxDir, '279_software_business_identifier.sql');
    assert.equal(existsSync(zentax279), true, 'canonical 279 must live in the Zentax migrations folder');
    assert.equal(readFileSync(zentax279, 'utf8'), migration279);
  }
});

test('income extra custom fields stay in the save payload even when hidden from the editor', () => {
  assert.match(webAccounting, /!f\.key\.startsWith\('inc_cf_'\)/);
  assert.doesNotMatch(webAccounting, /setCustomFieldOwner\('income'\)/);
  assert.doesNotMatch(webAccounting, /nx-income-extra-fields/);
  assert.match(accounting, /incomeCustomFieldValuesPayload\(body\)/);
});
