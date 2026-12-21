/**
 * Repository migrations are always asserted in CI.
 * Canonical OneDrive/Zentax parity is a local migration-release gate.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCanonicalZentaxMigrationsDir } from '../../../../scripts/canonical-zentax-migrations.lib.mjs';

export const REPO_MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../supabase/migrations',
);

export function canonicalZentaxMigrationCheckSkip(): boolean | string {
  if (process.env.ZENTAX_REQUIRE_CANONICAL_MIGRATIONS === '1') return false;
  return 'canonical Zentax migrations folder is a local migration-release gate, not GitHub CI';
}

export function assertRepoMigrationCheckedIn(fileName: string, expectedContents?: string): string {
  const path = join(REPO_MIGRATIONS_DIR, fileName);
  assert.equal(existsSync(path), true, `missing repository migration ${fileName} at ${path}`);
  const contents = readFileSync(path, 'utf8');
  if (expectedContents !== undefined) {
    assert.equal(contents, expectedContents);
  }
  return contents;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\s+$/u, '');
}

export function assertCanonicalZentaxMigrationMatchesRepo(
  fileName: string,
  repoContents?: string,
): void {
  const expected = repoContents ?? assertRepoMigrationCheckedIn(fileName);
  const canonicalDir = resolveCanonicalZentaxMigrationsDir();
  assert.ok(
    canonicalDir && existsSync(canonicalDir),
    'canonical Zentax migrations folder is required (mount OneDrive/Zentax or set ZENTAX_CANONICAL_MIGRATIONS_DIR)',
  );
  const canonical = join(canonicalDir, fileName);
  assert.equal(existsSync(canonical), true, `missing canonical copy at ${canonical}`);
  assert.equal(
    normalizeNewlines(readFileSync(canonical, 'utf8')),
    normalizeNewlines(expected),
    `canonical SQL differs from repository checkout: ${fileName}`,
  );
}
