// Fail-safe sending: whatever happens to the Worker, the email goes out normally.
import { test, expect, compose, sentStore, pixelIdsIn, warnings, bg } from './helpers';

const send = (c: import('@playwright/test').Locator) => c.locator('div[role=button][aria-label^="Send"]').click();

test('Worker unreachable: the email still sends, untracked, and the skip is noted', async ({ gmail, setSettings, extPage }) => {
  await setSettings({ workerUrl: 'http://127.0.0.1:9', trackingBase: 'http://127.0.0.1:9' });
  await gmail.reload();
  const c = await compose(gmail, { to: ['nia@example.com'], subject: 'Worker is down' });
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Not tracked: Worker unreachable/);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const s = (await sentStore(gmail)).at(-1);
  expect(s.subject).toBe('Worker is down');
  expect(pixelIdsIn(s.html)).toEqual([]);
  expect(s.html).not.toContain('127.0.0.1:9/');
  await expect.poll(async () => (await warnings(extPage.context().serviceWorkers()[0])).map((w) => w.text).join('\n')).toMatch(/Sent without tracking: “Worker is down”/);
  const st = await bg(extPage, { t: 'status' });
  console.log('[fail-safe] popup warnings:', st.warnings.map((w: { text: string }) => w.text));
  expect(st.warnings.some((w: { text: string }) => /not answering/.test(w.text))).toBe(true);
});

test('wrong or changed password: the email sends untracked and the popup says why', async ({ gmail, setSettings, extPage }) => {
  await setSettings({ password: 'not-the-password' });
  await gmail.reload();
  const c = await compose(gmail, { to: ['oto@example.com'], subject: 'Bad password' });
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Not tracked: wrong password/);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  expect(pixelIdsIn((await sentStore(gmail)).at(-1).html)).toEqual([]);
  const st = await bg(extPage, { t: 'status' });
  console.log('[fail-safe] popup warnings:', st.warnings.map((w: { text: string }) => w.text));
  expect(st.warnings.some((w: { text: string }) => /Wrong password/.test(w.text))).toBe(true);
});

test('not set up yet: the toggle points to settings and sending is untouched', async ({ gmail, setSettings }) => {
  await setSettings({ workerUrl: '', password: '', trackingBase: '' });
  await gmail.reload();
  const c = await compose(gmail, { to: ['pat@example.com'], subject: 'No setup' });
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Set up tracking/);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  expect(pixelIdsIn((await sentStore(gmail)).at(-1).html)).toEqual([]);
});

test('Worker goes down between compose and send: the email sends with its pixel and the report is retried', async ({ gmail, setSettings, extPage, context }) => {
  const c = await compose(gmail, { to: ['quin@example.com'], subject: 'Flaky worker' });
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Tracked$/);
  // The Worker stops answering the background (API) but the email has its pixel already.
  await context.route('http://127.0.0.1:8790/api/**', (r) => r.abort('connectionrefused'));
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const id = pixelIdsIn((await sentStore(gmail)).at(-1).html)[0];
  expect(id).toBeTruthy();
  const sw = context.serviceWorkers()[0];
  await expect.poll(async () => ((await sw.evaluate(async () => (await chrome.storage.local.get('queue')).queue)) as unknown[] | undefined)?.length ?? 0).toBe(1);
  await context.unroute('http://127.0.0.1:8790/api/**');
  await bg(extPage, { t: 'pollNow' }); // also flushes the retry queue
  const { history } = await import('./helpers');
  await expect.poll(async () => (await history(id)).message.status).toBe('sent');
  void setSettings;
});
