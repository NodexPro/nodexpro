import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('Drive routes never write documents, vault, backup, or accounting', () => {
  const routes = readFileSync(join(root, 'apps/api/src/domains/drive/drive.routes.ts'), 'utf8');
  const content = readFileSync(join(root, 'apps/api/src/domains/drive/drive-content.service.ts'), 'utf8');
  assert.match(routes, /requirePermission\('documents:read'\)/);
  assert.doesNotMatch(routes, /router\.(post|patch|put|delete)/i);
  assert.doesNotMatch(content, /office.?vault/i);
  assert.doesNotMatch(content, /backup-engine/i);
  assert.doesNotMatch(content, /accounting-base/i);
  assert.doesNotMatch(content, /createSignedUrl/);
  assert.match(content, /supabaseAdmin\.storage/);
  assert.match(content, /source: 'nodexpro_drive'/);
});

test('Drive does not change Accounting Base, Country Pack, Vault, or Backup Engine', () => {
  const catalog = readFileSync(join(root, 'apps/api/src/domains/drive/drive-catalog.service.ts'), 'utf8');
  const routes = readFileSync(join(root, 'apps/api/src/domains/drive/drive.routes.ts'), 'utf8');
  const client = readFileSync(join(root, 'apps/drive/nodexpro_drive/api.py'), 'utf8');
  assert.doesNotMatch(catalog, /TEMPORARY_ACCOUNTING_BASE_PENDING/);
  assert.doesNotMatch(routes, /office.?vault|backup-engine|country-pack/i);
  assert.doesNotMatch(client, /SUPABASE_SERVICE_ROLE|createSignedUrl|postgres:\/\//i);
});
