// C2 / C6: compose tracking in a Gmail stand-in with the unpacked extension and a local Worker.
import { test, expect, compose, waitTracked, sentStore, pixelIdsIn, history, WORKER, api, recipientOpen, PASSWORD } from './helpers';

test('a tracked email carries exactly one invisible pixel and nothing else is added', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['alice@example.com'], subject: 'Proposal v2', body: 'Hi Alice,\nThe proposal is attached.' });
  await waitTracked(c);
  const textBefore = await c.locator('[contenteditable]').innerText();
  await c.locator('div[role=button][aria-label^="Send"]').click();
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const [sent] = await sentStore(gmail);
  const ids = pixelIdsIn(sent.html);
  console.log('[C2] sent body HTML:', sent.html);
  expect(ids).toHaveLength(1);
  // the only addition is one 1x1 image: no text, no data attributes, nothing visible
  expect(sent.html).toMatch(new RegExp(`<img src="${WORKER.replace(/[.]/g, '\\.')}/p/${ids[0]}\\.gif" width="1" height="1" alt="" style="border:0;width:1px;height:1px">`));
  expect(sent.text.trim()).toBe(textBefore.trim());
  expect(sent.html).not.toMatch(/data-|mail-tracker|tracker/i);
  // the URL carries only the opaque id: no address, name or subject
  expect(sent.html.match(/\/p\/[^"]+/)![0]).not.toMatch(/alice|proposal|example/i);
  await expect.poll(async () => (await history(ids[0])).message.status).toBe('sent');
  const h = await history(ids[0]);
  expect(h.message.subject).toBe('Proposal v2');
  expect(h.message.recipients).toEqual([{ email: 'alice@example.com', type: 'to' }]);
});

test('tracking switched off for one email: no pixel and no tracked message', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['bob@example.com'], subject: 'Untracked one' });
  await waitTracked(c);
  const idBefore = pixelIdsIn(await c.locator('[contenteditable]').innerHTML())[0];
  expect(idBefore).toBeTruthy();
  await c.locator('.mt-compose-ui button.track').click();
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Not tracked/);
  expect(pixelIdsIn(await c.locator('[contenteditable]').innerHTML())).toEqual([]);
  await c.locator('div[role=button][aria-label^="Send"]').click();
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const [sent] = await sentStore(gmail);
  expect(pixelIdsIn(sent.html)).toEqual([]);
  await expect.poll(async () => (await fetch(`${WORKER}/api/messages/${idBefore}`, { headers: { Authorization: `Bearer ${(await import('./helpers')).PASSWORD}` } })).status).toBe(404);
});

const send = (c: import('@playwright/test').Locator) => c.locator('div[role=button][aria-label^="Send"]').click();

test('default set to off in settings: new emails are not tracked until switched on', async ({ gmail, setSettings }) => {
  await setSettings({ trackByDefault: false });
  await gmail.reload();
  const c = await compose(gmail, { to: ['carol@example.com'], subject: 'Default off' });
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Not tracked/);
  expect(pixelIdsIn(await c.locator('[contenteditable]').innerHTML())).toEqual([]);
  await c.locator('.mt-compose-ui button.track').click();
  await waitTracked(c);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  expect(pixelIdsIn((await sentStore(gmail))[0].html)).toHaveLength(1);
});

