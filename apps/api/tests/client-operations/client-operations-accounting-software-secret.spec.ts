/**
 * Client software secrets — no plaintext in aggregates/modals; reveal is a separate audited command.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const srcDir = join(dir, '../../src/domains/client-operations');
const accounting = readFileSync(join(srcDir, 'client-accounting-tab.service.ts'), 'utf8');
const routes = readFileSync(join(srcDir, 'client-operations.routes.ts'), 'utf8');
const webAccounting = readFileSync(
  join(dir, '../../../web/src/components/ClientAccountingSettingsTab.tsx'),
  'utf8',
);

test('modal and tab aggregates never expose software secret plaintext', () => {
  assert.match(accounting, /function secretFieldMeta/);
  assert.match(accounting, /value: null; secret_saved: boolean/);
  assert.match(accounting, /\.\.\.secretFieldMeta\(parent\.income_password_encrypted\)/);
  assert.match(accounting, /\.\.\.secretFieldMeta\(parent\.expense_software_password_encrypted\)/);
  assert.match(accounting, /\.\.\.secretFieldMeta\(parent\.expense_system_password_encrypted\)/);
  assert.match(accounting, /\.\.\.secretFieldMeta\(parent\.income_system_password_encrypted\)/);
  assert.doesNotMatch(accounting, /income_password_encrypted[\s\S]{0,80}decryptJson/);
  assert.match(accounting, /block_modals:/);
});

test('reveal is a separate POST, audited without the secret value, Cache-Control no-store', () => {
  assert.match(routes, /accounting-settings\/reveal-software-secret/);
  assert.match(routes, /Cache-Control', 'no-store/);
  assert.match(accounting, /export async function revealAccountingSoftwareSecret/);
  assert.match(accounting, /\.select\(spec\.column\)/);
  assert.doesNotMatch(
    accounting,
    /revealAccountingSoftwareSecret[\s\S]{0,900}loadAccountingParent/,
  );
  assert.match(accounting, /ACCOUNTING_SOFTWARE_SECRET_REVEALED/);
  assert.match(accounting, /payload: \{ client_id: clientId, block_key: spec\.block, field_key:/);
  assert.doesNotMatch(accounting, /payload: \{[\s\S]{0,120}value:/);
  assert.match(webAccounting, /moduleClientOperationsAccountingRevealSoftwareSecret/);
});

test('save encrypts a provided software password and does not inject the session email', () => {
  assert.match(accounting, /income_password_encrypted:\s*(?:incomeAccess[\s\S]{0,80})?encryptJson\(\{ password: incomePassword \}\)/);
  assert.match(accounting, /patch\.expense_software_password_encrypted = encryptJson\(\{ password: pass \}\)/);
  assert.match(accounting, /sanitizeSoftwareAccessWrite/);
  assert.match(accounting, /income_password_clear === true/);
  assert.match(accounting, /expense_software_password_clear === true/);
  assert.match(webAccounting, /clientSoftwareSecretClearKey/);
  assert.doesNotMatch(accounting, /income_user_code:[\s\S]{0,40}ctx\.user/);
  assert.doesNotMatch(accounting, /expense_software_username:[\s\S]{0,40}ctx\.user/);
  assert.match(accounting, /changed_fields_summary: changed/);
});

test('named accounting commands skip a discarded tab rebuild and return the full case', () => {
  const commands = readFileSync(join(srcDir, 'client-accounting-commands.service.ts'), 'utf8');
  assert.match(commands, /rebuildTab:\s*false/);
  assert.match(commands, /const out = await getClientOperationsCase/);
});

test('workspace facts load related accounting rows through one SQL RPC', () => {
  assert.match(accounting, /async function loadAccountingWorkspaceFacts/);
  assert.match(accounting, /loadAccountingWorkspaceFactsRpc/);
  assert.match(accounting, /buildAccountingBlockModalFromFacts/);
  const rpc = readFileSync(join(srcDir, 'client-operations-tab-facts.rpc.ts'), 'utf8');
  assert.match(rpc, /CLIENT_OPERATIONS_ACCOUNTING_WORKSPACE_FACTS_RPC/);
  assert.doesNotMatch(accounting, /income_user_code:[\s\S]{0,40}ctx\.user/);
});
