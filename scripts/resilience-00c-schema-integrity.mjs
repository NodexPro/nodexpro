/**
 * RESILIENCE-00C: compare git migrations vs canonical Zentax folder.
 * Read-only. Does not apply migrations. Missing numbers are not proof of loss.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(root, 'supabase', 'migrations');
const zentaxDir =
  process.env.ZENTAX_MIGRATIONS_DIR?.trim() ||
  'C:\\Users\\hatoo\\OneDrive\\שולחן העבודה\\Zentax\\supabase\\migrations';

function listSql(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

function shaRaw(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function shaNormalized(path) {
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function prefix(name) {
  const match = name.match(/^(\d+)/);
  return match ? match[1] : name;
}

const repoFiles = listSql(repoDir);
const zentaxFiles = listSql(zentaxDir);
const repoByName = new Map(repoFiles.map((name) => [name, { raw: shaRaw(join(repoDir, name)), normalized: shaNormalized(join(repoDir, name)) }]));
const zentaxByName = new Map(
  zentaxFiles.map((name) => [name, { raw: shaRaw(join(zentaxDir, name)), normalized: shaNormalized(join(zentaxDir, name)) }]),
);

const onlyZentax = zentaxFiles.filter((name) => !repoByName.has(name));
const onlyRepo = repoFiles.filter((name) => zentaxFiles.length && !zentaxByName.has(name));
const hashMismatch = [];
const crlfOnlyMismatch = [];
const semanticMismatch = [];
for (const [name, hashes] of repoByName.entries()) {
  const other = zentaxByName.get(name);
  if (!other) continue;
  if (hashes.raw === other.raw) continue;
  hashMismatch.push(name);
  if (hashes.normalized === other.normalized) crlfOnlyMismatch.push(name);
  else semanticMismatch.push(name);
}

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
  zentax_reachable: existsSync(zentaxDir),
  repo_count: repoFiles.length,
  zentax_count: zentaxFiles.length,
  only_in_zentax: onlyZentax,
  only_in_repo: onlyRepo,
  hash_mismatch: hashMismatch,
  hash_mismatch_crlf_only: crlfOnlyMismatch,
  hash_mismatch_semantic: semanticMismatch,
  duplicate_zentax_prefixes: duplicatePrefixes,
  duplicate_zentax_prefix_files: duplicatePrefixFiles,
  missing_numbers_140_160_in_git: missing140to160InRepo,
  phase_i_required_migration: null,
  deferred_resilience_03_present_in_git_migrations: repoFiles.includes('280_financial_command_receipts.sql'),
  note: 'Missing numbers are not proof of lost migrations. Do not re-apply historical files to production. Duplicate 141 files are different SQL (payment terms vs recurring frequency), not copies. Phase I does not apply a new migration. RESILIENCE-03 / 280 is out of this package.',
};

const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '00c-schema-integrity.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
