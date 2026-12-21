/**
 * RESILIENCE-00C: compare git migrations vs canonical Zentax folder.
 * Read-only. Does not apply migrations. Missing numbers are not proof of loss.
 * Exit 1 on missing canonical folder or semantic SQL mismatch (migration release gate).
 */
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareRepoToCanonical,
  resolveCanonicalZentaxMigrationsDir,
} from './canonical-zentax-migrations.lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(root, 'supabase', 'migrations');
const zentaxDir = resolveCanonicalZentaxMigrationsDir() ?? '';

function listSql(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

function prefix(name) {
  const match = name.match(/^(\d+)/);
  return match ? match[1] : name;
}

const comparison = compareRepoToCanonical(repoDir, zentaxDir);
const repoFiles = comparison.repoFiles;
const zentaxFiles = listSql(zentaxDir);
const onlyZentax = zentaxFiles.filter((name) => !repoFiles.includes(name));
const zentaxPrefixes = zentaxFiles.map(prefix);
const duplicatePrefixes = [...new Set(zentaxPrefixes.filter((value, _, all) => all.filter((row) => row === value).length > 1))];
const duplicatePrefixFiles = Object.fromEntries(
  duplicatePrefixes.map((num) => [num, zentaxFiles.filter((name) => prefix(name) === num)]),
);

const missing140to160InRepo = [];
for (let n = 140; n <= 160; n += 1) {
  const found = repoFiles.some((name) => name.startsWith(`${n}_`));
  if (!found) missing140to160InRepo.push(String(n));
}

const report = {
  generated_at: new Date().toISOString(),
  repo_dir: repoDir,
  zentax_dir: zentaxDir,
  zentax_reachable: !comparison.missingCanonicalDir,
  repo_count: repoFiles.length,
  zentax_count: zentaxFiles.length,
  only_in_zentax: onlyZentax,
  only_in_repo: comparison.missing,
  hash_mismatch_crlf_only: comparison.newlineOrWhitespaceOnly,
  hash_mismatch_semantic: comparison.semantic,
  duplicate_zentax_prefixes: duplicatePrefixes,
  duplicate_zentax_prefix_files: duplicatePrefixFiles,
  missing_numbers_140_160_in_git: missing140to160InRepo,
  phase_i_required_migration: null,
  deferred_resilience_03_present_in_git_migrations: repoFiles.includes('280_financial_command_receipts.sql'),
  release_blocked: comparison.missingCanonicalDir || comparison.missing.length > 0 || comparison.semantic.length > 0,
  note: 'Missing numbers are not proof of lost migrations. Do not re-apply historical files to production. Duplicate 141 files are different SQL (payment terms vs recurring frequency), not copies. Semantic mismatch blocks migration release (exit 1). Newline/whitespace-only is not a blocker.',
};

const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '00c-schema-integrity.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

if (report.release_blocked) {
  console.error('migration release blocked: canonical folder missing or semantic SQL mismatch.');
  process.exit(1);
}
