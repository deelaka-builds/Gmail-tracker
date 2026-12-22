import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { CHROME_UA, GMAIL_PROXY_UA, SENDER_IP, api, call, history, hitPixel, sentMessage } from './helpers';

// A desktop Chrome UA fetch from Google LLC's network 14 s after sending must not count as a real
// open, so the genuine first open through Gmail's image proxy is not flagged as "possibly forwarded".
const google = { asn: 15169, asOrganization: 'Google LLC', country: 'US' };
const vpn = { asn: 64505, asOrganization: 'Example VPN', country: 'CH' };
const DB = (env as unknown as { DB: D1Database }).DB;

describe('cloud networks are scanners unless they carry a mail-proxy signature', () => {
  it('early Google-network Chrome fetch 14 s after sending is uncertain and the first genuine open is a plain open', async () => {
    const id = await sentMessage({ sentAgoMs: 14_000, subject: 'Sample outreach email' });
    await hitPixel(id, CHROME_UA, '74.125.210.15', google); // T+14s
    let h = await history(id);
    expect(h.events[0].classification).toBe('proxy'); // within 120 s of sending: uncertain
    expect(h.events[0].reason).toBe('arrived_within_moments');
    // recipient opens three times through Gmail's image proxy (different proxy IPs)
    for (const ip of ['66.249.84.21', '66.249.84.22', '66.249.84.23']) {
      await call(`/p/${id}.gif`, { headers: { 'User-Agent': GMAIL_PROXY_UA, 'CF-Connecting-IP': ip }, cf: google, envOverride: { PREFETCH_WINDOW_SECONDS: '0', OPEN_SCAN_WINDOW_SECONDS: '0' } });
    }
    h = await history(id);
    console.log('[cloud] sample sequence live ->', h.events.map((e: any) => `${e.classification}(${e.reason},fwd=${e.forwarded_suspect})`).join(', '));
    expect(h.events.map((e: any) => e.classification)).toEqual(['proxy', 'real', 'real', 'real']);
    expect(h.events.map((e: any) => e.forwarded_suspect)).toEqual([0, 0, 0, 0]);
    expect(h.message.real_opens).toBe(3);
  });

  it('a Microsoft-network image fetch is uncertain (Outlook.com proxy or a scan), never real', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000 });
    await hitPixel(id, CHROME_UA, '52.96.88.6', { asn: 8075, asOrganization: 'Microsoft Corporation', country: 'IE' });
    const h = await history(id);
    expect(h.events[0].classification).toBe('proxy');
    expect(h.events[0].reason).toBe('microsoft_network_fetch');
    expect(h.message.uncertain).toBe(1);
    expect(h.message.real_opens).toBe(0);
  });

  it('a Microsoft-network click is a scanner (Safe Links)', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000, trackClicks: true });
    const r = await api<{ links: { url: string; token: string }[] }>('/api/links', { method: 'POST', body: { messageId: id, urls: ['https://example.com/deck'] } });
    await call(`/c/${r.data.links[0].token}`, { headers: { 'User-Agent': CHROME_UA, 'CF-Connecting-IP': '52.96.88.7' }, cf: { asn: 8075, asOrganization: 'Microsoft Corporation', country: 'IE' } });
    const h = await history(id);
    expect(h.events[0].classification).toBe('bot');
    expect(h.message.real_clicks).toBe(0);
  });
});

