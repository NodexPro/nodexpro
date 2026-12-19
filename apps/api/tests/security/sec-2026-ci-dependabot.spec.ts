import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const ci = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
const dependabot = readFileSync(join(repoRoot, '.github/dependabot.yml'), 'utf8');
const gitignore = readFileSync(join(repoRoot, '.gitignore'), 'utf8');

test('SEC-2026 CI is a clean npm ci + production build + audit + npm sbom gate', () => {
  assert.match(ci, /npm ci/);
  assert.match(ci, /NODE_ENV: production/);
  assert.match(ci, /npm run build/);
  assert.match(ci, /npm audit --omit=dev --audit-level=high/);
  assert.match(ci, /npm sbom/);
  assert.match(ci, /git ls-files '\*\*\/node_modules\/\*\*'/);
  assert.doesNotMatch(ci, /snyk|socket\.dev|mend\.io|sonarcloud/i);
  assert.match(gitignore, /node_modules\//);
  assert.match(gitignore, /dist\//);
});

test('Dependabot is configured without automerge', () => {
  assert.match(dependabot, /package-ecosystem: npm/);
  assert.match(dependabot, /directory: \/apps\/api/);
  assert.match(dependabot, /directory: \/apps\/web/);
  assert.match(dependabot, /rebase-strategy: disabled/);
  assert.doesNotMatch(dependabot, /auto-merge|automerge/i);
});
