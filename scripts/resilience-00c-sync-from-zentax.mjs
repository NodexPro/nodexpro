/**
 * Copy canonical Zentax migrations that are missing from git into supabase/migrations.
 * Never copies 280 / financial_command_receipts. Never overwrites semantic mismatches.
 * Never applies SQL. Dry-run unless NODEXPRO_00C_SYNC=1.
 * Exit 1 if the canonical folder is missing or any existing file differs semantically.
 */
import { copyFileSync, existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareRepoToCanonical,
  resolveCanonicalZentaxMigrationsDir,
} from './canonical-zentax-migrations.lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gitDir = join(root, 'supabase', 'migrations');
const zentaxDir = resolveCanonicalZentaxMigrationsDir() ?? '';
const applyCopy = process.env.NODEXPRO_00C_SYNC === '1';

const FORBIDDEN = /280|financial_command_receipt/i;

const comparison = compareRepoToCanonical(gitDir, zentaxDir);
const gitFiles = new Set(comparison.repoFiles);
const zentaxFiles = existsSync(zentaxDir)
  ? readdirSync(zentaxDir).filter((n) => n.endsWith('.sql'))
  : [];

const onlyInZentax = [];
const copied = [];
const skippedForbidden = [];
const copyBlocked = comparison.semantic.length > 0 || comparison.missingCanonicalDir;

for (const name of zentaxFiles.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
  if (FORBIDDEN.test(name)) {
    skippedForbidden.push(name);
    continue;
  }
  if (gitFiles.has(name)) continue;
  onlyInZentax.push(name);
  if (applyCopy && !copyBlocked) {
    copyFileSync(join(zentaxDir, name), join(gitDir, name));
    copied.push(name);
  }
}

const report = {
  generated_at: new Date().toISOString(),
  zentax_dir: zentaxDir,
  zentax_reachable: !comparison.missingCanonicalDir,
  dry_run: !applyCopy,
  only_in_zentax: onlyInZentax,
  copied,
  skipped_forbidden: skippedForbidden,
  newline_or_whitespace_only: comparison.newlineOrWhitespaceOnly,
  semantic_mismatches_left_untouched: comparison.semantic,
  release_blocked: copyBlocked || comparison.missing.length > 0 || comparison.semantic.length > 0,
  note: 'Canonical SQL remains in Zentax. Copy is git-gap fill only and is refused while any existing file differs semantically. Do not apply to production. RESILIENCE-03/280 excluded.',
};

const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '00c-sync-from-zentax.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

if (report.release_blocked) {
  console.error('migration release blocked: canonical folder missing or semantic SQL mismatch. Gap-fill copy refused.');
  process.exit(1);
}