describe('"possibly forwarded" compares only against earlier real opens', () => {
  it('scanner, self and uncertain events before the first real open do not make it "forwarded"', async () => {
    const id = await sentMessage({ sentAgoMs: 5 * 60_000 });
    await hitPixel(id, 'Mozilla/4.0 (compatible; ms-office; MSOffice 16)', SENDER_IP, vpn); // sender IP
    await hitPixel(id, 'YahooMailProxy; https://senders.yahooinc.com/mail-proxy-servers', '67.195.10.10', { asn: 36646, asOrganization: 'Yahoo', country: 'US' }); // uncertain
    await hitPixel(id, 'Mozilla/5.0', '17.58.10.10', { asn: 714, asOrganization: 'Apple Inc.', country: 'US' }); // Apple MPP, uncertain
    await hitPixel(id, CHROME_UA, '3.91.20.7', { asn: 16509, asOrganization: 'Amazon.com, Inc.', country: 'US' }); // scanner
    await hitPixel(id, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', '203.0.113.150', { asn: 64504, asOrganization: 'Example Mobile', country: 'GB' });
    const h = await history(id);
    console.log('[cloud] before first real ->', h.events.map((e: any) => `${e.classification}(fwd=${e.forwarded_suspect})`).join(', '));
    expect(h.events.map((e: any) => e.classification)).toEqual(['self', 'proxy', 'apple_mpp', 'bot', 'real']);
    expect(h.events[4].forwarded_suspect).toBe(0);
  });

  it('when my own view is recognised after the fact, a later open that was compared against it is no longer "forwarded"', async () => {
    const id = await sentMessage({ sentAgoMs: 600_000 });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.31', google); // really me, signal not yet arrived
    await hitPixel(id, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', '203.0.113.151', { asn: 64504, asOrganization: 'Example Mobile', country: 'GB' });
    expect((await history(id)).events.map((e: any) => e.forwarded_suspect)).toEqual([0, 1]);
    await api('/api/self', { method: 'POST', body: { ids: [id] } });
    const h = await history(id);
    console.log('[cloud] after self signal ->', h.events.map((e: any) => `${e.classification}(fwd=${e.forwarded_suspect})`).join(', '));
    expect(h.events.map((e: any) => e.classification)).toEqual(['self', 'real']);
    expect(h.events[1].forwarded_suspect).toBe(0);
  });
});

describe('events stored under the old rules are reclassified', () => {
  it('stored sequence under old rules: 3 real opens, first genuine open plain "Opened", early Google fetch uncertain', async () => {
    const sentAt = Date.now() - 2 * 3_600_000;
    const s = (sec: number) => sentAt + sec * 1000;
    const id = 'StoredSequenceTestAAAA'; // 22 chars, like a real id
    await DB.prepare(
      `INSERT INTO messages (id, status, created_at, sent_at, subject, recipients, recipient_count, sender_ip_hash, updated_at)
       VALUES (?, 'sent', ?, ?, 'Sample outreach email', '[{"email":"recipient@example.com","type":"to"}]', 1, 'sender-ip-hash', ?)`,
    ).bind(id, sentAt - 60_000, sentAt, sentAt).run();
    // Rows as stored under the previous rules.
    const rows: [number, string, number | null, string | null, string, string, string, string, number][] = [
      [s(14), 'google-scanner-ip', 15169, 'Google LLC', CHROME_UA, 'Chrome on Windows', 'real', 'direct_open', 0], // T+14s
      [s(40), 'google-proxy-a', 15169, 'Google LLC', GMAIL_PROXY_UA, 'Gmail (Google image proxy)', 'self', 'self_view', 0], // sender view in Gmail
      [s(217), 'google-proxy-b', 15169, 'Google LLC', GMAIL_PROXY_UA, 'Gmail (Google image proxy)', 'real', 'gmail_proxy_open', 1], // T+217s recipient
      [s(417), 'google-proxy-c', 15169, 'Google LLC', GMAIL_PROXY_UA, 'Gmail (Google image proxy)', 'real', 'gmail_proxy_open', 0], // T+417s recipient
      [s(458), 'google-proxy-d', 15169, 'Google LLC', GMAIL_PROXY_UA, 'Gmail (Google image proxy)', 'real', 'gmail_proxy_open', 0], // T+458s recipient
    ];
    for (const [ts, ipHash, asn, org, ua, device, cls, reason, fwd] of rows) {
      await DB.prepare(
        `INSERT INTO events (message_id, kind, ts, method, ip_hash, country, asn, as_org, user_agent, device, classification, reason, forwarded_suspect)
         VALUES (?, 'open', ?, 'GET', ?, 'US', ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, ts, ipHash, asn, org, ua, device, cls, reason, fwd).run();
    }
    // Simulate a database whose stored rules version is older than this Worker's.
    await DB.prepare(`DELETE FROM meta WHERE key = 'rules_version'`).run();

    const h = await history(id);
    console.log('[cloud] stored sequence ->', h.events.map((e: any) => `${e.classification}(${e.reason},fwd=${e.forwarded_suspect})`).join(', '));
    expect(h.events.map((e: any) => e.classification)).toEqual(['proxy', 'self', 'real', 'real', 'real']);
    expect(h.events[0].reason).toBe('arrived_within_moments');
    expect(h.events.map((e: any) => e.forwarded_suspect)).toEqual([0, 0, 0, 0, 0]);
    expect(h.message.real_opens).toBe(3);
    expect(h.message.first_real_at).toBe(s(217));
  });

  it('a Microsoft image fetch stored as a scanner by the previous fix becomes uncertain again', async () => {
    const sentAt = Date.now() - 2 * 3_600_000;
    const id = 'MicrosoftStoredAsBotAA'; // 22 chars
    await DB.prepare(
      `INSERT INTO messages (id, status, created_at, sent_at, subject, recipients, recipient_count, updated_at)
       VALUES (?, 'sent', ?, ?, 'Outlook reader', '[{"email":"recipient@example.com","type":"to"}]', 1, ?)`,
    ).bind(id, sentAt - 60_000, sentAt, sentAt).run();
    await DB.prepare(
      `INSERT INTO events (message_id, kind, ts, method, ip_hash, country, asn, as_org, user_agent, device, classification, reason, forwarded_suspect)
       VALUES (?, 'open', ?, 'GET', 'ms-ip', 'IE', 8075, 'Microsoft Corporation', ?, 'Chrome on Windows', 'bot', 'microsoft_network_scan', 0)`,
    ).bind(id, sentAt + 1_800_000, CHROME_UA).run();
    // A Worker deployed with the previous fix recorded rules version 2.
    await DB.prepare(`INSERT INTO meta (key, value) VALUES ('rules_version', '2') ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run();

    const h = await history(id);
    expect(h.events[0].classification).toBe('proxy');
    expect(h.events[0].reason).toBe('microsoft_network_fetch');
    expect(h.message.uncertain).toBe(1);
  });
});
