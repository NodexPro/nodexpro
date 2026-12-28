/**
 * Rendered Fonts (CSS.getPlatformFontsForNode) on the real פרטי לקוח card.
 * Computed font-family: Arial is not enough — Chrome was painting Segoe UI
 * at weights 500/600 and the native date placeholder.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const webSrc = join(dir, '../src');
const styles = join(webSrc, 'styles');
const shotDir = join(
  process.env.USERPROFILE ?? tmpdir(),
  '.grok/agent-host-daemon/projects/C-Users-hatoo-AppData-Local-Temp-nx-ni-100-102-row-tone/agent-tools/arial-probe',
);

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter((value) => Boolean(value));
  return candidates.find((path) => existsSync(path)) ?? null;
}

function href(path) {
  return pathToFileURL(path).href;
}

const CSS = [
  'nx-typography.css',
  'nx-modal.css',
  'nx-workspace-modal-premium.css',
  'nx-workspace-nested-dialogs.css',
  'nx-client-operations-shell.css',
].map((name) => `<link rel="stylesheet" href="${href(join(styles, name))}" />`).join('\n');

function cardHtml(lang) {
  const dirAttr = lang === 'he' ? 'rtl' : 'ltr';
  const tab = lang === 'he' ? 'פרטי לקוח' : 'Client details';
  const nameLabel = lang === 'he' ? 'שם לקוח' : 'Client name';
  const nameValue = lang === 'he' ? 'לקוח בדיקה' : 'Test client';
  const idLabel = lang === 'he' ? 'ת.ז / ח.פ' : 'Tax ID';
  const typeLabel = lang === 'he' ? 'סוג עסק' : 'Business type';
  const typeValue = lang === 'he' ? 'חברה' : 'Company';
  const startedLabel = lang === 'he' ? 'תאריך תחילת טיפול' : 'Start date';
  return `<!doctype html>
<html lang="${lang}" dir="${dirAttr}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${CSS}
  <link rel="stylesheet" href="${href(join(webSrc, 'templates/template-1/tokens.css'))}" />
</head>
<body>
  <div class="t1-appShell t1-appShell--client-operations">
    <div class="nx-modal-overlay">
      <div class="nx-modal nx-workspace-modal">
        <div class="nx-workspace-panel-root">
          <div class="nx-workspace-header">
            <div class="nx-workspace-header-left">
              <span class="nx-workspace-logo-text" data-probe="header">Nodex<span class="nx-workspace-logo-text-pro">Pro</span></span>
            </div>
            <button type="button" class="nx-workspace-close" data-probe="close">×</button>
          </div>
          <div class="nx-workspace-tabs-bar" role="tablist">
            <button type="button" class="nx-workspace-tab-link nx-workspace-tab-link-active" data-probe="tab">${tab}</button>
            <button type="button" class="nx-workspace-tab-link">${lang === 'he' ? 'מיסים' : 'Taxes'}</button>
          </div>
          <div class="nx-workspace-content">
            <div class="client-profile-card" data-probe="card">
              <div class="client-profile-grid">
                <div class="client-field">
                  <div class="client-field-label" data-probe="label">${nameLabel}</div>
                  <div class="client-field-box">
                    <input class="client-field-box-input" data-probe="input-he" value="${nameValue}" style="border:none;background:transparent;padding:0;width:100%;outline:none;font:inherit" />
                  </div>
                </div>
                <div class="client-field">
                  <div class="client-field-label">${idLabel}</div>
                  <div class="client-field-box">
                    <input class="client-field-box-input" data-probe="input-lat" value="123456789" style="border:none;background:transparent;padding:0;width:100%;outline:none;font:inherit" />
                  </div>
                </div>
                <div class="client-field">
                  <div class="client-field-label">${typeLabel}</div>
                  <div class="client-field-box">
                    <select data-probe="select" style="border:none;background:transparent;padding:0;width:100%;outline:none;font:inherit;appearance:none">
                      <option selected>${typeValue}</option>
                    </select>
                  </div>
                </div>
                <div class="client-field">
                  <div class="client-field-label">${startedLabel}</div>
                  <div class="client-field-box">
                    <input type="date" data-probe="date" value="" style="border:none;background:transparent;padding:0;width:100%;outline:none;font:inherit" />
                  </div>
                </div>
                <div class="client-field">
                  <div class="client-field-label">${lang === 'he' ? 'תאריך סיום טיפול' : 'End date'}</div>
                  <div class="client-field-box">
                    <input type="date" data-probe="date-filled" value="2026-01-01" style="border:none;background:transparent;padding:0;width:100%;outline:none;font:inherit" />
                  </div>
                </div>
                <div class="client-field">
                  <div class="client-field-label">${lang === 'he' ? 'אימייל' : 'Email'}</div>
                  <div class="client-field-box">
                    <input data-probe="email" value="test@nodex.com" style="border:none;background:transparent;padding:0;width:100%;outline:none;font:inherit" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

const SELECTORS = [
  '[data-probe="header"]',
  '[data-probe="tab"]',
  '[data-probe="label"]',
  '[data-probe="input-he"]',
  '[data-probe="input-lat"]',
  '[data-probe="select"]',
  '[data-probe="date"]',
  '[data-probe="date-filled"]',
  '[data-probe="email"]',
];

const FORBIDDEN = /segoe|roboto|heebo|inter|manrope|sora|tahoma|nirmala|david|narkisim|times|georgia|noto|ui-sans|system-ui/i;

async function withBrowser(run) {
  const browser = chromePath();
  assert.ok(browser, 'Chrome or Edge is required');
  const root = mkdtempSync(join(tmpdir(), 'nx-arial-card-'));
  const htmlPath = join(root, 'card.html');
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
        const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 20_000);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    };
    const created = await send('Target.createTarget', { url: 'about:blank' });
    const attached = await send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
    const sessionId = attached.sessionId;
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('DOM.enable', {}, sessionId);
    await send('CSS.enable', {}, sessionId);
    const result = await run({
      send,
      sessionId,
      htmlPath,
      async resize(width, height) {
        await send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: width <= 768,
        }, sessionId);
        await delay(120);
      },
      async load(html) {
        writeFileSync(htmlPath, html);
        await send('Page.navigate', { url: pathToFileURL(htmlPath).href }, sessionId);
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const ready = await send(
            'Runtime.evaluate',
            { expression: 'document.readyState', returnByValue: true },
            sessionId,
          );
          if (ready.result?.value === 'complete') break;
          await delay(100);
        }
        await delay(200);
      },
    });
    ws.close();
    return result;
  } finally {
    proc.kill();
  }
}

async function readComputed(send, sessionId, selector) {
  const evaluated = await send(
    'Runtime.evaluate',
    {
      expression: `(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        if (!node) return null;
        const style = getComputedStyle(node);
        const edit = getComputedStyle(node, '::-webkit-datetime-edit');
        const year = getComputedStyle(node, '::-webkit-datetime-edit-year-field');
        return {
          'font-family': style.fontFamily,
          'font-weight': style.fontWeight,
          'font-style': style.fontStyle,
          'font-stretch': style.fontStretch,
          'font-size': style.fontSize,
          'datetime-edit-font-family': edit.fontFamily,
          'datetime-year-font-family': year.fontFamily,
        };
      })()`,
      returnByValue: true,
    },
    sessionId,
  );
  return evaluated.result?.value ?? null;
}

test('פרטי לקוח rendered fonts are Arial at 360/1280 HE/EN', { timeout: 120_000 }, async () => {
  mkdirSync(shotDir, { recursive: true });
  await withBrowser(async ({ send, sessionId, resize, load }) => {
    for (const lang of ['he', 'en']) {
      for (const [width, height] of [[360, 720], [1280, 900]]) {
        await resize(width, height);
        await load(cardHtml(lang));
        const doc = await send('DOM.getDocument', { depth: 0 }, sessionId);
        const rows = [];
        for (const selector of SELECTORS) {
          const queried = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector }, sessionId);
          assert.ok(queried.nodeId, `${lang} ${width} missing ${selector}`);
          const style = await readComputed(send, sessionId, selector);
          assert.ok(style, `${lang} ${width} missing computed ${selector}`);
          let fonts = [];
          for (let attempt = 0; attempt < 4 && fonts.length === 0; attempt += 1) {
            const platform = await send('CSS.getPlatformFontsForNode', { nodeId: queried.nodeId }, sessionId);
            fonts = platform.fonts ?? [];
            if (fonts.length === 0) await delay(120);
          }
          rows.push({ selector, computed: style, rendered: fonts });
          assert.match(style['font-family'], /arial/i, `${lang} ${width} ${selector} computed ${style['font-family']}`);
          assert.doesNotMatch(
            style['font-family'],
            FORBIDDEN,
            `${lang} ${width} ${selector} computed still ${style['font-family']}`,
          );
          if (selector.includes('date')) {
            assert.match(
              style['datetime-edit-font-family'],
              /arial/i,
              `${lang} ${width} ${selector} datetime-edit ${style['datetime-edit-font-family']}`,
            );
            assert.doesNotMatch(style['datetime-edit-font-family'], FORBIDDEN);
            assert.match(
              style['datetime-year-font-family'],
              /arial/i,
              `${lang} ${width} ${selector} datetime-year ${style['datetime-year-font-family']}`,
            );
          }
          if (fonts.length === 0 && selector.includes('date')) continue;
          assert.ok(fonts.length > 0, `${lang} ${width} ${selector} no rendered fonts`);
          for (const face of fonts) {
            assert.match(
              face.familyName,
              /arial/i,
              `${lang} ${width} ${selector} rendered ${face.familyName} (computed ${style['font-family']} weight ${style['font-weight']})`,
            );
            assert.doesNotMatch(
              face.familyName,
              FORBIDDEN,
              `${lang} ${width} ${selector} rendered forbidden ${face.familyName}`,
            );
          }
        }
        const label = rows.find((row) => row.selector === '[data-probe="label"]');
        const value = rows.find((row) => row.selector === '[data-probe="input-he"]');
        const tab = rows.find((row) => row.selector === '[data-probe="tab"]');
        assert.ok(label && value && tab);
        assert.equal(label.computed['font-weight'], '600', 'labels stay 600');
        assert.equal(value.computed['font-weight'], '500', 'field values stay 500');
        assert.match(String(tab.computed['font-weight']), /^(600|700)$/, 'tabs keep heading weight');
        assert.ok(
          parseFloat(label.computed['font-size']) < parseFloat(value.computed['font-size']),
          'label size stays smaller than field value size',
        );
        if (lang === 'he' && width === 1280) {
          const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
          writeFileSync(join(shotDir, 'after-client-card-he-1280.png'), Buffer.from(shot.data, 'base64'));
          writeFileSync(join(shotDir, 'after-client-card-he-1280.json'), JSON.stringify(rows, null, 2));
        }
      }
    }
  });
});
