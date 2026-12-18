/**
 * GitHub Actions YAML sanity check. Catches the class of bug that ended the
 * `run: |` block when a later line lost indent (`Time:` at column 0).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  '.github/workflows/resilience-availability.yml',
  '.github/workflows/architecture-enforcer.yml',
  '.github/workflows/work-engine-scheduler.yml',
];

function leadingSpaces(line) {
  const match = line.match(/^[ ]*/);
  return match ? match[0].length : 0;
}

function validateFile(rel) {
  const abs = join(root, rel);
  const text = readFileSync(abs, 'utf8');
  if (text.includes('\t')) {
    throw new Error(`${rel}: tabs are not allowed in GitHub workflow YAML`);
  }
  const lines = text.split(/\r?\n/);
  const errors = [];
  let inRun = false;
  let runIndent = 0;
  let contentIndent = null;
  let runStart = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const n = i + 1;
    const indent = leadingSpaces(line);
    const trimmed = line.trim();
    if (!inRun) {
      if (/^run:\s*\|[+-]?\s*$/.test(trimmed) || /:\s*run:\s*\|[+-]?\s*$/.test(line.trim()) || trimmed === 'run: |') {
        inRun = true;
        runIndent = indent;
        contentIndent = null;
        runStart = n;
      }
      continue;
    }
    if (trimmed === '') continue;
    if (contentIndent == null) {
      if (indent <= runIndent) {
        errors.push(`${rel}:${n}: run block starting at ${runStart} has no indented body`);
        inRun = false;
        continue;
      }
      contentIndent = indent;
      continue;
    }
    if (indent < contentIndent && indent <= runIndent) {
      inRun = false;
      i -= 1;
      continue;
    }
    if (indent < contentIndent) {
      errors.push(
        `${rel}:${n}: line is less indented than the run: | body (GitHub treats this as a new YAML key; seen: ${JSON.stringify(trimmed.slice(0, 40))})`,
      );
      inRun = false;
    }
  }
  return errors;
}

const all = files.flatMap(validateFile);
if (all.length) {
  console.error(all.join('\n'));
  process.exit(1);
}
console.log(`gha-yaml-ok files=${files.length}`);
