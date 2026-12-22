// C2 ticks, C3 self-opens through the extension, C7 history reachable from Gmail.
import { test, expect, compose, waitTracked, sentStore, pixelIdsIn, history, recipientOpen, evidencePath, proxyLog, api } from './helpers';

const send = (c: import('@playwright/test').Locator) => c.locator('div[role=button][aria-label^="Send"]').click();

async function sendTracked(gmail: import('@playwright/test').Page, to: string[], subject: string) {
  const c = await compose(gmail, { to, subject });
  await waitTracked(c);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const s = (await sentStore(gmail)).at(-1);
  const id = pixelIdsIn(s.html)[0];
  await expect.poll(async () => (await history(id)).message.status).toBe('sent');
  await gmail.waitForTimeout(5200); // undo window ends, Gmail lists it in Sent
  return { id, s };
}

function tickIn(locator: import('@playwright/test').Locator) {
  return locator.locator('.mt-tick-wrap .mt-tick');
}

test('Sent list shows ✓ when sent and ✓✓ once the recipient opens it', async ({ gmail }) => {
  const { id } = await sendTracked(gmail, ['rae@example.com'], 'Tick test');
  await gmail.evaluate(() => (location.hash = '#sent'));
  const row = gmail.locator('tr.zA', { hasText: 'Tick test' });
  await expect(tickIn(row)).toHaveText('✓');
  await expect(tickIn(row)).toHaveClass(/mt-sent/);
  await gmail.screenshot({ path: evidencePath('e2e', 'sent-list-single-tick.png') });
  await recipientOpen(id);
  await gmail.evaluate(() => window.dispatchEvent(new Event('focus'))); // Gmail tab regains focus -> refresh
  await expect(tickIn(row)).toHaveText('✓✓');
  await expect(tickIn(row)).toHaveClass(/mt-real/);
  await gmail.screenshot({ path: evidencePath('e2e', 'sent-list-double-tick.png') });
});

test('a privacy prefetch shows as uncertain, not as a real open', async ({ gmail }) => {
  const { id } = await sendTracked(gmail, ['sam@example.com'], 'Uncertain test');
  await recipientOpen(id, 'Mozilla/5.0', '17.58.1.20'); // Apple Mail Privacy Protection fetch
  await gmail.evaluate(() => (location.hash = '#sent'));
  const row = gmail.locator('tr.zA', { hasText: 'Uncertain test' });
  const h = await history(id);
  console.log('[C4] Apple MPP via e2e ->', h.events.map((e) => `${e.classification}/${e.reason}`));
  await expect(tickIn(row)).toHaveClass(/mt-uncertain/);
  expect(h.message.real_opens).toBe(0);
});

test('my own view of the sent email in Gmail is not counted (C3), a recipient view through Gmail is', async ({ gmail }) => {
  const { id, s } = await sendTracked(gmail, ['tia@example.com'], 'Self view test');
  // I open my sent email: Gmail shows the image through Google's image proxy (simulated against the Worker).
  const before = proxyLog.length;
  await gmail.evaluate((t) => (location.hash = '#sent/' + t), s.legacyThreadId);
  await expect.poll(() => proxyLog.length).toBeGreaterThan(before);
  const msg = gmail.locator('div.adn');
  await expect(tickIn(msg)).toBeVisible();
  await expect.poll(async () => (await history(id)).events.map((e) => `${e.classification}/${e.reason}`).join(',')).toMatch(/^self\/self_view$/);
  // The same kind of fetch from a recipient's Gmail later (no signal from my extension) counts.
  await new Promise((r) => setTimeout(r, 21_000)); // outside the 20 s self window
  const r = await fetch(`http://127.0.0.1:8790/p/${id}.gif`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)', 'CF-Connecting-IP': '66.249.84.200' } });
  expect(r.status).toBe(200);
  const h = await history(id);
  console.log('[C3] my view then recipient view ->', h.events.map((e) => `${e.classification}/${e.reason}`));
  expect(h.message.real_opens).toBe(1);
});

test('the tick in a conversation opens the email history (C7)', async ({ gmail }) => {
  const { id, s } = await sendTracked(gmail, ['uma@example.com', 'vic@example.com'], 'History card test');
  await recipientOpen(id, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', '203.0.113.30');
  await gmail.evaluate((t) => (location.hash = '#sent/' + t), s.legacyThreadId);
  const tick = gmail.locator('div.adn .mt-tick-wrap');
  await expect(tick).toBeVisible();
  await gmail.evaluate(() => window.dispatchEvent(new Event('focus')));
  await tick.click();
  const card = gmail.locator('.mt-history-card .card');
  await expect(card).toContainText('History card test');
  await expect(card).toContainText('Opened by someone in this group');
  await expect(card).toContainText('Sent to 2 people');
  await gmail.screenshot({ path: evidencePath('e2e', 'gmail-history-card.png') });
  // also from the Sent list
  await gmail.keyboard.press('Escape');
  await gmail.evaluate(() => (location.hash = '#sent'));
  await gmail.locator('tr.zA', { hasText: 'History card test' }).locator('.mt-tick-wrap').click();
  await expect(gmail.locator('.mt-history-card .card')).toContainText('History card test');
  // the list row did not open (the tick swallowed the click)
  expect(await gmail.evaluate(() => location.hash)).toBe('#sent');
});

test('the thread id learned in the conversation is saved for exact Sent-list matching', async ({ gmail }) => {
  const { id, s } = await sendTracked(gmail, ['wes@example.com'], 'Thread map test');
  await gmail.evaluate((t) => (location.hash = '#sent/' + t), s.legacyThreadId);
  await expect(gmail.locator('div.adn .mt-tick-wrap')).toBeVisible();
  await expect.poll(async () => (await history(id)).message.thread_id).toBe(s.legacyThreadId);
  void api;
});

test('reading a reply that quotes my tracked email is my view, not an open (C3)', async ({ gmail }) => {
  const { id } = await sendTracked(gmail, ['wes@example.com'], 'Quoted reply test');
  const original = (await sentStore(gmail)).at(-1);
  const tid = await gmail.evaluate((i) => (window as any).__fgAddReply(i, 'wes@example.com'), original.id);
  const before = proxyLog.length;
  await gmail.evaluate((t) => (location.hash = '#sent/' + t), tid);
  await expect(gmail.locator('div.adn', { hasText: 'Thanks, sounds good.' })).toBeVisible();
  await expect.poll(() => proxyLog.length).toBeGreaterThan(before);
  await expect.poll(async () => (await history(id)).events.map((e) => `${e.classification}/${e.reason}`).join(','), { timeout: 10_000 }).toMatch(/^self\/self_view$/);
  const h = await history(id);
  console.log('[C3] quoted in a reply ->', h.events.map((e) => `${e.classification}/${e.reason}`));
  expect(h.message.real_opens).toBe(0);
});
