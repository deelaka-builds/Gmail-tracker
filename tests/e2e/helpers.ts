// Shared setup: a throwaway Chromium profile inside this folder with the unpacked extension loaded,
// Gmail replaced by the local stand-in, and Google's image proxy simulated against the local Worker.
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { readFileSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// E2E_EXT lets the same suite run against another build (the original extension, for the red run).
export const EXT = process.env.E2E_EXT ? join(ROOT, process.env.E2E_EXT) : join(ROOT, 'extension-unpacked');
export const WORKER = 'http://127.0.0.1:8790';
export const PASSWORD = readFileSync(join(ROOT, 'worker', '.dev.vars'), 'utf8').match(/DASHBOARD_PASSWORD=(.*)/)![1].trim();
export const EVIDENCE = join(ROOT, 'evidence');
export const GMAIL = 'https://mail.google.com/mail/u/0/';
export const GOOGLE_PROXY_UA = 'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)';
export const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
export const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const FIXTURE_HTML = readFileSync(join(ROOT, 'tests', 'e2e', 'fixtures', 'gmail.html'), 'utf8');
const FIXTURE_JS = readFileSync(join(ROOT, 'tests', 'e2e', 'fixtures', 'fake-gmail.js'), 'utf8');

export interface Settings {
  workerUrl: string;
  password: string;
  trackingBase: string;
  pastTrackingHosts: string[];
  trackByDefault: boolean;
  trackClicksByDefault: boolean;
  notifications: boolean;
  notifyUncertain: boolean;
}
export const SETTINGS: Settings = {
  workerUrl: WORKER, password: PASSWORD, trackingBase: WORKER, pastTrackingHosts: [],
  trackByDefault: true, trackClicksByDefault: false, notifications: true, notifyUncertain: false,
};

let proxyIp = 10;
/** What Google's image proxy does when a Gmail user views a message: fetch the original image. */
export const proxyLog: { url: string; ip: string }[] = [];

type Fixtures = { zoom: number; context: BrowserContext; sw: Worker; extId: string; gmail: Page; extPage: Page; setSettings: (s: Partial<Settings>) => Promise<void> };

export const test = base.extend<Fixtures>({
  // Browser zoom as Chromium applies it: device pixel ratio x zoom, CSS viewport / zoom.
  zoom: [1, { option: true }],
  context: async ({ zoom }, use, info) => {
    const dir = join(ROOT, '.tmp', 'pw-profiles', `p${info.workerIndex}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const context = await chromium.launchPersistentContext(dir, {
      channel: 'chromium',
      headless: true,
      viewport: { width: Math.round(1280 / zoom), height: Math.round(800 / zoom) },
      deviceScaleFactor: zoom,
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--no-default-browser-check'],
    });
    await context.route('https://mail.google.com/**', (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === '/__fake-gmail.js') return route.fulfill({ contentType: 'application/javascript', body: FIXTURE_JS });
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: FIXTURE_HTML });
    });
    await context.route(/^https:\/\/ci\d\.googleusercontent\.com\//, async (route) => {
      const path = new URL(route.request().url()).pathname;
      const token = path.replace(/^\/meips\//, '').replace(/=s0-d-e1-ft$/, '');
      const original = Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      const ip = `66.249.84.${proxyIp++ % 250}`;
      proxyLog.push({ url: original, ip });
      const r = await fetch(original, { headers: { 'User-Agent': GOOGLE_PROXY_UA, 'CF-Connecting-IP': ip } });
      await route.fulfill({ status: r.status, contentType: r.headers.get('content-type') || 'image/gif', body: Buffer.from(await r.arrayBuffer()) });
    });
    // No real network in these tests except the local Worker.
    await context.route(/^https?:\/\/(?!127\.0\.0\.1|mail\.google\.com|ci\d\.googleusercontent\.com)/, (route) => route.fulfill({ status: 204, body: '' }));
    await use(context);
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  },
  sw: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // On first install the extension opens its settings page. Wait for that tab and close it, so it
    // can't take over a tab a test opens next.
    // (A new tab's URL is still about:blank when it appears, so look at the open tabs for a few seconds.)
    for (let waited = 0; waited < 5000; waited += 100) {
      const tab = context.pages().find((pg) => pg.url().startsWith('chrome-extension://') && pg.url().includes('options.html'));
      if (tab) {
        await tab.close();
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    await use(sw);
  },
  extId: async ({ sw }, use) => {
    await use(new URL(sw.url()).host);
  },
  setSettings: async ({ sw }, use) => {
    await use(async (s) => {
      await sw.evaluate(async (v) => chrome.storage.local.set({ settings: v }), { ...SETTINGS, ...s });
    });
  },
  extPage: async ({ context, extId }, use) => {
    const p = await context.newPage();
    await p.goto(`chrome-extension://${extId}/history.html?id=none`);
    await use(p);
  },
  gmail: async ({ context, setSettings }, use) => {
    await setSettings({});
    // close the settings tab the extension opens on first install
    for (const p of context.pages()) if (p.url().startsWith('chrome-extension://')) await p.close();
    const page = await context.newPage();
    await page.goto(GMAIL + '#inbox');
    await use(page);
  },
});
export { expect };

// ---------- Worker helpers (the test plays the recipient, as another computer would) ----------

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(WORKER + path, { ...init, headers: { Authorization: `Bearer ${PASSWORD}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}
export const history = (id: string) => api<{ message: any; events: any[] }>(`/api/messages/${id}`);

export async function recipientOpen(id: string, ua = IPHONE_UA, ip = '203.0.113.7') {
  const r = await fetch(`${WORKER}/p/${id}.gif`, { headers: { 'User-Agent': ua, 'CF-Connecting-IP': ip } });
  expect(r.status).toBe(200);
  return r;
}

// ---------- Gmail helpers ----------

export async function compose(page: Page, opts: { to?: string[]; cc?: string[]; subject?: string; body?: string; html?: string } = {}) {
  const before = await page.locator('div.M9').count();
  await page.locator('#composeBtn').click();
  const c = page.locator('div[role="dialog"]').nth(before);
  if (opts.to?.length) await c.locator('div[name="to"] input').fill(opts.to.join(','));
  if (opts.cc?.length) await c.locator('div[name="cc"] input').fill(opts.cc.join(','));
  await c.locator('input[name="subjectbox"]').fill(opts.subject ?? 'Hello');
  const body = c.locator('[contenteditable="true"]');
  if (opts.html !== undefined) await body.evaluate((el, h) => { el.innerHTML = h; el.dispatchEvent(new InputEvent('input', { bubbles: true })); }, opts.html);
  else await body.fill(opts.body ?? 'Hi there,\nJust checking in.');
  return c;
}

export function toggle(c: ReturnType<Page['locator']>) {
  return c.locator('[data-mail-tracker-ui] .mt-compose-ui, .mt-compose-ui').first();
}
/** Text of the tracking toggle inside the compose (it lives in a shadow root). */
export async function toggleText(c: ReturnType<Page['locator']>) {
  return (await c.locator('.mt-compose-ui button.track').textContent())?.trim() ?? '';
}
export async function waitTracked(c: ReturnType<Page['locator']>) {
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Tracked$/);
}

export async function sentStore(page: Page): Promise<any[]> {
  return page.evaluate(() => (window as any).__fg.load('fg.sent'));
}

export function pixelIdsIn(html: string): string[] {
  return [...html.matchAll(/127\.0\.0\.1:8790\/p\/([A-Za-z0-9_-]{22})\.gif/g)].map((m) => m[1]);
}

/** Ask the background worker something, from an extension page (a service worker cannot message itself). */
export async function bg<T = any>(extPage: Page, msg: object): Promise<T> {
  return extPage.evaluate((m) => chrome.runtime.sendMessage(m), msg) as Promise<T>;
}
export async function pollNow(extPage: Page) {
  return bg(extPage, { t: 'pollNow' });
}
export async function notificationsLog(sw: Worker): Promise<any[]> {
  return sw.evaluate(async () => ((await chrome.storage.local.get('notifications')).notifications as any[]) || []);
}
export async function warnings(sw: Worker): Promise<any[]> {
  return sw.evaluate(async () => ((await chrome.storage.local.get('warnings')).warnings as any[]) || []);
}
export function evidencePath(...p: string[]) {
  const f = join(EVIDENCE, ...p);
  mkdirSync(dirname(f), { recursive: true });
  return f;
}
