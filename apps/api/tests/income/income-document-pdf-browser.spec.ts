/**
 * P0 — Chromium/PDF engine resolution + install contract (no live browser required).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  pdfEngineCapabilityFromResolution,
  resolvePdfBrowserExecutable,
} from '../../src/domains/income/income-document-pdf-browser.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const rendererSource = readFileSync(
  join(dir, '../../src/domains/income/income-document-pdf.renderer.ts'),
  'utf8',
);
const browserServiceSource = readFileSync(
  join(dir, '../../src/domains/income/income-document-pdf-browser.service.ts'),
  'utf8',
);
const ensureScriptSource = readFileSync(
  join(dir, '../../scripts/ensure-puppeteer-chrome.mjs'),
  'utf8',
);
const indexSource = readFileSync(join(dir, '../../src/index.ts'), 'utf8');
const ownerSystemHealthServiceSource = readFileSync(
  join(dir, '../../src/domains/owner-system-health/owner-system-health.service.ts'),
  'utf8',
);
const issueSource = readFileSync(
  join(dir, '../../src/domains/income/income-document-issue.service.ts'),
  'utf8',
);
const pdfServiceSource = readFileSync(
  join(dir, '../../src/domains/income/income-document-pdf.service.ts'),
  'utf8',
);
const issuedViewSource = readFileSync(
  join(dir, '../../src/domains/income/income-issued-document-view.service.ts'),
  'utf8',
);
const emailPureSource = readFileSync(
  join(dir, '../../src/domains/income/income-document-email-delivery.pure.ts'),
  'utf8',
);

test('A: configured PUPPETEER_EXECUTABLE_PATH wins when path exists', () => {
  const resolved = resolvePdfBrowserExecutable({
    envPuppeteerExecutablePath: '/configured/chrome',
    envChromiumPath: '/other/chromium',
    puppeteerExecutablePath: '/puppeteer/cache/chrome',
    systemCandidates: ['/usr/bin/google-chrome'],
    pathExists: (p) => p === '/configured/chrome',
  });
  assert.equal(resolved.source, 'env_puppeteer_executable_path');
  assert.equal(resolved.path, '/configured/chrome');
  assert.equal(resolved.path_exists, true);
  assert.equal(pdfEngineCapabilityFromResolution(resolved), 'ok');
});

test('A2: CHROMIUM_PATH used when PUPPETEER_EXECUTABLE_PATH missing', () => {
  const resolved = resolvePdfBrowserExecutable({
    envPuppeteerExecutablePath: null,
    envChromiumPath: '/env/chromium',
    puppeteerExecutablePath: '/puppeteer/cache/chrome',
    systemCandidates: [],
    pathExists: (p) => p === '/env/chromium',
  });
  assert.equal(resolved.source, 'env_chromium_path');
  assert.equal(resolved.path, '/env/chromium');
  assert.equal(resolved.path_exists, true);
});

test('B: missing executable produces unavailable capability and clear engine error in renderer', () => {
  const resolved = resolvePdfBrowserExecutable({
    envPuppeteerExecutablePath: '/missing/chrome',
    envChromiumPath: null,
    puppeteerExecutablePath: null,
    systemCandidates: [],
    pathExists: () => false,
  });
  assert.equal(resolved.path_exists, false);
  assert.equal(pdfEngineCapabilityFromResolution(resolved), 'unavailable');
  assert.match(rendererSource, /Unified PDF render unavailable/);
  assert.match(rendererSource, /source=\$\{resolution\.source\}/);
});

test('C: Puppeteer launch receives executablePath when resolved', () => {
  const poolSource = readFileSync(
    join(dir, '../../src/domains/income/income-document-pdf-browser-pool.ts'),
    'utf8',
  );
  assert.match(poolSource, /puppeteer\.launch\(\{/);
  assert.match(poolSource, /executablePath,/);
  assert.match(poolSource, /getSharedPdfBrowser/);
  assert.match(rendererSource, /renderWithPuppeteer\(fullHtml, executablePath\)/);
  assert.match(rendererSource, /resolvePdfBrowserForLaunch/);
  assert.match(rendererSource, /renderHtmlWithSharedPuppeteer/);
  assert.doesNotMatch(rendererSource, /await browser\.close\(\)/);
});

test('shared Chromium: one browser, per-PDF page closed in finally, recreate on disconnect', () => {
  const poolSource = readFileSync(
    join(dir, '../../src/domains/income/income-document-pdf-browser-pool.ts'),
    'utf8',
  );
  assert.match(poolSource, /let pooled: PooledBrowser \| null = null/);
  assert.match(poolSource, /browser\.newPage\(\)/);
  assert.match(poolSource, /if \(page\) await page\.close\(\)/);
  assert.match(poolSource, /event: 'disconnected'/);
  assert.match(poolSource, /if \(pooled\?\.browser === browser\) pooled = null/);
  assert.match(poolSource, /MAX_CONCURRENT_PAGES = 2/);
  assert.match(poolSource, /PDF_PAGE_WAIT_MS = 20_000/);
  assert.match(poolSource, /needsWebFonts/);
  assert.match(poolSource, /pdf_page_slot_busy/);
  assert.doesNotMatch(poolSource, /pooled = null;\s*console\.error/);
});

test('D: Issue does not await synchronous PDF render', () => {
  assert.match(issueSource, /scheduleIncomeDocumentPdfRender/);
  assert.doesNotMatch(issueSource, /await\s+renderIncomeDocumentPdf\s*\(/);
  assert.doesNotMatch(issueSource, /await\s+renderIncomeDocumentPdfBufferFromHtml\s*\(/);
});

test('E: issued HTML viewer does not import Chromium/PDF renderer', () => {
  assert.doesNotMatch(issuedViewSource, /income-document-pdf\.renderer/);
  assert.doesNotMatch(issuedViewSource, /puppeteer/);
  assert.doesNotMatch(issuedViewSource, /CHROMIUM_PATH/);
});

test('F: Email send is gated on canonical pdf_asset_id, not stale render status', () => {
  assert.match(emailPureSource, /assertIncomeDocumentReadyForEmailSend/);
  assert.match(emailPureSource, /hasCanonicalIncomeDocumentPdfAsset/);
  assert.match(emailPureSource, /Document PDF attachment is not available/);
  assert.doesNotMatch(emailPureSource, /pdf_render_status !== 'rendered'/);
});

test('G: retry / schedule can transition failed → pending → render path', () => {
  assert.match(pdfServiceSource, /pdf_render_status !== 'pending'/);
  assert.match(pdfServiceSource, /pdf_render_status: 'pending'/);
  assert.match(pdfServiceSource, /void renderIncomeDocumentPdf/);
  assert.match(pdfServiceSource, /pdf_render_status: 'rendered'/);
  assert.match(pdfServiceSource, /pdf_render_status: 'failed'/);
});

test('install script hard-fails when browser required', () => {
  assert.match(ensureScriptSource, /RENDER === 'true'/);
  assert.match(ensureScriptSource, /NODEXPRO_REQUIRE_PDF_BROWSER/);
  assert.match(ensureScriptSource, /process\.exit\(1\)/);
  assert.match(ensureScriptSource, /PUPPETEER_CACHE_DIR/);
  assert.match(ensureScriptSource, /\.cache.*puppeteer/);
});

test('startup / health observe pdf engine without launching Chrome on health', () => {
  const healthSlice = indexSource.slice(
    indexSource.indexOf("app.get('/api/v1/health'"),
    indexSource.indexOf("app.use('/api/v1/public'"),
  );
  assert.match(indexSource, /logPdfEngineStartupProbe/);
  assert.doesNotMatch(indexSource, /warmupSharedPdfBrowser/);
  assert.doesNotMatch(healthSlice, /pdf_engine/);
  assert.doesNotMatch(healthSlice, /getSharedPdfBrowser/);
  assert.match(ownerSystemHealthServiceSource, /pdf_engine:/);
  assert.match(ownerSystemHealthServiceSource, /never launches Chrome/);
  assert.match(browserServiceSource, /pdf_engine_available/);
  assert.match(browserServiceSource, /browser_source/);
  assert.match(browserServiceSource, /browser_path_exists/);
  assert.doesNotMatch(browserServiceSource, /\.launch\(/);
});

test('puppeteer.executablePath preferred over system when env unset', () => {
  const resolved = resolvePdfBrowserExecutable({
    envPuppeteerExecutablePath: null,
    envChromiumPath: null,
    puppeteerExecutablePath: '/cache/chrome-for-testing',
    systemCandidates: ['/usr/bin/google-chrome'],
    pathExists: (p) => p === '/cache/chrome-for-testing',
  });
  assert.equal(resolved.source, 'puppeteer_executable_path');
  assert.equal(resolved.path, '/cache/chrome-for-testing');
});

test('Puppeteer 25 async executablePath is awaited by runtime and install probe', () => {
  assert.match(browserServiceSource, /const path = await executablePathFn\(\)/);
  assert.match(ensureScriptSource, /await puppeteer\.executablePath\(\)/);
});
