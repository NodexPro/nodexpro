/**
 * Layout regression: Client Operations mobile chrome at 320/375/390/430.
 * Desktop 1280 remains a full working table with the module title.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const styles = join(dir, '../src/styles');
const tokens = join(dir, '../src/templates/template-1');

const MOBILE_VIEWPORTS = [
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 844],
  [400, 611],
  [430, 932],
  [768, 1024],
] as const;

function chromePath(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter((value): value is string => Boolean(value));
  return candidates.find((path) => existsSync(path)) ?? null;
}

function href(path: string): string {
  return pathToFileURL(path).href;
}

function kpiCards(labels: string[]): string {
  return labels
    .map(
      (label, index) =>
        `<button class="nx-co-sheet__reporting-kpi" type="button"><span class="nx-co-sheet__reporting-kpi-label">${label}</span><span class="nx-co-sheet__reporting-kpi-frac"><span class="is-submitted">${index}</span><span class="is-muted"> / 12</span></span></button>`,
    )
    .join('');
}

function fixtureHtml(lang: 'he' | 'en'): string {
  const dirAttr = lang === 'he' ? 'rtl' : 'ltr';
  const labels =
    lang === 'he'
      ? [
          'מע״מ',
          'מקדמות מס הכנסה',
          'ניכויי מס הכנסה',
          'ניכויי ביטוח לאומי',
          'משכורות',
          'ביטוח לאומי',
          'הצהרת הון',
        ]
      : [
          'VAT',
          'Income-tax advances',
          'Income-tax deductions',
          'NI deductions',
          'Payroll',
          'National Insurance',
          'Capital declaration',
        ];
  const notice =
    lang === 'he'
      ? 'טבלת העבודה המלאה זמינה בגרסת המחשב בלבד.'
      : 'The full working table is available on desktop only.';
  const title = lang === 'he' ? 'ניהול לקוחות' : 'Client Management';
  const tasks = lang === 'he' ? 'משימות' : 'Tasks';
  const filters = lang === 'he' ? 'סינון' : 'Filters';
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = String(index + 1).padStart(2, '0');
    return `<button class="nx-co-sheet__period-tab" type="button">${month}.26</button>`;
  }).join('');
  return `<!doctype html>
<html lang="${lang}" dir="${dirAttr}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="stylesheet" href="${href(join(tokens, 'tokens.css'))}" />
  <link rel="stylesheet" href="${href(join(tokens, 't1-sidebar-account.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-client-operations-shell.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-client-operations-spreadsheet.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-client-operations-todo.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-mobile-office.css'))}" />
</head>
<body>
  <div class="t1-appShell t1-appShell--client-operations" style="display:flex">
    <button class="t1-mobile-nav-toggle" type="button" aria-label="menu">
      <span class="t1-mobile-nav-toggle__bars" aria-hidden="true"><span></span><span></span><span></span></span>
    </button>
    <aside class="t1-sidebar t1-sidebar--mobile"><nav class="t1-sidebar__nav"></nav></aside>
    <div class="t1-shellColumn" style="flex:1; display:flex; flex-direction:column; min-width:0">
      <header class="nx-co-app-header" data-testid="client-operations-app-header">
        <div class="nx-co-app-header__title-wrap"><h1 class="nx-co-app-header__title">${title}</h1></div>
        <div class="nx-co-app-header__search-slot"></div>
        <div class="nx-co-app-header__end">
          <div class="nx-co-app-header__end-cluster">
            <button class="nx-co-app-header__todo-btn" type="button">${tasks}</button>
            <div class="nx-co-app-header__workspace">
              <select class="nx-co-app-header__workspace-select" aria-label="workspace">
                <option>Office</option>
                <option>Dana</option>
              </select>
            </div>
          </div>
        </div>
      </header>
      <main class="t1-pageMain">
        <div style="max-width:100%; margin:0 auto; width:100%; min-width:0; box-sizing:border-box">
        <div class="nx-co-route">
          <div class="nx-co-registry" data-testid="client-operations-spreadsheet">
            <div class="nx-co-sheet is-mobile-workspace is-mobile-filters-open">
              <section class="nx-co-registry__kpis" data-testid="client-operations-reporting-dashboard">
                <p class="nx-co-mobile-desktop-only" data-testid="client-operations-mobile-desktop-only" role="note">
                  <span class="nx-co-mobile-desktop-only__icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>
                  </span>
                  <span>${notice}</span>
                </p>
                <div class="nx-co-sheet__reporting-kpis">${kpiCards(labels)}</div>
              </section>
              <div class="nx-co-sheet__toolbar"><span>toolbar</span></div>
              <div class="nx-co-sheet__filter-bar" data-testid="client-operations-filter-bar">
                <button class="nx-co-sheet__btn nx-co-sheet__mobile-filters-toggle" type="button">${filters}</button>
                <div class="nx-co-sheet__filter-bar-scroll">
                  <label class="nx-co-sheet__filter-control"><span class="nx-co-sheet__filter-label">${lang === 'he' ? 'דיווח' : 'Reporting'}</span><select class="nx-co-sheet__filter-select"><option>all</option></select></label>
                  <label class="nx-co-sheet__filter-control"><span class="nx-co-sheet__filter-label">${lang === 'he' ? 'חומר' : 'Material'}</span><select class="nx-co-sheet__filter-select"><option>all</option></select></label>
                </div>
              </div>
              <div class="nx-co-sheet__workspace">
                <div class="nx-co-sheet__canvas">
                  <table class="nx-co-sheet__table"><thead><tr><th>client</th></tr></thead><tbody><tr><td>row</td></tr></tbody></table>
                </div>
              </div>
              <div class="nx-co-sheet__period-tabs" data-testid="client-operations-period-tabs">
                <label class="nx-co-sheet__work-year">
                  <span class="nx-co-sheet__work-year-label">${lang === 'he' ? 'שנת עבודה' : 'Work year'}</span>
                  <select class="nx-co-sheet__work-year-select" data-testid="client-operations-work-year-select">
                    <option>2026</option>
                  </select>
                </label>
                <label class="nx-co-sheet__reporting-period">
                  <span class="nx-co-sheet__work-year-label">${lang === 'he' ? 'תקופת דיווח' : 'Reporting period'}</span>
                  <select class="nx-co-sheet__work-year-select" data-testid="client-operations-reporting-period-select">
                    <option>12.26</option>
                  </select>
                </label>
                <div class="nx-co-sheet__period-tabs-scroll" role="tablist">${months}</div>
              </div>
            </div>
          </div>
        </div>
        </div>
      </main>
    </div>
  </div>
</body>
</html>`;
}

const MEASURE = `(() => {
  const sheet = document.querySelector('.nx-co-sheet');
  const workspace = document.querySelector('.nx-co-sheet__workspace');
  const toolbar = document.querySelector('.nx-co-sheet__toolbar');
  const titleWrap = document.querySelector('.nx-co-app-header__title-wrap');
  const searchSlot = document.querySelector('.nx-co-app-header__search-slot');
  const notice = document.querySelector('[data-testid="client-operations-mobile-desktop-only"]');
  const todo = document.querySelector('.nx-co-app-header__todo-btn');
  const workspaceSelect = document.querySelector('.nx-co-app-header__workspace-select');
  const filters = document.querySelector('[data-testid="client-operations-filter-bar"]');
  const tabs = document.querySelector('[data-testid="client-operations-period-tabs"]');
  const yearSelect = document.querySelector('[data-testid="client-operations-work-year-select"]');
  const periodSelect = document.querySelector('[data-testid="client-operations-reporting-period-select"]');
  const kpis = [...document.querySelectorAll('.nx-co-sheet__reporting-kpi')];
  const labels = [...document.querySelectorAll('.nx-co-sheet__reporting-kpi-label')];
  const fracs = [...document.querySelectorAll('.nx-co-sheet__reporting-kpi-frac')];
  const title = document.querySelector('.nx-co-app-header__title');
  const main = document.querySelector('.t1-pageMain');
  const header = document.querySelector('.nx-co-app-header');
  const burger = document.querySelector('.t1-mobile-nav-toggle');
  const titleBox = title?.getBoundingClientRect();
  const kpiRects = kpis.map((node) => {
    const box = node.getBoundingClientRect();
    return { w: box.width, h: box.height, t: box.top, l: box.left, r: box.right };
  });
  return {
    w: innerWidth,
    mq768: matchMedia('(max-width: 768px)').matches,
    sheets: document.styleSheets.length,
    docW: document.documentElement.scrollWidth,
    bodyOverflowX: getComputedStyle(document.body).overflowX,
    sheetOverflowX: sheet ? getComputedStyle(sheet).overflowX : null,
    workspaceDisplay: workspace ? getComputedStyle(workspace).display : null,
    toolbarDisplay: toolbar ? getComputedStyle(toolbar).display : null,
    titleDisplay: titleWrap ? getComputedStyle(titleWrap).display : null,
    searchDisplay: searchSlot ? getComputedStyle(searchSlot).display : null,
    noticeDisplay: notice ? getComputedStyle(notice).display : null,
    noticeVisible: notice ? notice.getBoundingClientRect().height > 0 : false,
    todoVisible: todo ? todo.getBoundingClientRect().height > 0 : false,
    selectVisible: workspaceSelect ? workspaceSelect.getBoundingClientRect().height > 0 : false,
    filtersVisible: filters ? filters.getBoundingClientRect().height > 0 : false,
    tabsVisible: tabs ? tabs.getBoundingClientRect().height > 0 : false,
    yearVisible: yearSelect ? yearSelect.getBoundingClientRect().height > 0 : false,
    periodVisible: periodSelect ? periodSelect.getBoundingClientRect().height > 0 : false,
    kpiCount: kpis.length,
    kpiRects,
    labelOverflow: labels.map((node) => node.scrollWidth - node.clientWidth),
    fracOverflow: fracs.map((node) => node.scrollWidth - node.clientWidth),
    pagePadL: main ? parseFloat(getComputedStyle(main).paddingLeft) : 0,
    pagePadR: main ? parseFloat(getComputedStyle(main).paddingRight) : 0,
    headerPadL: header ? parseFloat(getComputedStyle(header).paddingLeft) : 0,
    titleRight: titleBox?.right ?? 0,
    titleOverflow: title ? title.scrollWidth - title.clientWidth : 0,
    burgerLeft: burger ? burger.getBoundingClientRect().left : null,
  };
})()`;

const SCROLL = `(() => {
  const last = document.querySelectorAll('.nx-co-sheet__reporting-kpi')[6];
  const html = document.documentElement;
  const body = document.body;
  const shell = document.querySelector('.t1-appShell');
  const page = document.querySelector('.t1-pageMain');
  const route = document.querySelector('.nx-co-route');
  const sheet = document.querySelector('.nx-co-sheet');
  const before = last.getBoundingClientRect();
  const cs = (node) => (node ? getComputedStyle(node) : null);
  const scrollers = [html, body, shell, document.querySelector('.t1-shellColumn'), page, route, document.querySelector('.nx-co-registry'), sheet].filter(Boolean);
  for (const node of scrollers) node.scrollTop = node.scrollHeight;
  window.scrollTo(0, Math.max(html.scrollHeight, body.scrollHeight));
  last.scrollIntoView({ block: 'end', inline: 'nearest' });
  const after = last.getBoundingClientRect();
  return {
    htmlOverflowY: cs(html).overflowY,
    bodyOverflowY: cs(body).overflowY,
    shellOverflowY: cs(shell).overflowY,
    pageOverflowY: cs(page).overflowY,
    routeOverflowY: cs(route).overflowY,
    sheetOverflowY: cs(sheet).overflowY,
    htmlHeight: cs(html).height,
    shellMaxHeight: cs(shell).maxHeight,
    touchAction: cs(html).touchAction,
    lastBottomBefore: before.bottom,
    lastTopAfter: after.top,
    lastBottomAfter: after.bottom,
    lastReachable: after.bottom <= innerHeight + 2 && after.top < innerHeight,
    viewH: innerHeight,
    docScrollHeight: html.scrollHeight,
    docClientHeight: html.clientHeight,
    scrollY: window.scrollY || html.scrollTop,
    docW: html.scrollWidth,
    scrollX: window.scrollX,
    needsScroll: before.bottom > innerHeight + 2,
  };
})()`;

type Measure = {
  w: number;
  mq768: boolean;
  sheets: number;
  docW: number;
  workspaceDisplay: string | null;
  toolbarDisplay: string | null;
  titleDisplay: string | null;
  searchDisplay: string | null;
  noticeDisplay: string | null;
  noticeVisible: boolean;
  todoVisible: boolean;
  selectVisible: boolean;
  filtersVisible: boolean;
  tabsVisible: boolean;
  yearVisible: boolean;
  periodVisible: boolean;
  kpiCount: number;
  kpiRects: { w: number; h: number; t: number; l: number; r?: number }[];
  labelOverflow: number[];
  fracOverflow: number[];
  pagePadL: number;
  pagePadR: number;
  headerPadL: number;
  titleRight: number;
  titleOverflow: number;
  burgerLeft: number | null;
};

type ScrollMeasure = {
  htmlOverflowY: string;
  bodyOverflowY: string;
  shellOverflowY: string;
  pageOverflowY: string;
  routeOverflowY: string;
  sheetOverflowY: string;
  htmlHeight: string;
  shellMaxHeight: string;
  touchAction: string;
  lastBottomBefore: number;
  lastTopAfter: number;
  lastBottomAfter: number;
  lastReachable: boolean;
  viewH: number;
  docScrollHeight: number;
  docClientHeight: number;
  scrollY: number;
  docW: number;
  scrollX: number;
  needsScroll: boolean;
};

async function withBrowser<T>(
  run: (api: {
    evaluate: (expression: string) => Promise<unknown>;
    resize: (width: number, height: number, mobile?: boolean) => Promise<void>;
    load: (html: string) => Promise<void>;
  }) => Promise<T>,
): Promise<T> {
  const browser = chromePath();
  assert.ok(browser, 'Chrome or Edge is required to measure Client Operations mobile layout');
  const root = mkdtempSync(join(tmpdir(), 'nx-co-mobile-'));
  const htmlPath = join(root, 'fixture.html');
  const port = await new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const chosen = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(chosen));
    });
  });
  const proc = spawn(browser, [
    '--headless=new',
    '--disable-gpu',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(root, 'profile')}`,
    'about:blank',
  ], { stdio: 'ignore' });
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  let nextId = 1;
  try {
    let version: { webSocketDebuggerUrl: string } | null = null;
    for (let attempt = 0; attempt < 40 && !version; attempt += 1) {
      try {
        version = await fetch(`http://127.0.0.1:${port}/json/version`).then((response) => response.json());
      } catch {
        await delay(150);
      }
    }
    assert.ok(version, 'browser debug port did not open');
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('browser socket failed')));
    });
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (!message.id || !pending.has(message.id)) return;
      const item = pending.get(message.id)!;
      pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
    });
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => {
      const id = nextId;
      nextId += 1;
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 15_000);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    };
    const created = await send('Target.createTarget', { url: 'about:blank' }) as { targetId: string };
    const attached = await send('Target.attachToTarget', { targetId: created.targetId, flatten: true }) as { sessionId: string };
    const sessionId = attached.sessionId;
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    const evaluate = async (expression: string) => {
      const evaluated = await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId) as {
        result: { value: unknown };
      };
      return evaluated.result.value;
    };
    const resize = async (width: number, height: number, mobile = true) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile,
      }, sessionId);
      await delay(200);
    };
    const load = async (html: string) => {
      writeFileSync(htmlPath, html);
      await send('Page.navigate', { url: pathToFileURL(htmlPath).href }, sessionId);
      await delay(500);
    };
    const result = await run({ evaluate, resize, load });
    ws.close();
    return result;
  } finally {
    proc.kill();
  }
}

function assertMobileMeasure(box: Measure, width: number, lang: string) {
  const tag = `${lang} ${width}px w=${box.w} mq=${String(box.mq768)} sheets=${box.sheets}`;
  assert.equal(box.w, width, `${tag} viewport width`);
  assert.equal(box.mq768, true, `${tag} 768px media query not matching`);
  assert.ok(box.docW <= box.w + 1, `${tag} horizontal overflow (${box.docW} > ${box.w})`);
  assert.equal(box.workspaceDisplay, 'none', `${tag} working table still visible`);
  assert.equal(box.toolbarDisplay, 'none', `${tag} Excel toolbar still visible`);
  assert.notEqual(box.titleDisplay, 'none', `${tag} module title hidden`);
  assert.equal(box.searchDisplay, 'none', `${tag} header KPI slot still visible`);
  assert.equal(box.noticeVisible, true, `${tag} desktop-only notice missing`);
  assert.equal(box.todoVisible, true, `${tag} Tasks button missing`);
  assert.equal(box.selectVisible, true, `${tag} employee selector missing`);
  assert.equal(box.filtersVisible, true, `${tag} filters missing`);
  assert.equal(box.tabsVisible, true, `${tag} period tabs missing`);
  assert.equal(box.yearVisible, true, `${tag} work-year selector missing`);
  assert.equal(box.periodVisible, true, `${tag} reporting-period selector missing`);
  assert.equal(box.kpiCount, 7, `${tag} expected 7 aggregate KPI cards`);
  const widths = box.kpiRects.map((item) => item.w);
  const heights = box.kpiRects.map((item) => item.h);
  assert.ok(widths.every((item) => item > 80), `${tag} KPI too narrow ${widths.join(',')}`);
  const firstRow = box.kpiRects.filter((item) => Math.abs(item.t - box.kpiRects[0].t) < 2);
  assert.equal(firstRow.length, 2, `${tag} first KPI row is not two equal squares (${firstRow.length})`);
  assert.ok(Math.abs(firstRow[0].w - firstRow[1].w) <= 2, `${tag} KPI widths differ ${firstRow[0].w} vs ${firstRow[1].w}`);
  assert.ok(Math.abs(firstRow[0].h - firstRow[1].h) <= 2, `${tag} KPI heights differ ${firstRow[0].h} vs ${firstRow[1].h}`);
  assert.ok(
    box.kpiRects.every((item) => Math.abs(item.w - item.h) <= 3),
    `${tag} KPI not 1:1 ${widths.map((w, i) => `${w}x${heights[i]}`).join(',')}`,
  );
  const last = box.kpiRects[box.kpiRects.length - 1];
  assert.ok(Math.abs(last.w - firstRow[0].w) <= 2, `${tag} last KPI stretched ${last.w} vs ${firstRow[0].w}`);
  assert.ok(
    box.labelOverflow.every((item) => item <= 1),
    `${tag} KPI label clipped ${box.labelOverflow.join(',')}`,
  );
  assert.ok(
    box.fracOverflow.every((item) => item <= 1),
    `${tag} KPI value clipped ${box.fracOverflow.join(',')} heights=${heights.join(',')}`,
  );
  assert.ok(Math.abs(box.pagePadL - box.pagePadR) <= 1, `${tag} unequal page gutters ${box.pagePadL}/${box.pagePadR}`);
  assert.ok(box.pagePadL <= 12, `${tag} page-height hamburger strip ${box.pagePadL}`);
  assert.ok(box.headerPadL >= 50, `${tag} header hamburger clearance ${box.headerPadL}`);
  assert.ok(box.titleRight <= box.w + 1, `${tag} title exits viewport ${box.titleRight} > ${box.w}`);
  assert.ok(box.titleOverflow <= 1, `${tag} title text clipped ${box.titleOverflow}`);
  assert.ok(box.burgerLeft !== null && box.burgerLeft <= 12, `${tag} hamburger not physical-left ${box.burgerLeft}`);
  assert.ok(
    box.kpiRects.every((item) => (item.r ?? item.l + item.w) <= box.w + 1),
    `${tag} KPI exits viewport`,
  );
}

function assertMobileScroll(box: ScrollMeasure, width: number, lang: string) {
  const tag = `${lang} ${width}px scroll`;
  assert.notEqual(box.htmlOverflowY, 'hidden', `${tag} html overflow-y hidden`);
  assert.notEqual(box.bodyOverflowY, 'hidden', `${tag} body overflow-y hidden`);
  assert.notEqual(box.pageOverflowY, 'hidden', `${tag} page overflow-y hidden`);
  assert.notEqual(box.routeOverflowY, 'hidden', `${tag} route overflow-y hidden`);
  assert.notEqual(box.sheetOverflowY, 'hidden', `${tag} sheet overflow-y hidden`);
  assert.ok(['auto', 'scroll'].includes(box.htmlOverflowY), `${tag} html overflow-y ${box.htmlOverflowY}`);
  assert.ok(box.lastReachable, `${tag} last KPI unreachable after scroll bottom=${box.lastBottomAfter} view=${box.viewH} before=${box.lastBottomBefore} y=${box.scrollY}`);
  if (box.needsScroll) {
    assert.ok(box.scrollY > 0 || box.docScrollHeight > box.docClientHeight, `${tag} content taller than viewport but document did not scroll`);
  }
  assert.ok(box.docW <= width + 1, `${tag} horizontal overflow after vertical scroll (${box.docW} > ${width})`);
  assert.equal(box.scrollX, 0, `${tag} horizontal scroll ${box.scrollX}`);
}

test('mobile CO chrome at 320/375/390/430 hides the table and keeps equal KPI squares', { timeout: 90_000 }, async () => {
  await withBrowser(async ({ evaluate, resize, load }) => {
    for (const lang of ['he', 'en'] as const) {
      for (const [width, height] of MOBILE_VIEWPORTS) {
        await resize(width, height, false);
        await load(fixtureHtml(lang));
        const box = (await evaluate(MEASURE)) as Measure;
        assertMobileMeasure(box, width, lang);
        const scrolled = (await evaluate(SCROLL)) as ScrollMeasure;
        assertMobileScroll(scrolled, width, lang);
      }
    }
    await load(fixtureHtml('he'));
    await resize(1280, 720, false);
    const desktop = (await evaluate(MEASURE)) as Measure;
    assert.ok(desktop.docW <= desktop.w + 1, `desktop horizontal overflow (${desktop.docW} > ${desktop.w})`);
    assert.notEqual(desktop.workspaceDisplay, 'none', 'desktop working table hidden');
    assert.notEqual(desktop.toolbarDisplay, 'none', 'desktop Excel toolbar hidden');
    assert.notEqual(desktop.titleDisplay, 'none', 'desktop module title hidden');
    assert.equal(desktop.noticeVisible, false, 'desktop-only notice leaked onto desktop');
    const desktopFirstRow = desktop.kpiRects.filter((item) => Math.abs(item.t - desktop.kpiRects[0].t) < 2);
    assert.ok(desktopFirstRow.length >= 4, `desktop KPI row collapsed to ${desktopFirstRow.length}`);
    const desktopScroll = (await evaluate(`(() => ({
      htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
      shellOverflowY: getComputedStyle(document.querySelector('.t1-appShell')).overflowY,
      shellHeight: getComputedStyle(document.querySelector('.t1-appShell')).height,
    }))()`)) as { htmlOverflowY: string; shellOverflowY: string; shellHeight: string };
    assert.equal(desktopScroll.htmlOverflowY, 'hidden', 'desktop html overflow-y must stay locked');
    assert.equal(desktopScroll.shellOverflowY, 'hidden', 'desktop CO shell overflow-y must stay locked');
  });
});
