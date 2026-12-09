import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const ui = readFileSync(join(dir, '../src/pages/OwnerBackupRecoverySection.tsx'), 'utf8');

test('Backup & Recovery UI is render-only from aggregate', () => {
  assert.match(ui, /OWNER\.backupRecovery/);
  assert.match(ui, /OWNER\.command/);
  assert.match(ui, /backup\.create/);
  assert.match(ui, /backup\.verify/);
  assert.match(ui, /backup\.sync_ssd/);
  assert.match(ui, /backup\.set_schedule/);
  assert.doesNotMatch(ui, /scan_status|shouldInclude|localStorage/);
  assert.doesNotMatch(ui, /restore production|Restore to production/i);
  assert.match(ui, /nx-btn nx-btn-taxes-compact/);
  assert.match(ui, /Restore readiness/);
  assert.match(ui, /Cloudflare R2/);
  assert.match(ui, /cost_forecast/);
  assert.match(ui, /storage_policy/);
  assert.match(ui, /growth_warning/);
  assert.match(ui, /automatic_cycle/);
  assert.doesNotMatch(ui, /pg_dump|BACKUP_KEY/);
});
