/**
 * Typography Guard — Arial is the only web UI text font.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const webRoot = join(dir, '..');
const repoRoot = join(webRoot, '..', '..');
const guard = await import(pathToFileURL(join(repoRoot, 'scripts/arial-typography-guard.mjs')).href);

test('App loads the global Arial typography source first', () => {
  const app = readFileSync(join(webRoot, 'src/App.tsx'), 'utf8');
  const tokens = readFileSync(join(webRoot, 'src/styles/nx-typography.css'), 'utf8');
  assert.match(app, /import '\.\/styles\/nx-typography\.css'/);
  assert.ok(app.indexOf("import './styles/nx-typography.css'") < app.indexOf('from \'react\''));
  assert.match(tokens, /--nx-font-family:\s*Arial/);
  assert.match(tokens, /font-family:\s*var\(--nx-font-family\)/);
  assert.match(tokens, /src:\s*local\("Arial"\)/);
  assert.match(tokens, /font-weight:\s*100 599/);
  assert.match(tokens, /font-weight:\s*600 900/);
  assert.match(tokens, /input::-webkit-datetime-edit/);
  const html = readFileSync(join(webRoot, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /fonts\.googleapis\.com/);
});

test('Typography Guard finds no non-Arial UI text fonts', () => {
  const findings = guard.collectTypographyViolations();
  assert.deepEqual(findings, [], findings.map((f) => `${f.file}:${f.line} ${f.summary}`).join('\n'));
});
