/**
 * Measure the real office CSS cascade (tokens + shell + page CSS + nx-mobile-office)
 * at production mobile widths. Markup uses the same classes as UsersRoles / Clients.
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

const VIEWPORTS = [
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

const SHARED_CSS = `
  <link rel="stylesheet" href="${href(join(tokens, 'tokens.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-client-operations-shell.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-modal.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-glass-surface.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-office-deep-ocean.css'))}" />
  <link rel="stylesheet" href="${href(join(webSrc, 'components/users-roles/UsersRoles.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-clients.css'))}" />
  <link rel="stylesheet" href="${href(join(styles, 'nx-mobile-office.css'))}" />
  <style>[data-testid="mobile-scroll-sentinel"]{height:2px;margin-top:900px}</style>
`;

function shellOpen(lang: 'he' | 'en'): string {
  const dirAttr = lang === 'he' ? 'rtl' : 'ltr';
  return `<!doctype html>
<html lang="${lang}" dir="${dirAttr}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${SHARED_CSS}
</head>
<body>
  <div class="t1-appShell t1-appShell--client-operations t1-appShell--users-roles" style="display:flex">
    <button class="t1-mobile-nav-toggle" type="button" aria-label="menu">
      <span class="t1-mobile-nav-toggle__bars" aria-hidden="true"><span></span><span></span><span></span></span>
    </button>
    <aside class="t1-sidebar t1-sidebar--mobile" id="t1-sidebar"><nav class="t1-sidebar__nav"></nav></aside>
    <div class="t1-shellColumn" style="flex:1; display:flex; flex-direction:column; min-width:0">
      <main class="t1-pageMain">
        <div style="max-width:100%; margin:0 auto; width:100%; min-width:0; box-sizing:border-box">`;
}

const SHELL_CLOSE = `
        </div>
      </main>
    </div>
  </div>
</body>
</html>`;

function usersHtml(lang: 'he' | 'en'): string {
  const title = lang === 'he' ? 'משתמשים והרשאות' : 'Users & Roles';
  const invite = lang === 'he' ? 'הזמנת משתמש' : 'Invite member';
  const send = lang === 'he' ? 'שליחת הזמנה' : 'Send invitation';
  const cancel = lang === 'he' ? 'ביטול' : 'Cancel';
  const email = lang === 'he' ? 'אימייל' : 'Email';
  const role = lang === 'he' ? 'תפקיד' : 'Role';
  const phone = lang === 'he' ? 'טלפון' : 'Phone';
  return `${shellOpen(lang)}
            <div class="nx-ur-page nx-office-ocean" dir="${lang === 'he' ? 'rtl' : 'ltr'}" lang="${lang}">
              <div class="nx-ur-page__head">
                <div>
                  <h1 class="nx-ur-page__title">${title}</h1>
                </div>
                <div class="nx-ur-page__actions">
                  <button type="button" class="nx-btn nx-ur-btn nx-ur-btn--primary">${invite}</button>
                </div>
              </div>
              <form class="nx-ur-invite-form">
                <label class="nx-ur-field nx-ur-invite-form__email">
                  <span>${email}</span>
                  <input type="email" dir="ltr" value="example@office.com" />
                </label>
                <label class="nx-ur-field nx-ur-invite-form__role">
                  <span>${role}</span>
                  <select><option>Admin</option></select>
                </label>
                <div class="nx-ur-invite-form__actions">
                  <button type="submit" class="nx-btn nx-ur-btn nx-ur-btn--primary">${send}</button>
                  <button type="button" class="nx-btn nx-ur-btn nx-ur-btn--secondary">${cancel}</button>
                </div>
              </form>
              <section class="nx-ur-owner">
                <div class="nx-ur-owner__row">
                  <div class="nx-ur-kv nx-ur-td--mobile-only" data-label="${email}">
                    <span class="nx-ur-ltr">owner.long.address@office-example.com</span>
                  </div>
                  <div class="nx-ur-owner__meta" data-label="${phone}">
                    <span class="nx-ur-ltr">+972-50-123-4567</span>
                  </div>
                </div>
              </section>
            </div>
            <div data-testid="mobile-scroll-sentinel">end</div>
${SHELL_CLOSE}`;
}

function clientsHtml(lang: 'he' | 'en'): string {
  const title = lang === 'he' ? 'לקוחות' : 'Clients';
  const search = lang === 'he' ? 'חיפוש' : 'Search';
  return `${shellOpen(lang)}
            <div class="nx-glass-page nx-glass-page--wide nx-clients nx-clients--deep-ocean nx-office-ocean" dir="${lang === 'he' ? 'rtl' : 'ltr'}" lang="${lang}">
              <h1 class="nx-glass-title">${title}</h1>
              <p class="nx-office-mobile-desktop-only" data-testid="clients-mobile-desktop-only" role="note">
                <span>desktop</span>
              </p>
              <section class="nx-glass-card">
                <div class="nx-clients-toolbar">
                  <div class="nx-clients-toolbar__row">
                    <input class="nx-glass-input nx-glass-input--inline nx-clients-toolbar__search" placeholder="${search}" />
                    <button type="button" class="nx-glass-btn nx-glass-btn--secondary">${search}</button>
                  </div>
                </div>
                <div class="nx-clients-table-wrap">
                  <table class="nx-clients-table">
                    <thead><tr><th></th><th>name</th><th>id</th><th>type</th><th>email</th><th>phone</th></tr></thead>
                    <tbody>
                      <tr>
                        <td class="nx-clients-table__check" data-label=""></td>
                        <td data-label="${lang === 'he' ? 'שם' : 'Name'}">נוי נגר</td>
                        <td class="nx-clients-table__tax nx-clients-table__mono" data-label="${lang === 'he' ? 'ח.פ' : 'ID'}">
                          <span class="nx-ltr">318472910</span>
                        </td>
                        <td data-label="${lang === 'he' ? 'סוג' : 'Type'}">עוסק מורשה</td>
                        <td class="nx-clients-table__contact" data-label="${lang === 'he' ? 'אימייל' : 'Email'}">
                          <span class="nx-ltr">noay.nagar@long-office-example.com</span>
                        </td>
                        <td class="nx-clients-table__contact" data-label="${lang === 'he' ? 'טלפון' : 'Phone'}">
                          <span class="nx-ltr">050-123-4567</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
            <div data-testid="mobile-scroll-sentinel">end</div>
${SHELL_CLOSE}`;
}

const MEASURE = `(() => {
  const main = document.querySelector('.t1-pageMain');
  const burger = document.querySelector('.t1-mobile-nav-toggle');
  const titles = [...document.querySelectorAll('.nx-ur-page__title, .nx-glass-title')];
  const buttons = [...document.querySelectorAll('.nx-btn, .nx-glass-btn, .nx-ur-btn')];
  const contacts = [...document.querySelectorAll('.nx-clients-table__contact, .nx-clients-table__tax, .nx-ur-ltr')];
  const sentinel = document.querySelector('[data-testid="mobile-scroll-sentinel"]');
  const html = document.documentElement;
  const body = document.body;
  const cs = (node) => getComputedStyle(node);
  const before = sentinel ? sentinel.getBoundingClientRect() : { bottom: 0, top: 0 };
  const scrollers = [html, body, document.querySelector('.t1-appShell'), document.querySelector('.t1-shellColumn'), main].filter(Boolean);
  for (const node of scrollers) node.scrollTop = node.scrollHeight;
  window.scrollTo(0, Math.max(html.scrollHeight, body.scrollHeight));
  sentinel?.scrollIntoView({ block: 'end', inline: 'nearest' });
  const after = sentinel ? sentinel.getBoundingClientRect() : { bottom: 0, top: 0 };
  return {
    w: innerWidth,
    docW: document.documentElement.scrollWidth,
    mq768: matchMedia('(max-width: 768px)').matches,
    pagePadL: main ? parseFloat(cs(main).paddingLeft) : 0,
    pagePadR: main ? parseFloat(cs(main).paddingRight) : 0,
    pageOverflow: main ? cs(main).overflowX : null,
    shellOverflow: cs(document.querySelector('.t1-appShell')).overflowX,
    htmlOverflowY: cs(html).overflowY,
    bodyOverflowY: cs(body).overflowY,
    shellOverflowY: cs(document.querySelector('.t1-appShell')).overflowY,
    sentinelReachable: after.bottom <= innerHeight + 2 && after.top < innerHeight,
    sentinelBottomBefore: before.bottom,
    scrollX: window.scrollX,
    burgerLeft: burger ? burger.getBoundingClientRect().left : null,
    titles: titles.map((node) => {
      const box = node.getBoundingClientRect();
      return { right: box.right, left: box.left, overflow: node.scrollWidth - node.clientWidth, text: node.textContent };
    }),
    buttons: buttons.map((node) => {
      const box = node.getBoundingClientRect();
      return {
        right: box.right,
        height: box.height,
        overflow: node.scrollWidth - node.clientWidth,
        whiteSpace: cs(node).whiteSpace,
        text: node.textContent,
      };
    }),
    contacts: contacts.map((node) => {
      const box = node.getBoundingClientRect();
      return { right: box.right, overflow: node.scrollWidth - node.clientWidth, text: node.textContent };
    }),
  };
})()`;

type Measure = {
  w: number;
  docW: number;
  mq768: boolean;
  pagePadL: number;
  pagePadR: number;
  pageOverflow: string | null;
  shellOverflow: string;
  htmlOverflowY: string;
  bodyOverflowY: string;
  shellOverflowY: string;
  sentinelReachable: boolean;
  sentinelBottomBefore: number;
  scrollX: number;
  burgerLeft: number | null;
  titles: { right: number; left: number; overflow: number; text: string }[];
  buttons: { right: number; height: number; overflow: number; whiteSpace: string; text: string }[];
  contacts: { right: number; overflow: number; text: string }[];
};

async function withBrowser<T>(
  run: (api: {
    evaluate: (expression: string) => Promise<unknown>;
    resize: (width: number, height: number) => Promise<void>;
    load: (html: string) => Promise<void>;
  }) => Promise<T>,
): Promise<T> {
  const browser = chromePath();
  assert.ok(browser, 'Chrome or Edge is required to measure mobile office layout');
  const root = mkdtempSync(join(tmpdir(), 'nx-office-mobile-'));
  const htmlPath = join(root, 'page.html');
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
    const resize = async (width: number, height: number) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      }, sessionId);
      await delay(200);
    };
    const load = async (html: string) => {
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

function assertFit(box: Measure, width: number, lang: string, page: string) {
  const tag = `${page} ${lang} ${width}px`;
  assert.equal(box.w, width, `${tag} viewport`);
  assert.equal(box.mq768, true, `${tag} 768 media`);
  assert.ok(box.docW <= box.w + 1, `${tag} horizontal overflow ${box.docW} > ${box.w}`);
  assert.ok(Math.abs(box.pagePadL - box.pagePadR) <= 1, `${tag} unequal gutters ${box.pagePadL}/${box.pagePadR}`);
  assert.ok(box.pagePadL <= 12, `${tag} page-height hamburger strip ${box.pagePadL}`);
  assert.notEqual(box.pageOverflow, 'hidden', `${tag} page overflow-x hidden`);
  assert.notEqual(box.shellOverflow, 'hidden', `${tag} shell overflow-x hidden`);
  assert.notEqual(box.htmlOverflowY, 'hidden', `${tag} html overflow-y hidden`);
  assert.notEqual(box.bodyOverflowY, 'hidden', `${tag} body overflow-y hidden`);
  assert.ok(box.sentinelReachable, `${tag} bottom sentinel unreachable after scroll`);
  assert.equal(box.scrollX, 0, `${tag} horizontal scroll ${box.scrollX}`);
  assert.ok(box.burgerLeft !== null && box.burgerLeft <= 12, `${tag} hamburger ${box.burgerLeft}`);
  assert.ok(box.titles.length > 0, `${tag} missing title`);
  for (const title of box.titles) {
    assert.ok(title.right <= box.w + 1, `${tag} title exits viewport ${title.right} "${title.text}"`);
    assert.ok(title.overflow <= 1, `${tag} title clipped ${title.overflow} "${title.text}"`);
  }
  for (const button of box.buttons) {
    assert.ok(button.right <= box.w + 1, `${tag} button exits viewport "${button.text}"`);
    assert.ok(button.overflow <= 1, `${tag} button text clipped "${button.text}" ${button.overflow}`);
    assert.ok(button.height >= 32, `${tag} button too short "${button.text}" ${button.height}`);
    assert.equal(button.whiteSpace, 'normal', `${tag} button nowrap "${button.text}"`);
  }
  for (const contact of box.contacts) {
    assert.ok(contact.right <= box.w + 1, `${tag} contact exits viewport "${contact.text}"`);
    assert.ok(contact.overflow <= 1, `${tag} contact clipped "${contact.text}" ${contact.overflow}`);
  }
}

test('real Users & Roles and Clients CSS fit 320-768 HE/EN without clipping', { timeout: 120_000 }, async () => {
  await withBrowser(async ({ evaluate, resize, load }) => {
    for (const lang of ['he', 'en'] as const) {
      for (const [width, height] of VIEWPORTS) {
        await resize(width, height);
        await load(usersHtml(lang));
        assertFit((await evaluate(MEASURE)) as Measure, width, lang, 'users-roles');
        await load(clientsHtml(lang));
        assertFit((await evaluate(MEASURE)) as Measure, width, lang, 'clients');
      }
    }
  });
});
