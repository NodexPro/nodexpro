/**
 * VAULT-01 — PERMANENT RELEASE NO-GO.
 *
 * Unconditional Architecture Enforcer / CI gate. Every NodexPro release on main
 * fails closed if VAULT-01 artifacts or equivalent CDC / xmin / SKIP LOCKED /
 * archive-worker mechanisms reappear, including unrelated module releases.
 *
 * V2 pull-catalog schema (308+) is allowed. Migrations 304–306 stay forbidden.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const FORBIDDEN_RELATIVE_FILES = [
  'supabase/migrations/304_office_vault_module_rbac.sql',
  'supabase/migrations/305_office_vault_schema.sql',
  'supabase/migrations/306_office_vault_cdc_and_claim.sql',
  'apps/api/src/domains/office-vault/office-vault-worker.service.ts',
];

const FORBIDDEN_MIGRATION_PREFIX = /^(304|305|306)_/;

const VAULT_01_FILENAMES = [
  '304_office_vault_module_rbac.sql',
  '305_office_vault_schema.sql',
  '306_office_vault_cdc_and_claim.sql',
];

const VAULT_01_POISON = [
  'office_vault_record_source_change',
  'office_vault_claim_archive_item',
  'office_vault_source_changes',
  'processOneOfficeVaultArchiveItem',
  'runOfficeVaultMonthlyArchiveScheduler',
  'confirmed_xmin',
];

const EQUIVALENT_MECHANISM_PATTERNS = [
  { id: 'xmin_write_cursor', re: /\b(xmin|ctid|pg_snapshot_xmin)\b[\s\S]{0,80}(office[_-]?vault|vault[_-]?archive)/i },
  { id: 'vault_xmin_cursor', re: /(office[_-]?vault|vault[_-]?archive)[\s\S]{0,80}\b(xmin|ctid|pg_snapshot_xmin)\b/i },
  { id: 'skip_locked_claim', re: /SKIP\s+LOCKED[\s\S]{0,120}(office[_-]?vault|archive_item|vault_claim)/i },
  { id: 'vault_skip_locked', re: /(office[_-]?vault|archive_item|vault_claim)[\s\S]{0,120}SKIP\s+LOCKED/i },
  { id: 'vault_pg_notify', re: /(pg_notify|LISTEN)\s*\(?['"][^'"]*office[_-]?vault/i },
  { id: 'vault_logical_replication', re: /CREATE\s+PUBLICATION[\s\S]{0,200}office[_-]?vault/i },
  { id: 'vault_setinterval_worker', re: /setInterval\s*\([\s\S]{0,200}(office[_-]?vault|OfficeVaultArchive|vaultArchive)/i },
  { id: 'work_engine_vault_scheduler', re: /runOfficeVault\w*Scheduler|office[_-]?vault[_-]?monthly[_-]?archive/i },
];

const SCAN_ROOTS = [
  path.join(repoRoot, 'supabase', 'migrations'),
  path.join(repoRoot, 'apps', 'api', 'src'),
  path.join(repoRoot, 'apps', 'web', 'src'),
  path.join(repoRoot, 'apps', 'desktop'),
];

function toPosix(rel) {
  return rel.split(path.sep).join('/');
}

function walkFiles(absDir, acc = []) {
  if (!fs.existsSync(absDir)) return acc;
  const st = fs.statSync(absDir);
  if (st.isFile()) {
    acc.push(absDir);
    return acc;
  }
  if (!st.isDirectory()) return acc;
  for (const name of fs.readdirSync(absDir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git') continue;
    walkFiles(path.join(absDir, name), acc);
  }
  return acc;
}

export function collectOfficeVault01NogoFindings(root = repoRoot) {
  const findings = [];
  const migrationsDir = path.join(root, 'supabase', 'migrations');

  for (const rel of FORBIDDEN_RELATIVE_FILES) {
    if (fs.existsSync(path.join(root, ...rel.split('/')))) {
      findings.push({ file: rel, summary: `forbidden VAULT-01 file present: ${rel}` });
    }
  }

  if (!fs.existsSync(migrationsDir)) {
    findings.push({ file: 'supabase/migrations', summary: 'migrations directory missing' });
    return findings;
  }

  const migrationNames = fs.readdirSync(migrationsDir).filter((n) => n.endsWith('.sql'));
  for (const name of migrationNames) {
    if (FORBIDDEN_MIGRATION_PREFIX.test(name) || VAULT_01_FILENAMES.includes(name)) {
      findings.push({
        file: `supabase/migrations/${name}`,
        summary: `reserved VAULT-01 migration number/filename: ${name}`,
      });
    }
  }

  const scanRoots = [
    migrationsDir,
    path.join(root, 'apps', 'api', 'src'),
    path.join(root, 'apps', 'web', 'src'),
    path.join(root, 'apps', 'desktop'),
  ];
  const files = scanRoots.flatMap((p) => walkFiles(p));
  for (const abs of files) {
    if (!/\.(ts|tsx|js|mjs|sql)$/.test(abs)) continue;
    const rel = toPosix(path.relative(root, abs));
    const text = fs.readFileSync(abs, 'utf8');
    for (const needle of VAULT_01_POISON) {
      if (text.includes(needle)) {
        findings.push({ file: rel, summary: `VAULT-01 poison symbol: ${needle}` });
      }
    }
    for (const pat of EQUIVALENT_MECHANISM_PATTERNS) {
      if (pat.re.test(text)) {
        findings.push({ file: rel, summary: `VAULT-01 equivalent mechanism: ${pat.id}` });
      }
    }
    if (rel.startsWith('supabase/migrations/') && /office[_-]?vault/i.test(path.basename(rel))) {
      if (/create\s+trigger[\s\S]{0,400}office_vault/i.test(text)) {
        findings.push({ file: rel, summary: 'office_vault trigger in vault SQL' });
      }
      if (/on\s+public\.(client_documents|client_annual_|file_assets|client_document_)/i.test(text) && /create\s+trigger/i.test(text)) {
        findings.push({ file: rel, summary: 'trigger on Client Operations / file_assets tables in vault SQL' });
      }
    }
    if (/create\s+trigger[\s\S]{0,400}office_vault/i.test(text) && rel.startsWith('supabase/migrations/')) {
      findings.push({ file: rel, summary: 'office_vault trigger' });
    }
    if (/on\s+public\.client_documents[\s\S]{0,200}office_vault/i.test(text)) {
      findings.push({ file: rel, summary: 'client_documents office_vault hook' });
    }
  }

  const unique = [];
  const seen = new Set();
  for (const f of findings) {
    const key = `${f.file}::${f.summary}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(f);
  }
  return unique;
}

export function assertOfficeVault01ReleaseNogo(root = repoRoot) {
  const findings = collectOfficeVault01NogoFindings(root);
  if (findings.length === 0) {
    return { ok: true, findings: [] };
  }
  return { ok: false, findings };
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const result = assertOfficeVault01ReleaseNogo(repoRoot);
  if (!result.ok) {
    console.error('VAULT-01 PERMANENT RELEASE NO-GO: forbidden artifacts detected.');
    for (const f of result.findings) {
      console.error(`  - ${f.file}: ${f.summary}`);
    }
    process.exit(1);
  }
  console.log('VAULT-01 PERMANENT RELEASE NO-GO: clean.');
}