test('link click tracking (C6): off by default, on per email, rewritten at Send, redirect reaches the exact original', async ({ gmail }) => {
  const odd = 'https://example.com/a path/ünï?q=1&x=%20y&empty=#frag/ment';
  const html = `See <a href="https://example.com/pricing?plan=pro&amp;ref=mail#compare">pricing</a>, <a href="${odd}">odd</a>, <a href="mailto:help@example.com">mail</a> and <a href="tel:+15551234">call</a>.`;
  // off by default
  const c0 = await compose(gmail, { to: ['dan@example.com'], subject: 'Links off', html });
  await waitTracked(c0);
  await expect(c0.locator('.mt-compose-ui button.links')).toHaveText('Links not tracked');
  await send(c0);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const off = (await sentStore(gmail)).at(-1);
  expect(off.html).toContain('href="https://example.com/pricing?plan=pro&amp;ref=mail#compare"');
  expect(off.html).not.toContain('/c/');

  // on for this email
  const c = await compose(gmail, { to: ['dan@example.com'], subject: 'Links on', html });
  await waitTracked(c);
  await c.locator('.mt-compose-ui button.links').click();
  await expect(c.locator('.mt-compose-ui button.links')).toHaveText('Links tracked');
  await gmail.waitForTimeout(1500); // tokens are prepared while typing
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const on = (await sentStore(gmail)).at(-1);
  console.log('[C6] sent body HTML with click tracking:', on.html);
  const hrefs = [...on.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  expect(hrefs[0]).toMatch(/^http:\/\/127\.0\.0\.1:8790\/c\/[A-Za-z0-9_-]+$/);
  expect(hrefs[1]).toMatch(/^http:\/\/127\.0\.0\.1:8790\/c\/[A-Za-z0-9_-]+$/);
  expect(hrefs[2]).toBe('mailto:help@example.com');
  expect(hrefs[3]).toBe('tel:+15551234');
  expect(on.html).toContain('>pricing</a>');
  // the recipient clicks, from another network
  const r1 = await fetch(hrefs[0], { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15', 'CF-Connecting-IP': '203.0.113.21' } });
  console.log('[C6] click 1 ->', r1.status, r1.headers.get('location'));
  expect(r1.status).toBe(302);
  expect(r1.headers.get('location')).toBe('https://example.com/pricing?plan=pro&ref=mail#compare');
  const r2 = await fetch(hrefs[1], { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15', 'CF-Connecting-IP': '203.0.113.21' } });
  console.log('[C6] click 2 ->', r2.status, r2.headers.get('location'));
  expect(r2.status).toBe(302);
  expect(new URL(r2.headers.get('location')!).href).toBe(new URL(odd).href);
  const id = pixelIdsIn(on.html)[0];
  await expect.poll(async () => (await history(id)).events.filter((e) => e.kind === 'click').length).toBe(2);
});

test('Ctrl+Enter sends with the pixel and rewritten links too', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['erin@example.com'], subject: 'Keyboard send', html: 'Go <a href="https://example.org/x">here</a>' });
  await waitTracked(c);
  await c.locator('.mt-compose-ui button.links').click();
  await gmail.waitForTimeout(1500);
  await c.locator('[contenteditable]').press('Control+Enter');
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const s = (await sentStore(gmail)).at(-1);
  expect(pixelIdsIn(s.html)).toHaveLength(1);
  expect(s.html).toMatch(/href="http:\/\/127\.0\.0\.1:8790\/c\//);
});

test('undo send puts the email back to a draft; sending again keeps one pixel and the same id', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['fay@example.com'], subject: 'Undo me' });
  await waitTracked(c);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const id = pixelIdsIn((await sentStore(gmail)).at(-1).html)[0];
  await expect.poll(async () => (await history(id)).message.status).toBe('sent');
  await gmail.locator('#link_undo').click();
  await expect(gmail.locator('#toast')).toContainText('Sending undone');
  await expect.poll(async () => (await history(id)).message.status).toBe('draft');
  const reopened = gmail.locator('div[role="dialog"]').last();
  await waitTracked(reopened);
  expect(pixelIdsIn(await reopened.locator('[contenteditable]').innerHTML())).toEqual([id]);
  await send(reopened);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const again = (await sentStore(gmail)).at(-1);
  expect(pixelIdsIn(again.html)).toEqual([id]);
  await expect.poll(async () => (await history(id)).message.status).toBe('sent');
});

test('scheduled send is recorded as scheduled with its time', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['gus@example.com'], subject: 'Later please' });
  await waitTracked(c);
  await c.locator('[aria-label="More send options"]').click();
  await gmail.locator('[role=menuitem]', { hasText: 'Schedule send' }).click();
  await gmail.locator('.sched [role=menuitem]').first().click();
  await expect(gmail.locator('#toast')).toContainText('Send scheduled');
  const s = (await sentStore(gmail)).at(-1);
  const id = pixelIdsIn(s.html)[0];
  expect(id).toBeTruthy();
  await expect.poll(async () => (await history(id)).message.status).toBe('scheduled');
  const h = await history(id);
  console.log('[C2] scheduled:', h.message.status, new Date(h.message.scheduled_at).toString(), 'gmail:', new Date(s.scheduledAt).toString());
  expect(h.message.scheduled_at).toBe(s.scheduledAt);
});

test('plain-text mode: shown as untrackable and recorded as untrackable', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['hal@example.com'], subject: 'Plain one' });
  await waitTracked(c);
  await c.locator('.moreopts').click();
  await gmail.locator('[role=menuitemcheckbox]', { hasText: 'Plain text mode' }).click();
  await c.locator('.moreopts').click(); // Gmail keeps the menu; reopen so its state is on the page
  await expect(c.locator('.mt-compose-ui button.track')).toHaveText(/Plain text: can.t track/);
  const id = pixelIdsIn(await c.locator('[contenteditable]').innerHTML())[0];
  await gmail.keyboard.press('Escape');
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  await expect.poll(async () => (await history(id)).message.status).toBe('untrackable');
});

