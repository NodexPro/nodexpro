/**
 * Canonical Zentax migrations live on the operator workstation (OneDrive).
 * GitHub CI checks repository checkout only. Local migration release must
 * run scripts/check-canonical-zentax-migrations.mjs against this folder.
 */
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CANONICAL_ZENTAX_MIGRATIONS_SEGMENTS = [
  'OneDrive',
  'שולחן העבודה',
  'Zentax',
  'supabase',
  'migrations',
];

export function defaultCanonicalZentaxMigrationsDir() {
  const home = process.env.USERPROFILE || homedir();
  if (!home) return null;
  return join(home, ...CANONICAL_ZENTAX_MIGRATIONS_SEGMENTS);
}

export function resolveCanonicalZentaxMigrationsDir() {
  const fromEnv =
    process.env.ZENTAX_CANONICAL_MIGRATIONS_DIR?.trim() ||
    process.env.ZENTAX_MIGRATIONS_DIR?.trim() ||
    process.env.NODEXPRO_ZENTAX_MIGRATIONS?.trim() ||
    '';
  if (fromEnv) return fromEnv;
  const fallback = defaultCanonicalZentaxMigrationsDir();
  return fallback && existsSync(fallback) ? fallback : null;
}

export function normalizeSqlForCompare(text) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\s+$/u, '');
}

export function listSqlFiles(dir) {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function compareRepoToCanonical(repoDir, canonicalDir) {
  const result = {
    missingCanonicalDir: !canonicalDir || !existsSync(canonicalDir),
    missing: [],
    newlineOrWhitespaceOnly: [],
    semantic: [],
    repoFiles: listSqlFiles(repoDir),
  };
  if (result.missingCanonicalDir) return result;
  for (const name of result.repoFiles) {
    const dest = join(canonicalDir, name);
    if (!existsSync(dest)) {
      result.missing.push(name);
      continue;
    }
    const repoSql = readFileSync(join(repoDir, name), 'utf8');
    const canonicalSql = readFileSync(dest, 'utf8');
    if (repoSql === canonicalSql) continue;
    if (normalizeSqlForCompare(repoSql) === normalizeSqlForCompare(canonicalSql)) {
      result.newlineOrWhitespaceOnly.push(name);
    } else {
      result.semantic.push(name);
    }
  }
  return result;
}

/** Fail-closed local gate. Never called from GitHub CI. */
export function assertCanonicalMigrationReleaseGate(repoDir, canonicalDir) {
  const comparison = compareRepoToCanonical(repoDir, canonicalDir);
  if (comparison.missingCanonicalDir) {
    console.error(
      'canonical Zentax migrations folder is required for migration release. Mount OneDrive/Zentax or set ZENTAX_CANONICAL_MIGRATIONS_DIR.',
    );
    process.exit(1);
  }
  if (comparison.newlineOrWhitespaceOnly.length) {
    console.log(
      `newline/whitespace-only differences (${comparison.newlineOrWhitespaceOnly.length}); not a release blocker`,
    );
  }
  if (comparison.missing.length || comparison.semantic.length) {
    if (comparison.missing.length) {
      console.error(`missing canonical copies (${comparison.missing.length}):`);
      for (const name of comparison.missing) console.error(`  ${name}`);
    }
    if (comparison.semantic.length) {
      console.error(`canonical SQL differs from repository checkout (${comparison.semantic.length}):`);
      for (const name of comparison.semantic) console.error(`  ${name}`);
    }
    console.error(`canonical dir: ${canonicalDir}`);
    console.error('migration release blocked: resolve semantic mismatches without rewriting applied SQL.');
    process.exit(1);
  }
  return comparison;
}

/** Never overwrite an existing canonical file. Missing dest may be filled from repo. */
export function copyRepoMigrationToCanonicalIfAbsent(repoDir, canonicalDir, name) {
  if (!canonicalDir || !existsSync(canonicalDir)) {
    throw new Error(`canonical Zentax migrations folder missing: ${canonicalDir}`);
  }
  const dest = join(canonicalDir, name);
  const src = join(repoDir, name);
  if (!existsSync(src)) throw new Error(`missing repository migration ${name}`);
  if (!existsSync(dest)) {
    copyFileSync(src, dest);
    return 'copied';
  }
  const repoSql = readFileSync(src, 'utf8');
  const canonicalSql = readFileSync(dest, 'utf8');
  if (normalizeSqlForCompare(repoSql) === normalizeSqlForCompare(canonicalSql)) return 'already-matches';
  throw new Error(
    `refusing to overwrite canonical ${name}: semantic mismatch. Run npm run migrations:check-canonical`,
  );
}
