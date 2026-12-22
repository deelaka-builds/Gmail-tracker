// C7: notifications, popup activity, per-email history page; Gmail-structure warning in the popup.
import { test, expect, compose, waitTracked, sentStore, pixelIdsIn, history, recipientOpen, notificationsLog, pollNow, bg, evidencePath, CHROME_UA } from './helpers';

const send = (c: import('@playwright/test').Locator) => c.locator('div[role=button][aria-label^="Send"]').click();

async function sendTracked(gmail: import('@playwright/test').Page, to: string[], subject: string) {
  const c = await compose(gmail, { to, subject });
  await waitTracked(c);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const id = pixelIdsIn((await sentStore(gmail)).at(-1).html)[0];
  await expect.poll(async () => (await history(id)).message.status).toBe('sent');
  return id;
}

test('one notification per real open or click; none for my own, bot or uncertain hits', async ({ gmail, extPage, sw }) => {
  await pollNow(extPage); // first poll starts the feed from now
  const id = await sendTracked(gmail, ['xan@example.com'], 'Notify me');
  const idGroup = await sendTracked(gmail, ['g1@example.com', 'g2@example.com', 'g3@example.com'], 'Team update');
  await recipientOpen(id, CHROME_UA, '203.0.113.40'); // real
  await fetch(`http://127.0.0.1:8790/p/${id}.gif`, { headers: { 'User-Agent': 'python-requests/2.32', 'CF-Connecting-IP': '203.0.113.41' } }); // bot
  await fetch(`http://127.0.0.1:8790/p/${id}.gif`, { headers: { 'User-Agent': 'Mozilla/5.0', 'CF-Connecting-IP': '17.58.1.21' } }); // Apple prefetch: uncertain
  await fetch(`http://127.0.0.1:8790/p/${id}.gif`, { headers: { 'User-Agent': CHROME_UA } }); // from my own IP soon after sending: self
  await recipientOpen(idGroup, CHROME_UA, '203.0.113.42'); // group: real
  await pollNow(extPage);
  const log = await notificationsLog(sw);
  console.log('[C7] notifications:', JSON.stringify(log.map((n) => ({ title: n.title, message: n.message })), null, 1));
  expect(log.filter((n) => n.messageId === id)).toHaveLength(1);
  expect(log.find((n) => n.messageId === id).title).toBe('Opened: Notify me');
  expect(log.find((n) => n.messageId === id).message).toMatch(/^xan@example\.com/);
  expect(log.find((n) => n.messageId === idGroup).message).toMatch(/^Someone in this group/);
  // polling again does not repeat them (several Gmail tabs share one background poller)
  await pollNow(extPage);
  expect((await notificationsLog(sw)).length).toBe(log.length);
});

test('popup lists recent activity and opens the email history; screenshots', async ({ gmail, extPage, extId, context }) => {
  const id = await sendTracked(gmail, ['yui@example.com'], 'Popup test');
  await recipientOpen(id, CHROME_UA, '203.0.113.50');
  await pollNow(extPage);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  const item = popup.locator('#activity li', { hasText: 'Popup test' }).first();
  await expect(item).toContainText('Opened');
  await popup.screenshot({ path: evidencePath('e2e', 'popup-activity.png') });
  const [hist] = await Promise.all([context.waitForEvent('page'), item.click()]);
  await hist.waitForLoadState();
  await expect(hist.locator('#view')).toContainText('Popup test');
  await expect(hist.locator('#view')).toContainText('1 open');
  await hist.screenshot({ path: evidencePath('e2e', 'history-page.png'), fullPage: true });
  // and the dashboard has the same email's history (C7)
  const dash = await fetch(`http://127.0.0.1:8790/dashboard/m/${id}`, { headers: { Authorization: 'Basic ' + Buffer.from('me:' + (await import('./helpers')).PASSWORD).toString('base64') } });
  expect(dash.status).toBe(200);
  expect(await dash.text()).toContain('Popup test');
  void bg;
});

test('Gmail-structure self-check warns in the popup when Gmail changes', async ({ context, setSettings, extId, extPage }) => {
  await setSettings({});
  // A Gmail page where the Send button no longer has the classes the selectors expect.
  await context.route('https://mail.google.com/__fake-gmail.js', async (route) => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { ROOT } = await import('./helpers');
    const js = readFileSync(join(ROOT, 'tests/e2e/fixtures/fake-gmail.js'), 'utf8').replace(/T-I-atl/g, 'T-I-zzz');
    await route.fulfill({ contentType: 'application/javascript', body: js });
  });
  const g = await context.newPage();
  await g.goto('https://mail.google.com/mail/u/0/#inbox');
  await g.locator('#composeBtn').click();
  await expect.poll(async () => ((await bg(extPage, { t: 'status' })).warnings as { text: string }[]).map((w) => w.text).join(' ')).toMatch(/Gmail's page has changed/);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await expect(popup.locator('#warnings')).toContainText('Send button not found');
  await popup.screenshot({ path: evidencePath('e2e', 'popup-gmail-changed-warning.png') });
});

test('settings page validates, saves and tests the connection', async ({ context, extId, sw }) => {
  const p = await context.newPage();
  await p.goto(`chrome-extension://${extId}/options.html`);
  await p.fill('input[name=workerUrl]', 'http://example.com');
  await p.fill('input[name=password]', '');
  await p.click('button[type=submit]');
  await expect(p.locator('#f-workerUrl .err')).toContainText('https');
  await expect(p.locator('#f-password .err')).toContainText('password');
  await p.screenshot({ path: evidencePath('e2e', 'settings-errors.png'), fullPage: true });
  await p.fill('input[name=workerUrl]', 'http://127.0.0.1:8790/');
  await p.fill('input[name=password]', (await import('./helpers')).PASSWORD);
  await p.click('#test');
  await expect(p.locator('#testResult')).toContainText('Connected');
  const saved = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  expect(saved.workerUrl).toBe('http://127.0.0.1:8790');
  expect(saved.trackingBase).toBe('http://127.0.0.1:8790');
  // moving the tracking address keeps the old host recognised
  await p.fill('input[name=trackingBase]', 'https://track.example.org');
  await p.click('button[type=submit]');
  await expect(p.locator('#pastHosts')).toContainText('127.0.0.1:8790');
  await p.screenshot({ path: evidencePath('e2e', 'settings-saved.png'), fullPage: true });
});
