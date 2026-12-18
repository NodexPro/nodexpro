/**
 * Copy canonical Zentax migrations that are missing from git into supabase/migrations.
 * Never copies 280 / financial_command_receipts. Never overwrites semantic mismatches.
 * Never applies SQL. Dry-run unless NODEXPRO_00C_SYNC=1.
 */
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gitDir = join(root, 'supabase', 'migrations');
const zentaxDir =
  process.env.NODEXPRO_ZENTAX_MIGRATIONS ??
  join('C:', 'Users', 'hatoo', 'OneDrive', 'שולחן העבודה', 'Zentax', 'supabase', 'migrations');
const applyCopy = process.env.NODEXPRO_00C_SYNC === '1';

const FORBIDDEN = /280|financial_command_receipt/i;

function sha(text) {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

const gitFiles = new Set(readdirSync(gitDir).filter((n) => n.endsWith('.sql')));
const zentaxFiles = existsSync(zentaxDir)
  ? readdirSync(zentaxDir).filter((n) => n.endsWith('.sql'))
  : [];

const onlyInZentax = [];
const copied = [];
const skippedForbidden = [];
const semanticKeepGit = [];

for (const name of zentaxFiles.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
  if (FORBIDDEN.test(name)) {
    skippedForbidden.push(name);
    continue;
  }
  const zPath = join(zentaxDir, name);
  const gPath = join(gitDir, name);
  if (!gitFiles.has(name)) {
    onlyInZentax.push(name);
    if (applyCopy) {
      copyFileSync(zPath, gPath);
      copied.push(name);
    }
    continue;
  }
  const z = readFileSync(zPath, 'utf8');
  const g = readFileSync(gPath, 'utf8');
  if (sha(z) !== sha(g) && z.replace(/\r\n/g, '\n') !== g.replace(/\r\n/g, '\n')) {
    semanticKeepGit.push(name);
  }
}

const report = {
  generated_at: new Date().toISOString(),
  zentax_dir: zentaxDir,
  zentax_reachable: existsSync(zentaxDir),
  dry_run: !applyCopy,
  only_in_zentax: onlyInZentax,
  copied,
  skipped_forbidden: skippedForbidden,
  semantic_mismatches_left_untouched: semanticKeepGit,
  note: 'Canonical SQL remains in Zentax. Copy is git-gap fill only. Do not apply to production. RESILIENCE-03/280 excluded. Semantic 205/235/259 require Owner decision to replace git with Zentax bytes.',
};

const outDir = join(root, 'docs', 'resilience');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, '00c-sync-from-zentax.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
