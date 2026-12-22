// T11: popup, settings page, history page and dashboard at 100% and 150% zoom, light and dark.
// Zoom is applied the way Chromium does it: device pixel ratio x zoom, CSS viewport / zoom.
import { test, expect, api, recipientOpen, pollNow, evidencePath, PASSWORD, WORKER, CHROME_UA, IPHONE_UA } from './helpers';

async function seed() {
  const mk = async (subject: string, recipients: { email: string; type: string }[], agoMin: number, trackClicks = false) => {
    const { id } = await api<{ id: string }>('/api/messages', { method: 'POST' });
    await api(`/api/messages/${id}/sent`, { method: 'POST', body: JSON.stringify({ subject, recipients, sentAt: Date.now() - agoMin * 60_000, trackClicks, links: trackClicks ? ['https://example.com/pricing'] : [] }) });
    return id;
  };
  const a = await mk('Proposal for the spring campaign', [{ email: 'alice@example.com', type: 'to' }], 90, true);
  const b = await mk('Team update: week 51', [{ email: 'g1@example.com', type: 'to' }, { email: 'g2@example.com', type: 'to' }, { email: 'g3@example.com', type: 'cc' }], 60);
  const c = await mk('Invoice #2026-114', [{ email: 'billing@example.org', type: 'to' }], 30);
  await mk('Quick question about the contract', [{ email: 'bob@example.com', type: 'to' }], 5);
  await recipientOpen(a, IPHONE_UA, '203.0.113.60');
  await recipientOpen(a, CHROME_UA, '203.0.113.61');
  await recipientOpen(b, CHROME_UA, '203.0.113.62');
  await recipientOpen(c, 'Mozilla/5.0', '17.58.1.30');
  const { links } = await api<{ links: { token: string }[] }>('/api/links', { method: 'POST', body: JSON.stringify({ messageId: a, urls: ['https://example.com/pricing'] }) });
  await fetch(`${WORKER}/c/${links[0].token}`, { redirect: 'manual', headers: { 'User-Agent': CHROME_UA, 'CF-Connecting-IP': '203.0.113.61' } });
  return a;
}

let seeded: string | null = null;

for (const zoom of [1, 1.5]) {
  test.describe(`zoom ${zoom * 100}%`, () => {
    test.use({ zoom });
    for (const scheme of ['light', 'dark'] as const) {
      test(`UI screenshots at ${zoom * 100}% ${scheme}`, async ({ context, extId, extPage, setSettings }) => {
        await setSettings({});
        const id = seeded ?? (seeded = await seed());
        await pollNow(extPage);
        const tag = `${zoom * 100}-${scheme}`;
        const page = await context.newPage();
        await page.emulateMedia({ colorScheme: scheme });

        // Popup: Brave/Chrome size the popup to its content (380 CSS px wide here).
        await page.setViewportSize({ width: 380, height: 520 });
        await page.goto(`chrome-extension://${extId}/popup.html`);
        await expect(page.locator('#activity li').first()).toBeVisible();
        await page.screenshot({ path: evidencePath('ui', `popup-${tag}.png`), fullPage: true });

        // Pages in a normal 1280x800 window.
        await page.setViewportSize({ width: Math.round(1280 / zoom), height: Math.round(800 / zoom) });
        await page.goto(`chrome-extension://${extId}/options.html`);
        await expect(page.locator('input[name=workerUrl]')).toHaveValue(WORKER);
        await page.screenshot({ path: evidencePath('ui', `settings-${tag}.png`), fullPage: true });

        await page.goto(`chrome-extension://${extId}/history.html?id=${id}`);
        await expect(page.locator('.mt-h-list li').first()).toBeVisible();
        await page.screenshot({ path: evidencePath('ui', `history-${tag}.png`), fullPage: true });

        await page.setExtraHTTPHeaders({ Authorization: 'Basic ' + Buffer.from('me:' + PASSWORD).toString('base64') });
        await page.goto(`${WORKER}/dashboard`);
        await expect(page.locator('body')).toContainText('Proposal for the spring campaign');
        await page.screenshot({ path: evidencePath('ui', `dashboard-${tag}.png`), fullPage: true });
        await page.goto(`${WORKER}/dashboard/m/${id}`);
        await page.screenshot({ path: evidencePath('ui', `dashboard-detail-${tag}.png`), fullPage: true });
        const dpr = await page.evaluate(() => devicePixelRatio);
        expect(dpr).toBe(zoom);
      });
    }
  });
}
