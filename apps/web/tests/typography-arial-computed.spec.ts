/**
 * Computed font-family on real page CSS must be Arial at desktop and mobile, HE and EN.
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
const webSrc = join(dir, '../src');
const styles = join(webSrc, 'styles');
const tokens = join(webSrc, 'templates/template-1');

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

const CSS = `
  <link rel="stylesheet" href="${href(join(styles, 'nx-typography.css'))}" />
  <link rel="stylesheet" href="${href(join(tokens, 'tokens.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-client-operations-shell.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-glass-surface.css'))}" />
  <link rel="stylesheet" href="${href(join(webSrc, 'components/users-roles/UsersRoles.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-clients.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-landing.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-public-shell.css'))}" />
  <link rel="stylesheet" href="${href(join(webSrc, 'pages/owner-modules/nx-owner-modules.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-mobile-office.css'))}" />
`;

function pageHtml(lang: 'he' | 'en'): string {
  const dirAttr = lang === 'he' ? 'rtl' : 'ltr';
  const title = lang === 'he' ? 'משתמשים והרשאות' : 'Users & Roles';
  const invite = lang === 'he' ? 'הזמנת משתמש' : 'Invite member';
  return `<!doctype html>
<html lang="${lang}" dir="${dirAttr}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${CSS}
</head>
<body>
  <div class="t1-appShell t1-appShell--client-operations t1-appShell--users-roles" style="display:flex">
    <div class="t1-shellColumn" style="flex:1">
      <main class="t1-pageMain">
        <div class="nx-ur-page nx-office-ocean">
          <h1 class="nx-ur-page__title">${title}</h1>
          <button type="button" class="nx-btn nx-ur-btn nx-ur-btn--primary">${invite}</button>
          <input class="nx-glass-input" value="example@office.com" />
        </div>
      </main>
    </div>
  </div>
  <section class="nx-landing">
    <h2 class="nx-public-header__wordmark">NodexPro</h2>
    <p class="nx-landing__lead">lead</p>
  </section>
  <div class="nx-owner-shell">
    <h1 class="nx-owner-shell__brand">Owner</h1>
  </div>
</body>
</html>`;
}

const MEASURE = `(() => {
  const nodes = [
    document.body,
    document.querySelector('.t1-appShell'),
    document.querySelector('.nx-ur-page__title'),
    document.querySelector('button'),
    document.querySelector('input'),
    document.querySelector('.nx-landing'),
    document.querySelector('.nx-public-header__wordmark'),
    document.querySelector('.nx-owner-shell'),
    document.querySelector('.nx-owner-shell__brand'),
  ];
  return nodes.map((node) => ({
    tag: node ? node.className || node.tagName : 'missing',
    family: node ? getComputedStyle(node).fontFamily : null,
  }));
})()`;

async function withBrowser(run) {
  const browser = chromePath();
  assert.ok(browser, 'Chrome or Edge is required');
  const root = mkdtempSync(join(tmpdir(), 'nx-arial-'));
  const htmlPath = join(root, 'page.html');
  const port = await new Promise((resolve, reject) => {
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
  const pending = new Map();
  let nextId = 1;
  try {
    let version = null;
    for (let attempt = 0; attempt < 40 && !version; attempt += 1) {
      try {
        version = await fetch(`http://127.0.0.1:${port}/json/version`).then((response) => response.json());
      } catch {
        await delay(150);
      }
    }
    assert.ok(version, 'browser debug port did not open');
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('browser socket failed')));
    });
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id || !pending.has(message.id)) return;
      const item = pending.get(message.id);
      pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
    });
    const send = (method, params = {}, sessionId) => {
      const id = nextId;
      nextId += 1;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 15_000);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    };
    const created = await send('Target.createTarget', { url: 'about:blank' });
    const attached = await send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
    const sessionId = attached.sessionId;
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    const evaluate = async (expression) => {
      const evaluated = await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId);
      return evaluated.result.value;
    };
    const resize = async (width, height) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width <= 768,
      }, sessionId);
      await delay(150);
    };
    const load = async (html) => {
      writeFileSync(htmlPath, html);
      await send('Page.navigate', { url: pathToFileURL(htmlPath).href }, sessionId);
      await delay(400);
    };
    const result = await run({ evaluate, resize, load });
    ws.close();
    return result;
  } finally {
    proc.kill();
  }
}

function assertArial(rows, tag) {
  assert.ok(rows.length > 0, `${tag} no nodes`);
  for (const row of rows) {
    assert.ok(row.family, `${tag} missing font on ${row.tag}`);
    assert.match(row.family, /arial/i, `${tag} ${row.tag} font ${row.family}`);
    assert.doesNotMatch(
      row.family,
      /Inter|Heebo|Manrope|Sora|Roboto|Segoe|system-ui|ui-sans-serif/i,
      `${tag} ${row.tag} still uses ${row.family}`,
    );
  }
}

test('computed font is Arial on office, landing and owner at 360/1280 HE/EN', { timeout: 90_000 }, async () => {
  await withBrowser(async ({ evaluate, resize, load }) => {
    for (const lang of ['he', 'en']) {
      for (const [width, height] of [[360, 640], [1280, 720]]) {
        await resize(width, height);
        await load(pageHtml(lang));
        const rows = await evaluate(MEASURE);
        assertArial(rows, `${lang} ${width}px`);
      }
    }
  });
});
