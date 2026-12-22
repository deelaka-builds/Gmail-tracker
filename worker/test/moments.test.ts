import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { AUTH, CHROME_UA, GMAIL_PROXY_UA, SENDER_IP, api, call, history, hitPixel, sentMessage } from './helpers';

// Opens that arrive less than 120 s after the email's sent time are uncertain ("proxy" class, reason
// arrived_within_moments), whatever the network, user agent or mail-proxy signature.
const google = { asn: 15169, asOrganization: 'Google LLC', country: 'US' };
const mobile = { asn: 64504, asOrganization: 'Example Mobile', country: 'GB' };
const IPHONE_MAIL_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const DB = (env as unknown as { DB: D1Database }).DB;
const MOMENTS_LABEL = 'Arrived within moments of sending, likely an automated scan';

describe('opens within moments of sending are uncertain', () => {
  it('Chrome on Windows from Google LLC 14 s after sending -> uncertain', async () => {
    const id = await sentMessage({ sentAgoMs: 14_000 });
    await hitPixel(id, CHROME_UA, '74.125.210.15', google);
    const h = await history(id);
    console.log('[moments] Chrome/Windows, Google LLC, 14 s ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('proxy');
    expect(h.events[0].reason).toBe('arrived_within_moments');
    expect(h.message.real_opens).toBe(0);
    expect(h.message.uncertain).toBe(1);
  });

  it('Gmail image proxy open 60 s after sending -> uncertain', async () => {
    const id = await sentMessage({ sentAgoMs: 60_000 });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.40', google);
    const h = await history(id);
    console.log('[moments] Gmail proxy, 60 s ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('proxy');
    expect(h.events[0].reason).toBe('arrived_within_moments');
    expect(h.message.real_opens).toBe(0);
  });

  it('Gmail image proxy open 3 minutes after sending -> real', async () => {
    const id = await sentMessage({ sentAgoMs: 3 * 60_000 });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.41', google);
    const h = await history(id);
    console.log('[moments] Gmail proxy, 3 min ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('real');
    expect(h.message.real_opens).toBe(1);
  });

  it('Apple Mail on iPhone 10 minutes after sending -> real', async () => {
    const id = await sentMessage({ sentAgoMs: 10 * 60_000 });
    await hitPixel(id, IPHONE_MAIL_UA, '203.0.113.160', mobile);
    const h = await history(id);
    console.log('[moments] Apple Mail on iPhone, 10 min ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('real');
    expect(h.message.real_opens).toBe(1);
  });

  it('the window is exactly 120 s: 119 s is uncertain, 121 s is real', async () => {
    const a = await sentMessage({ sentAgoMs: 119_000 });
    await hitPixel(a, GMAIL_PROXY_UA, '66.249.84.42', google);
    expect((await history(a)).events[0].classification).toBe('proxy');
    const b = await sentMessage({ sentAgoMs: 121_000 });
    await hitPixel(b, GMAIL_PROXY_UA, '66.249.84.43', google);
    expect((await history(b)).events[0].classification).toBe('real');
  });

  it('whatever the user agent or network: Apple prefetch and an iPhone Mail open inside the window are uncertain too', async () => {
    const id = await sentMessage({ sentAgoMs: 30_000 });
    await hitPixel(id, 'Mozilla/5.0', '17.58.10.11', { asn: 714, asOrganization: 'Apple Inc.', country: 'US' });
    await hitPixel(id, IPHONE_MAIL_UA, '203.0.113.161', mobile);
    const h = await history(id);
    expect(h.events.map((e: any) => `${e.classification}/${e.reason}`)).toEqual(['proxy/arrived_within_moments', 'proxy/arrived_within_moments']);
  });

  it('the rule applies to opens only: me, bots and clicks are handled as before', async () => {
    // me: from my own IP right after sending
    const mine = await sentMessage({ sentAgoMs: 14_000 });
    await hitPixel(mine, CHROME_UA, SENDER_IP, google);
    expect((await history(mine)).events[0].classification).toBe('self');
    // a bot user agent and a HEAD request
    const bots = await sentMessage({ sentAgoMs: 14_000 });
    await hitPixel(bots, 'python-requests/2.31', '203.0.113.162', mobile);
    await hitPixel(bots, CHROME_UA, '203.0.113.163', mobile, 'HEAD');
    expect((await history(bots)).events.map((e: any) => e.classification)).toEqual(['bot', 'bot']);
    // my own view in Gmail
    const view = await sentMessage({ sentAgoMs: 30_000 });
    await api('/api/self', { method: 'POST', body: { ids: [view] } });
    await hitPixel(view, GMAIL_PROXY_UA, '66.249.84.44', google);
    expect((await history(view)).events[0].classification).toBe('self');
    // a click 60 s after sending from an ordinary connection
    const clk = await sentMessage({ sentAgoMs: 60_000, trackClicks: true });
    const r = await api<{ links: { url: string; token: string }[] }>('/api/links', { method: 'POST', body: { messageId: clk, urls: ['https://example.com/deck'] } });
    await call(`/c/${r.data.links[0].token}`, { headers: { 'User-Agent': IPHONE_MAIL_UA, 'CF-Connecting-IP': '203.0.113.164' }, cf: mobile });
    const h = await history(clk);
    expect(h.events[0].kind).toBe('click');
    expect(h.events[0].classification).toBe('real');
  });

  it('scheduled send: the 120 s counts from the scheduled time', async () => {
    const c = await api<{ id: string }>('/api/messages', { method: 'POST' });
    const at = Date.now() - 60_000;
    await api(`/api/messages/${c.data.id}/sent`, { method: 'POST', body: { subject: 'Later', recipients: [{ email: 'x@example.com' }], scheduled: true, scheduledAt: at } });
    await hitPixel(c.data.id, GMAIL_PROXY_UA, '66.249.84.45', google);
    expect((await history(c.data.id)).events[0].reason).toBe('arrived_within_moments');
  });

  it('the window length is the named default and can be switched off', async () => {
    const id = await sentMessage({ sentAgoMs: 14_000 });
    await call(`/p/${id}.gif`, { headers: { 'User-Agent': GMAIL_PROXY_UA, 'CF-Connecting-IP': '66.249.84.46' }, cf: google, envOverride: { PREFETCH_WINDOW_SECONDS: '0', OPEN_SCAN_WINDOW_SECONDS: '0' } });
    expect((await history(id)).events[0].classification).toBe('real');
  });

  it('the reason is worded for the history page', async () => {
    const id = await sentMessage({ sentAgoMs: 20_000 });
    await hitPixel(id, CHROME_UA, '74.125.210.17', google);
    const res = await call(`/dashboard/m/${id}`, { headers: AUTH });
    expect(await res.text()).toContain(MOMENTS_LABEL);
  });
});

async function insertMessage(id: string, subject: string, sentAt: number) {
  await DB.prepare(
    `INSERT INTO messages (id, status, created_at, sent_at, subject, recipients, recipient_count, sender_ip_hash, updated_at)
     VALUES (?, 'sent', ?, ?, ?, '[{"email":"recipient@example.com","type":"to"}]', 1, 'laptop-ip-hash', ?)`,
  ).bind(id, sentAt - 60_000, sentAt, subject, sentAt).run();
}
async function insertOpen(id: string, ts: number, ipHash: string, ua: string, device: string, org: string, asn: number, cls: string, reason: string, fwd = 0) {
  await DB.prepare(
    `INSERT INTO events (message_id, kind, ts, method, ip_hash, country, asn, as_org, user_agent, device, classification, reason, forwarded_suspect)
     VALUES (?, 'open', ?, 'GET', ?, 'US', ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, ts, ipHash, asn, org, ua, device, cls, reason, fwd).run();
}
const realCount = async (id: string) =>
  (await DB.prepare(`SELECT COUNT(*) AS n FROM events WHERE message_id=? AND kind='open' AND classification='real'`).bind(id).first<{ n: number }>())!.n;

describe('re-checking stored events', () => {
  it('an uncertain first open followed by a real open at 3 hours: one real open, no "possibly forwarded"', async () => {
    const id = await sentMessage({ sentAgoMs: 3 * 3_600_000 });
    const sentAt = (await history(id)).message.sent_at as number;
    // stored by this Worker: the first open, 14 s after sending
    await insertOpen(id, sentAt + 14_000, 'scanner-ip', CHROME_UA, 'Chrome on Windows', 'Google LLC', 15169, 'proxy', 'arrived_within_moments');
    // and a genuine open now (3 h after sending) from another place
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.47', google);
    const h = await history(id);
    console.log('[moments] uncertain then real at 3 h ->', h.events.map((e: any) => `${e.classification}(fwd=${e.forwarded_suspect})`).join(', '), `real_opens=${h.message.real_opens}`);
    expect(h.events.map((e: any) => e.classification)).toEqual(['proxy', 'real']);
    expect(h.events[1].forwarded_suspect).toBe(0);
    expect(h.message.real_opens).toBe(1);
    expect(h.message.uncertain).toBe(1);
  });

  it('stored under the old rules (real, then real flagged forwarded): re-checking leaves one real open and no forwarded flag', async () => {
    const sentAt = Date.now() - 4 * 3_600_000;
    const id = 'MomentsStoredOldRulesA';
    await insertMessage(id, 'Stored under the old rules', sentAt);
    await insertOpen(id, sentAt + 14_000, 'scanner-ip', CHROME_UA, 'Chrome on Windows', 'Google LLC', 15169, 'real', 'direct_open');
    await insertOpen(id, sentAt + 3 * 3_600_000, 'proxy-ip', GMAIL_PROXY_UA, 'Gmail (Google image proxy)', 'Google LLC', 15169, 'real', 'gmail_proxy_open', 1);
    await DB.prepare(`INSERT INTO meta (key, value) VALUES ('rules_version', '3') ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run();
    const h = await history(id);
    expect(h.events.map((e: any) => e.classification)).toEqual(['proxy', 'real']);
    expect(h.events[0].reason).toBe('arrived_within_moments');
    expect(h.events.map((e: any) => e.forwarded_suspect)).toEqual([0, 0]);
    expect(h.message.real_opens).toBe(1);
  });

  it('re-checking 10 stored messages with early opens turns them uncertain while keeping a later genuine open real', async () => {
    const subjects = [
      'Quarterly review', 'Project proposal', 'Follow-up notes', 'Schedule update', 'Design feedback',
      'Weekly summary', 'Meeting agenda', 'Partnership intro', 'Release checklist', 'Account summary',
    ];
    const sentAt = Date.now() - 2 * 3_600_000;
    const ids = subjects.map((_, i) => ('MomentsEmail' + String(i + 1).padStart(2, '0')).padEnd(22, 'A'));
    for (let i = 0; i < ids.length; i++) {
      await insertMessage(ids[i], subjects[i], sentAt + i * 60_000);
      // as the previous rules stored it: Chrome on Windows, Google LLC, US, 14 s after sending, "real"
      await insertOpen(ids[i], sentAt + i * 60_000 + 14_000, 'scanner-' + i, CHROME_UA, 'Chrome on Windows', 'Google LLC', 15169, 'real', 'direct_open');
    }
    // control: the same early open, then a genuine Gmail open an hour later: must stay one real open
    const control = 'MomentsEmailControlAAA';
    await insertMessage(control, 'control: genuine open an hour later', sentAt);
    await insertOpen(control, sentAt + 14_000, 'scanner-c', CHROME_UA, 'Chrome on Windows', 'Google LLC', 15169, 'real', 'direct_open');
    await insertOpen(control, sentAt + 3_600_000, 'proxy-c', GMAIL_PROXY_UA, 'Gmail (Google image proxy)', 'Google LLC', 15169, 'real', 'gmail_proxy_open', 1);
    await DB.prepare(`INSERT INTO meta (key, value) VALUES ('rules_version', '3') ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run();

    const all = [...ids, control];
    const before = new Map<string, number>();
    for (const id of all) before.set(id, await realCount(id));

    // opening the dashboard is what triggers the re-check
    const page = await (await call('/dashboard', { headers: AUTH })).text();
    const rows: string[] = ['[moments] real opens before -> after (stored rows, previous rules -> new rules)'];
    for (let i = 0; i < all.length; i++) {
      const h = await history(all[i]);
      const name = i < subjects.length ? subjects[i] : 'control: genuine open an hour later';
      rows.push(`[moments]   ${name.padEnd(38)} ${before.get(all[i])} -> ${h.message.real_opens}   uncertain ${h.message.uncertain}   tick ${h.message.real_opens > 0 ? 'blue' : h.message.uncertain > 0 ? 'grey double' : 'single'}`);
      if (i < subjects.length) {
        expect(before.get(all[i])).toBe(1);
        expect(h.message.real_opens).toBe(0);
        expect(h.message.uncertain).toBe(1);
        expect(h.events[0].reason).toBe('arrived_within_moments');
      } else {
        expect(h.message.real_opens).toBe(1);
        expect(h.events.map((e: any) => e.forwarded_suspect)).toEqual([0, 0]);
      }
    }
    console.log(rows.join('\n'));
    // Dashboard totals after the re-check equal the totals of the stored events (the test database also holds
    // other tests' emails), and the 10 emails contribute nothing to either.
    const opened = (await DB.prepare(`SELECT COUNT(DISTINCT e.message_id) AS n FROM events e JOIN messages m ON m.id = e.message_id WHERE m.status != 'draft' AND e.classification = 'real'`).first<{ n: number }>())!.n;
    const realOpens = (await DB.prepare(`SELECT COUNT(*) AS n FROM events e JOIN messages m ON m.id = e.message_id WHERE m.status != 'draft' AND e.classification = 'real' AND e.kind = 'open'`).first<{ n: number }>())!.n;
    const statOf = (html: string, label: string) => Number(html.match(new RegExp(`<b>(\\d+)</b><span>${label}</span>`))![1]);
    expect(page.length).toBeGreaterThan(0);
    const after = await (await call('/dashboard', { headers: AUTH })).text();
    expect(statOf(after, 'Opened')).toBe(opened);
    expect(statOf(after, 'Real opens')).toBe(realOpens);
    const stuck = await DB.prepare(`SELECT COUNT(*) AS n FROM events WHERE message_id IN (${ids.map(() => '?').join(',')}) AND classification = 'real'`).bind(...ids).first<{ n: number }>();
    expect(stuck!.n).toBe(0);
    console.log(`[moments] dashboard totals after the re-check: Opened ${statOf(after, 'Opened')}, Real opens ${statOf(after, 'Real opens')} (the 10 emails contribute 0)`);
  });
});
