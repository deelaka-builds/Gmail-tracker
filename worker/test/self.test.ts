import { describe, expect, it } from 'vitest';
import { GMAIL_PROXY_UA, SENDER_IP, api, call, history, hitPixel, sentMessage } from './helpers';

const google = { asn: 15169, asOrganization: 'Google LLC', country: 'US' };
const ME = 'me@example.com';

describe('self-opens are never counted (C3)', () => {
  it('my own view in Gmail: proxy hit BEFORE the extension signal is reclassified as self', async () => {
    const id = await sentMessage({ sentAgoMs: 600_000 });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.11', google);
    expect((await history(id)).events[0].classification).toBe('real');
    const r = await api('/api/self', { method: 'POST', body: { ids: [id] } });
    expect(r.data.reclassified).toBe(1);
    const h = await history(id);
    console.log('[C3] proxy hit then self signal ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('self');
    expect(h.events[0].reason).toBe('self_view');
    expect(h.message.real_opens).toBe(0);
  });

  it('my own view in Gmail: proxy hit AFTER the extension signal is recorded as self', async () => {
    const id = await sentMessage({ sentAgoMs: 600_000 });
    await api('/api/self', { method: 'POST', body: { ids: [id] } });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.12', google);
    const h = await history(id);
    console.log('[C3] self signal then proxy hit ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('self');
    expect(h.message.real_opens).toBe(0);
  });

  it('a recipient open outside the self window still counts after I viewed the thread', async () => {
    const id = await sentMessage({ sentAgoMs: 600_000 });
    await api('/api/self', { method: 'POST', body: { ids: [id] } });
    // a window of 0 s makes the earlier self signal "far away" from this hit
    await call(`/p/${id}.gif`, { headers: { 'User-Agent': GMAIL_PROXY_UA, 'CF-Connecting-IP': '66.249.84.13' }, cf: google, envOverride: { SELF_WINDOW_SECONDS: '0' } });
    const h = await history(id);
    expect(h.events[0].classification).toBe('real');
  });

  it('open from my own IP within the configured window after sending is self', async () => {
    const id = await sentMessage({ sentAgoMs: 5 * 60_000 });
    await hitPixel(id, 'Mozilla/4.0 (compatible; ms-office; MSOffice 16)', SENDER_IP);
    const h = await history(id);
    console.log('[C3] sender IP within window ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('self');
    expect(h.events[0].reason).toBe('sender_ip_window');
  });

  it('the sender-IP window is configurable (outside it, the same IP counts)', async () => {
    const id = await sentMessage({ sentAgoMs: 5 * 60_000 });
    await call(`/p/${id}.gif`, {
      headers: { 'User-Agent': 'Mozilla/4.0 (compatible; ms-office; MSOffice 16)', 'CF-Connecting-IP': SENDER_IP },
      cf: { asn: 64500, asOrganization: 'Example Broadband', country: 'GB' },
      envOverride: { SENDER_IP_WINDOW_MINUTES: '2' },
    });
    const h = await history(id);
    console.log('[C3] sender IP outside a 2-minute window ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('real');
  });

  it('hits while the message is still a draft (compose preview) are self', async () => {
    const created = await api<{ id: string }>('/api/messages', { method: 'POST' });
    await hitPixel(created.data.id, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', '203.0.113.150');
    const h = await history(created.data.id);
    expect(h.events[0].classification).toBe('self');
    expect(h.events[0].reason).toBe('before_send');
  });

  it('email sent to myself: opening it in my inbox (extension signal) is self', async () => {
    const created = await api<{ id: string }>('/api/messages', { method: 'POST' });
    const id = created.data.id;
    await api(`/api/messages/${id}/sent`, { method: 'POST', body: { subject: 'note to self', recipients: [{ email: ME, type: 'to' }], toSelf: true, sentAt: Date.now() - 120_000 } });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.14', google);
    await api('/api/self', { method: 'POST', body: { ids: [id] } });
    const h = await history(id);
    expect(h.message.to_self).toBe(1);
    expect(h.events[0].classification).toBe('self');
  });

  it('self signal rejects malformed ids', async () => {
    expect((await api('/api/self', { method: 'POST', body: { ids: ['bad id'] } })).status).toBe(400);
  });
  it('an email sent only to myself: every open and click is mine, never counted', async () => {
    const id = await sentMessage({ sentAgoMs: 600_000, recipients: [{ email: ME, type: 'to' }], toSelf: true });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.14', google);
    const h = await history(id);
    console.log('[C3] email to myself, opened later ->', h.events[0].classification, h.events[0].reason);
    expect(h.events[0].classification).toBe('self');
    expect(h.events[0].reason).toBe('to_self');
    expect(h.message.real_opens).toBe(0);
  });
  it('my view in Gmail only covers Google image proxy fetches: a recipient opening in Apple Mail at the same moment still counts', async () => {
    const id = await sentMessage({ sentAgoMs: 600_000 });
    await hitPixel(id, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', '203.0.113.30');
    await api('/api/self', { method: 'POST', body: { ids: [id] } });
    await hitPixel(id, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko)', '203.0.113.31');
    const h = await history(id);
    console.log('[C3] recipient opens around my own Gmail view ->', h.events.map((e: { classification: string; reason: string }) => e.classification + '/' + e.reason));
    expect(h.events.every((e: { classification: string }) => e.classification === 'real')).toBe(true);
    expect(h.message.real_opens).toBe(2);
  });
});
