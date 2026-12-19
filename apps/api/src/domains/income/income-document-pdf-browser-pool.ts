/**
 * Shared Chromium for HTML→PDF. Launching a new browser per request is the 10–29s bottleneck.
 * Pages are created per render and closed; the browser process is reused until it disconnects.
 */

type PuppeteerPage = {
  setContent: (html: string, options: { waitUntil: 'domcontentloaded' }) => Promise<void>;
  evaluate: (pageFunction: () => Promise<unknown>) => Promise<unknown>;
  pdf: (options: {
    format: 'A4';
    printBackground: boolean;
    preferCSSPageSize: boolean;
    scale: number;
    margin: { top: string; right: string; bottom: string; left: string };
  }) => Promise<Uint8Array | Buffer>;
  close: () => Promise<void>;
};

type PuppeteerBrowser = {
  connected?: boolean;
  newPage: () => Promise<PuppeteerPage>;
  on: (event: 'disconnected', listener: () => void) => void;
  close: () => Promise<void>;
};

type PooledBrowser = {
  executablePath: string;
  browser: PuppeteerBrowser;
};

let pooled: PooledBrowser | null = null;
let launching: Promise<PuppeteerBrowser> | null = null;
let activePages = 0;
const MAX_CONCURRENT_PAGES = 2;
const PDF_PAGE_WAIT_MS = 20_000;
const pageWaiters: Array<() => void> = [];

function acquirePdfPageSlot(): Promise<void> {
  if (activePages < MAX_CONCURRENT_PAGES) {
    activePages += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const waiter = () => {
      clearTimeout(timer);
      activePages += 1;
      resolve();
    };
    const timer = setTimeout(() => {
      const idx = pageWaiters.indexOf(waiter);
      if (idx >= 0) pageWaiters.splice(idx, 1);
      reject(new Error('pdf_page_slot_busy'));
    }, PDF_PAGE_WAIT_MS);
    pageWaiters.push(waiter);
  });
}

function releasePdfPageSlot(): void {
  activePages = Math.max(0, activePages - 1);
  const next = pageWaiters.shift();
  if (next) next();
}

const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--font-render-hinting=none',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-default-apps',
];

function isConnected(browser: PuppeteerBrowser | null | undefined): boolean {
  if (!browser) return false;
  return browser.connected !== false;
}

async function launchBrowser(executablePath: string): Promise<PuppeteerBrowser> {
  const puppeteer = await import('puppeteer');
  const browser = (await puppeteer.launch({
    headless: true,
    executablePath,
    args: LAUNCH_ARGS,
  })) as unknown as PuppeteerBrowser;
  browser.on('disconnected', () => {
    if (pooled?.browser === browser) pooled = null;
  });
  return browser;
}

export async function getSharedPdfBrowser(executablePath: string): Promise<PuppeteerBrowser> {
  if (pooled && pooled.executablePath === executablePath && isConnected(pooled.browser)) {
    return pooled.browser;
  }
  if (pooled) {
    const previous = pooled;
    pooled = null;
    await previous.browser.close().catch(() => undefined);
  }
  if (launching) return launching;
  launching = launchBrowser(executablePath);
  try {
    const browser = await launching;
    pooled = { executablePath, browser };
    return browser;
  } finally {
    launching = null;
  }
}

export async function renderHtmlWithSharedPuppeteer(
  fullHtml: string,
  executablePath: string,
): Promise<Buffer | null> {
  const started = Date.now();
  let page: PuppeteerPage | null = null;
  let slotHeld = false;
  const needsWebFonts = /@font-face|fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(fullHtml);
  const hadPooled = Boolean(pooled && pooled.executablePath === executablePath && isConnected(pooled.browser));
  try {
    const slotStarted = Date.now();
    await acquirePdfPageSlot();
    slotHeld = true;
    const slotMs = Date.now() - slotStarted;
    const browserStarted = Date.now();
    const browser = await getSharedPdfBrowser(executablePath);
    const browserMs = Date.now() - browserStarted;
    page = await browser.newPage();
    const contentStarted = Date.now();
    await page.setContent(fullHtml, { waitUntil: 'domcontentloaded' });
    const contentMs = Date.now() - contentStarted;
    let fontsMs = 0;
    if (needsWebFonts) {
      const fontsStarted = Date.now();
      await page.evaluate(async () => {
        try {
          await Promise.race([
            document.fonts.ready,
            new Promise((resolve) => setTimeout(resolve, 2_000)),
          ]);
        } catch {
          /* fonts optional for PDF */
        }
      });
      fontsMs = Date.now() - fontsStarted;
    }
    const renderStarted = Date.now();
    const pdfBytes = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      scale: 1,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
    const renderMs = Date.now() - renderStarted;
    console.info('[income-pdf] shared puppeteer render', {
      ms: Date.now() - started,
      slot_ms: slotMs,
      browser_ms: browserMs,
      content_ms: contentMs,
      fonts_ms: fontsMs,
      render_ms: renderMs,
      reused: hadPooled,
      web_fonts: needsWebFonts,
    });
    return Buffer.from(pdfBytes);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    const message = err instanceof Error ? err.message : String(err);
    if (code === 'ERR_MODULE_NOT_FOUND' || message.includes("Cannot find package 'puppeteer'")) {
      return null;
    }
    if (pooled && !isConnected(pooled.browser)) {
      pooled = null;
    }
    console.error('[income-pdf] shared puppeteer render failed; trying CLI fallback', {
      message,
      executablePath,
      ms: Date.now() - started,
    });
    return null;
  } finally {
    if (page) await page.close().catch(() => undefined);
    if (slotHeld) releasePdfPageSlot();
  }
}

export async function resetSharedPdfBrowserForTests(): Promise<void> {
  const current = pooled;
  pooled = null;
  launching = null;
  activePages = 0;
  pageWaiters.length = 0;
  if (current) await current.browser.close().catch(() => undefined);
}
