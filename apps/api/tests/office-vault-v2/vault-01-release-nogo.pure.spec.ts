/**
 * VAULT-01 — PERMANENT RELEASE NO-GO.
 *
 * Legacy Office Vault (CDC, archive worker, xmin write cursor, migrations 304–306)
 * must never appear on origin/main or in any V2 worktree. This lock is independent
 * of green CI. Do not weaken, skip, or rewrite expected results.
 *
 * V2 pull-catalog migrations numbered 308+ may use office-vault in the filename.
 * VAULT-01 filenames and numbers 304–306 remain forbidden forever.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const root = join(dir, '../../../../');
const migrationsDir = join(root, 'supabase', 'migrations');
const apiSrc = join(root, 'apps', 'api', 'src');
const scanRoots = [
  migrationsDir,
  apiSrc,
  join(root, 'apps', 'web', 'src'),
  join(root, 'apps', 'desktop'),
];

const FORBIDDEN_RELATIVE_FILES = [
  'supabase/migrations/304_office_vault_module_rbac.sql',
  'supabase/migrations/305_office_vault_schema.sql',
  'supabase/migrations/306_office_vault_cdc_and_claim.sql',
  'apps/api/src/domains/office-vault/office-vault-worker.service.ts',
];

const FORBIDDEN_MIGRATION_PREFIX = /^(304|305|306)_/;

const VAULT_01_FILENAMES = new Set([
  '304_office_vault_module_rbac.sql',
  '305_office_vault_schema.sql',
  '306_office_vault_cdc_and_claim.sql',
]);

const VAULT_01_POISON = [
  'office_vault_record_source_change',
  'office_vault_claim_archive_item',
  'office_vault_source_changes',
  'processOneOfficeVaultArchiveItem',
  'runOfficeVaultMonthlyArchiveScheduler',
  'confirmed_xmin',
];

function toPosix(rel: string): string {
  return rel.split(sep).join('/');
}

function walkFiles(absDir: string, acc: string[] = []): string[] {
  if (!existsSync(absDir)) return acc;
  const st = statSync(absDir);
  if (st.isFile()) {
    acc.push(absDir);
    return acc;
  }
  if (!st.isDirectory()) return acc;
  for (const name of readdirSync(absDir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git') continue;
    walkFiles(join(absDir, name), acc);
  }
  return acc;
}

test('VAULT-01 product files are absent from this tree', () => {
  for (const rel of FORBIDDEN_RELATIVE_FILES) {
    assert.equal(existsSync(join(root, ...rel.split('/'))), false, `forbidden file present: ${rel}`);
  }
});

test('migration numbers 304–306 stay reserved; never reuse VAULT-01 filenames', () => {
  assert.equal(existsSync(migrationsDir), true, `migrations dir missing at ${migrationsDir}`);
  const names = readdirSync(migrationsDir).filter((n) => n.endsWith('.sql'));
  assert.ok(names.length >= 200, `expected canonical migrations on origin/main, got ${names.length}`);
  const reserved = names.filter((n) => FORBIDDEN_MIGRATION_PREFIX.test(n) || VAULT_01_FILENAMES.has(n));
  assert.deepEqual(reserved, [], `reserved VAULT-01 migration numbers present: ${reserved.join(', ')}`);
});

test('V2 office-vault migrations, if present, start at 308+ and never reuse 304–307', () => {
  const names = readdirSync(migrationsDir).filter((n) => n.endsWith('.sql'));
  const vaultNamed = names.filter((n) => /office[_-]?vault/i.test(n));
  for (const name of vaultNamed) {
    const num = Number((name.match(/^(\d+)_/) ?? [])[1] ?? 0);
    assert.ok(num >= 308, `office-vault migration must be 308+, got ${name}`);
    assert.equal(VAULT_01_FILENAMES.has(name), false, `VAULT-01 filename reused: ${name}`);
  }
  assert.equal(names.includes('307_client_operations_vat_handling_revisions.sql'), true);
});

test('VAULT-01 CDC / worker / xmin write-cursor symbols are absent from product source', () => {
  assert.equal(existsSync(apiSrc), true, `api src missing at ${apiSrc}`);
  const files = scanRoots.flatMap((p) => walkFiles(p));
  assert.ok(files.length >= 100, `scan produced too few files (${files.length}); root is probably wrong`);
  const hits: string[] = [];
  for (const abs of files) {
    if (!/\.(ts|tsx|js|mjs|sql)$/.test(abs)) continue;
    const text = readFileSync(abs, 'utf8');
    for (const needle of VAULT_01_POISON) {
      if (text.includes(needle)) {
        hits.push(`${toPosix(relative(root, abs))}: ${needle}`);
      }
    }
  }
  assert.deepEqual(hits, [], `VAULT-01 poison present:\n${hits.join('\n')}`);
});

test('no CDC trigger or SECURITY DEFINER claim path for Office Vault on CO tables', () => {
  const files = walkFiles(migrationsDir).filter((p) => p.endsWith('.sql'));
  const hits: string[] = [];
  for (const abs of files) {
    const text = readFileSync(abs, 'utf8');
    if (/create\s+trigger[\s\S]{0,400}office_vault/i.test(text)) {
      hits.push(`${toPosix(relative(root, abs))}: office_vault trigger`);
    }
    if (/on\s+public\.client_documents[\s\S]{0,200}office_vault/i.test(text)) {
      hits.push(`${toPosix(relative(root, abs))}: client_documents office_vault hook`);
    }
    if (/SECURITY\s+DEFINER[\s\S]{0,300}office_vault_record_source_change/i.test(text)) {
      hits.push(`${toPosix(relative(root, abs))}: SECURITY DEFINER CDC`);
    }
  }
  assert.deepEqual(hits, [], `VAULT-01 SQL hooks present:\n${hits.join('\n')}`);
});

test('equivalent CDC / SKIP LOCKED / xmin / setInterval vault mechanisms are absent', () => {
  const files = scanRoots.flatMap((p) => walkFiles(p));
  const hits: string[] = [];
  const patterns: Array<[string, RegExp]> = [
    ['skip_locked_vault', /SKIP\s+LOCKED[\s\S]{0,120}(office[_-]?vault|archive_item|vault_claim)/i],
    ['vault_setinterval', /setInterval\s*\([\s\S]{0,200}(office[_-]?vault|OfficeVaultArchive|vaultArchive)/i],
    ['vault_scheduler', /runOfficeVault\w*Scheduler|office[_-]?vault[_-]?monthly[_-]?archive/i],
  ];
  for (const abs of files) {
    if (!/\.(ts|tsx|js|mjs|sql)$/.test(abs)) continue;
    const text = readFileSync(abs, 'utf8');
    for (const [id, re] of patterns) {
      if (re.test(text)) hits.push(`${toPosix(relative(root, abs))}: ${id}`);
    }
  }
  assert.deepEqual(hits, [], `VAULT-01 equivalent mechanisms present:\n${hits.join('\n')}`);
});
