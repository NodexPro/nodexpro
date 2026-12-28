/**
 * Typography Guard — Arial is the only allowed text font in the web UI.
 * PDF/document print generators are excluded (legal document output).
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(__dirname, '..');

const SKIP_DIR = new Set(['node_modules', 'dist', '.git', '.vercel']);
const SCAN_ROOTS = ['apps/web/src', 'apps/web/index.html', 'apps/web/public'];
const SKIP_FILES = new Set([
  'apps/web/src/components/income/income-issued-document-print.pure.ts',
]);
const FILE_RE = /\.(css|tsx|ts|html)$/i;

const ALLOWED_FAMILY = new Set([
  'inherit',
  'arial',
  'arial, sans-serif',
  'var(--nx-font-family)',
  'var(--nx-font-family-invoice)',
  'var(--nx-we-retainer-font)',
  'var(--nx-branding-studio-font-family)',
]);

function listFiles(absDir, acc = []) {
  if (!fs.existsSync(absDir)) return acc;
  if (fs.statSync(absDir).isFile()) {
    acc.push(absDir);
    return acc;
  }
  for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_DIR.has(ent.name)) continue;
    const full = path.join(absDir, ent.name);
    if (ent.isDirectory()) listFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

function toRel(absPath) {
  return path.relative(repoRoot, absPath).replace(/\\/g, '/');
}

function normalizeFamily(raw) {
  return String(raw || '')
    .replace(/!important/gi, '')
    .replace(/["']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isAllowedFamily(raw) {
  const v = normalizeFamily(raw);
  if (!v) return true;
  if (ALLOWED_FAMILY.has(v)) return true;
  return false;
}

function looksLikeFontStack(val) {
  const v = String(val || '').trim();
  if (/^(inherit|revert|unset|initial)$/i.test(v)) return true;
  if (/^var\(/i.test(v)) return true;
  if (!/^[A-Za-z0-9 ,._-]+$/.test(v)) return false;
  if (/,/.test(v)) return true;
  return /^(Arial|Helvetica|Inter|Heebo|Manrope|Sora|Roboto|Georgia|Menlo|Monaco|Consolas|monospace|serif|sans-serif|system-ui|ui-sans-serif|ui-monospace|Segoe UI)$/i.test(v);
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

export function scanTypographySource(text, relFile) {
  const findings = [];
  const googleIdx = text.search(/fonts\.googleapis\.com/i);
  if (googleIdx >= 0) {
    findings.push({
      file: relFile,
      line: lineOf(text, googleIdx),
      summary: 'Google Fonts reference',
    });
  }

  const cssFamilyRe = /font-family\s*:\s*([^;]+)/gi;
  let match;
  while ((match = cssFamilyRe.exec(text))) {
    const raw = match[1].trim();
    if (isAllowedFamily(raw)) continue;
    findings.push({
      file: relFile,
      line: lineOf(text, match.index),
      summary: `font-family ${raw.slice(0, 120)}`,
    });
  }

  const jsFamilyRe = /fontFamily\s*[:=]/g;
  while ((match = jsFamilyRe.exec(text))) {
    const slice = text.slice(match.index, match.index + 280);
    for (const quoted of slice.matchAll(/(['"`])([^'"`]+)\1/g)) {
      const val = quoted[2];
      if (!looksLikeFontStack(val)) continue;
      if (isAllowedFamily(val)) continue;
      findings.push({
        file: relFile,
        line: lineOf(text, match.index),
        summary: `fontFamily ${val.slice(0, 120)}`,
      });
    }
  }

  const tokenRe = /--[a-z0-9-]*font-family[a-z0-9-]*\s*:\s*([^;}]+)/gi;
  while ((match = tokenRe.exec(text))) {
    const raw = match[1].trim();
    if (isAllowedFamily(raw)) continue;
    findings.push({
      file: relFile,
      line: lineOf(text, match.index),
      summary: `font token ${match[0].slice(0, 120)}`,
    });
  }

  return findings;
}

export function collectTypographyViolations() {
  const files = [];
  for (const root of SCAN_ROOTS) {
    listFiles(path.join(repoRoot, root), files);
  }
  const findings = [];
  for (const abs of files) {
    const rel = toRel(abs);
    if (SKIP_FILES.has(rel)) continue;
    if (!FILE_RE.test(rel)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    findings.push(...scanTypographySource(text, rel));
  }
  return findings;
}