test('a draft closed and sent later keeps its tracking id', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['ivy@example.com'], subject: 'Draft for later' });
  await waitTracked(c);
  const id = pixelIdsIn(await c.locator('[contenteditable]').innerHTML())[0];
  await c.locator('[aria-label="Save & close"]').click();
  await gmail.goto(gmail.url().replace(/#.*$/, '#drafts'));
  await gmail.locator('tr.draft').first().click();
  const reopened = gmail.locator('div[role="dialog"]').last();
  await waitTracked(reopened);
  await send(reopened);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  expect(pixelIdsIn((await sentStore(gmail)).at(-1).html)).toEqual([id]);
  await expect.poll(async () => (await history(id)).message.status).toBe('sent');
});

test('an email to myself is marked as such and its opens never count', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['me@example.com'], subject: 'Note to self' });
  await waitTracked(c);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const id = pixelIdsIn((await sentStore(gmail)).at(-1).html)[0];
  await expect.poll(async () => (await history(id)).message.to_self).toBe(1);
  await recipientOpen(id);
  const h = await history(id);
  console.log('[C3] email to myself opened ->', h.events.map((e) => `${e.classification}/${e.reason}`));
  expect(h.message.real_opens).toBe(0);
});

test('several composes at once each get their own pixel', async ({ gmail }) => {
  const a = await compose(gmail, { to: ['a1@example.com'], subject: 'First of two' });
  const b = await compose(gmail, { to: ['b1@example.com'], subject: 'Second of two' });
  await waitTracked(a);
  await waitTracked(b);
  await send(b);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  await send(a);
  await expect.poll(async () => (await sentStore(gmail)).length).toBe(2);
  const [sb, sa] = await sentStore(gmail);
  const ib = pixelIdsIn(sb.html);
  const ia = pixelIdsIn(sa.html);
  expect(ia).toHaveLength(1);
  expect(ib).toHaveLength(1);
  expect(ia[0]).not.toBe(ib[0]);
  await expect.poll(async () => (await history(ia[0])).message.subject).toBe('First of two');
  await expect.poll(async () => (await history(ib[0])).message.subject).toBe('Second of two');
});

test('pop-out compose window: the draft keeps its pixel and sends tracked', async ({ gmail, context }) => {
  const c = await compose(gmail, { to: ['jo@example.com'], subject: 'Popped out' });
  await waitTracked(c);
  const id = pixelIdsIn(await c.locator('[contenteditable]').innerHTML())[0];
  const draftId = await c.getAttribute('data-draft-id');
  await c.locator('[aria-label="Save & close"]').click();
  const pop = await context.newPage();
  await pop.goto(`https://mail.google.com/mail/u/0/?view=cm&draft=${draftId}`);
  const pc = pop.locator('div[role="dialog"]');
  await waitTracked(pc);
  await pc.locator('div[role=button][aria-label^="Send"]').click();
  await expect(pop.locator('#toast')).toContainText('Message sent');
  expect(pixelIdsIn((await sentStore(pop)).at(-1).html)).toEqual([id]);
  await expect.poll(async () => (await history(id)).message.status).toBe('sent');
});

test('forwarding a tracked email strips the old pixel and adds a new one', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['kim@example.com'], subject: 'Original' });
  await waitTracked(c);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const first = (await sentStore(gmail)).at(-1);
  const oldId = pixelIdsIn(first.html)[0];
  await gmail.waitForTimeout(5500); // Gmail's undo window passes, the message shows in Sent
  await gmail.goto(gmail.url().replace(/#.*$/, `#sent/${first.legacyThreadId}`));
  await gmail.locator('#fwdBtn').click();
  const fwd = gmail.locator('.AO div[role="dialog"]');
  await fwd.locator('div[name="to"] input').fill('lee@example.com');
  await waitTracked(fwd);
  await fwd.locator('div[role=button][aria-label^="Send"]').click();
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const s = (await sentStore(gmail)).at(-1);
  const ids = pixelIdsIn(s.html);
  console.log('[C2] forwarded body pixels:', ids, 'old:', oldId);
  expect(ids).toHaveLength(1);
  expect(ids[0]).not.toBe(oldId);
});

test('Gmail single-page navigation: composes opened after moving between views are still tracked', async ({ gmail }) => {
  for (const h of ['#sent', '#drafts', '#inbox', '#sent']) await gmail.evaluate((x) => (location.hash = x), h);
  const c = await compose(gmail, { to: ['max@example.com'], subject: 'After navigation' });
  await waitTracked(c);
  await send(c);
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  expect(pixelIdsIn((await sentStore(gmail)).at(-1).html)).toHaveLength(1);
});

test('Send pressed with Enter on the focused Send button is recorded as sent', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['kim@example.com'], subject: 'Keyboard send' });
  await waitTracked(c);
  await c.locator('div[role=button][aria-label^="Send"]').focus();
  await gmail.keyboard.press('Enter');
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const [sent] = (await sentStore(gmail)).slice(-1);
  const ids = pixelIdsIn(sent.html);
  expect(ids).toHaveLength(1);
  await expect.poll(async () => (await history(ids[0])).message.status).toBe('sent');
});

test('Gmail asks to confirm a send without subject; answering after a while still records the send', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['lee@example.com'], subject: '' , body: 'No subject on purpose' });
  await waitTracked(c);
  await c.locator('div[role=button][aria-label^="Send"]').click();
  const confirm = gmail.locator('[role=alertdialog]', { hasText: 'without a subject' });
  await expect(confirm).toBeVisible();
  await gmail.waitForTimeout(9000); // well past the 4 s "Gmail refused to send" check
  await confirm.locator('.ok').click();
  await expect(gmail.locator('#toast')).toContainText('Message sent');
  const [sent] = (await sentStore(gmail)).slice(-1);
  const ids = pixelIdsIn(sent.html);
  expect(ids).toHaveLength(1);
  await expect.poll(async () => (await history(ids[0])).message.status).toBe('sent');
});

test('Send refused (confirm cancelled), then the compose discarded: not recorded as sent', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['max@example.com'], subject: '', body: 'Changed my mind' });
  await waitTracked(c);
  const id = pixelIdsIn(await c.locator('[contenteditable]').innerHTML())[0];
  expect(id).toBeTruthy();
  await c.locator('div[role=button][aria-label^="Send"]').click();
  const confirm = gmail.locator('[role=alertdialog]', { hasText: 'without a subject' });
  await expect(confirm).toBeVisible();
  await gmail.waitForTimeout(6000);
  await confirm.locator('.cancel').click();
  await gmail.waitForTimeout(300);
  await c.locator('.discard').click();
  await gmail.waitForTimeout(3000);
  const r = await fetch(`${WORKER}/api/messages/${id}`, { headers: { Authorization: `Bearer ${PASSWORD}` } });
  const status = r.status === 404 ? 'deleted' : (await r.json()).message.status;
  console.log('[C2] cancelled then discarded ->', status);
  expect(status).not.toBe('sent');
  expect((await sentStore(gmail)).filter((m: any) => pixelIdsIn(m.html).includes(id))).toEqual([]);
});

async function statusOf(id: string) {
  const r = await fetch(`${WORKER}/api/messages/${id}`, { headers: { Authorization: `Bearer ${PASSWORD}` } });
  return r.status === 404 ? 'deleted' : (await r.json()).message.status;
}

test('confirm dismissed with Escape, then the compose discarded: not recorded as sent', async ({ gmail }) => {
  const c = await compose(gmail, { to: ['ned@example.com'], subject: '', body: 'Escape instead' });
  await waitTracked(c);
  const id = pixelIdsIn(await c.locator('[contenteditable]').innerHTML())[0];
  await c.locator('div[role=button][aria-label^="Send"]').click();
  const confirm = gmail.locator('[role=alertdialog]', { hasText: 'without a subject' });
  await expect(confirm).toBeVisible();
  await gmail.waitForTimeout(5000);
  await gmail.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await gmail.waitForTimeout(300);
  await c.locator('.discard').click();
  await gmail.waitForTimeout(3000);
  const status = await statusOf(id);
  console.log('[C2] confirm escaped then discarded ->', status);
  expect(status).not.toBe('sent');
});

test('Send with no recipient (Gmail refuses), then the compose discarded at once: not recorded as sent', async ({ gmail }) => {
  const c = await compose(gmail, { to: [], subject: 'Nobody yet', body: 'No recipient' });
  await waitTracked(c);
  const id = pixelIdsIn(await c.locator('[contenteditable]').innerHTML())[0];
  await c.locator('div[role=button][aria-label^="Send"]').click();
  const alert = gmail.locator('[role=alertdialog]', { hasText: 'at least one recipient' });
  await expect(alert).toBeVisible();
  await alert.locator('.ok').click();
  await gmail.waitForTimeout(300);
  await c.locator('.discard').click();
  await gmail.waitForTimeout(3000);
  const status = await statusOf(id);
  console.log('[C2] refused (no recipient) then discarded ->', status);
  expect(status).not.toBe('sent');
});
