import { describe, expect, it } from 'vitest';
import fixtures from './fixtures/recorded-headers.json';
import { api, call, history, sentMessage } from './helpers';

interface Case {
  name: string; kind: 'open' | 'click'; offsetMs: number; method: string; link?: string;
  headers: Record<string, string>; cf: Record<string, unknown>; expected: string; source: string;
}

async function clickToken(id: string, url: string) {
  const r = await api<{ links: { url: string; token: string }[] }>('/api/links', { method: 'POST', body: { messageId: id, urls: [url] } });
  return r.data.links[0].token;
}

describe('classification with recorded request headers (C4)', () => {
  for (const c of (fixtures as { cases: Case[] }).cases) {
    it(`${c.name} -> ${c.expected}`, async () => {
      const id = await sentMessage({ sentAgoMs: c.offsetMs, trackClicks: c.kind === 'click' });
      if (c.kind === 'open') {
        await call(`/p/${id}.gif`, { method: c.method, headers: c.headers, cf: c.cf });
      } else {
        const token = await clickToken(id, c.link!);
        const res = await call(`/c/${token}`, { method: c.method, headers: c.headers, cf: c.cf });
        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toBe(c.link);
      }
      const h = await history(id);
      expect(h.events).toHaveLength(1);
      const e = h.events[0];
      console.log(`[C4] ${c.name.padEnd(42)} ${c.kind.padEnd(5)} -> ${e.classification.padEnd(9)} (${e.reason}); device="${e.device}"`);
      expect(e.classification).toBe(c.expected);
      expect(e.user_agent).toBe(c.headers['User-Agent']);
      expect(e.country).toBe(c.cf.country);
      expect(typeof e.ts).toBe('number');
      // Only real events turn the tick blue.
      expect(h.message.real_opens + h.message.real_clicks > 0).toBe(c.expected === 'real');
    });
  }

  it('link scanner hitting every link within seconds: all burst clicks become bot', async () => {
    const id = await sentMessage({ sentAgoMs: 600_000, trackClicks: true });
    const links = ['https://example.com/one', 'https://example.com/two?x=1', 'https://example.com/three#top'];
    const r = await api<{ links: { url: string; token: string }[] }>('/api/links', { method: 'POST', body: { messageId: id, urls: links } });
    const ips = ['203.0.113.120', '203.0.113.121', '203.0.113.122'];
    for (let i = 0; i < links.length; i++) {
      await call(`/c/${r.data.links[i].token}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'CF-Connecting-IP': ips[i] },
        cf: { asn: 64500, asOrganization: 'Example Broadband', country: 'US' },
      });
    }
    const h = await history(id);
    console.log('[C4] link_scanner_burst classifications:', h.events.map((e: any) => `${e.classification}(${e.reason})`).join(', '));
    expect(h.events).toHaveLength(3);
    expect(h.events.every((e: any) => e.classification === 'bot')).toBe(true);
    expect(h.message.real_clicks).toBe(0);
  });

  it('one human click on one link later on is real', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000, trackClicks: true });
    const r = await api<{ links: { url: string; token: string }[] }>('/api/links', { method: 'POST', body: { messageId: id, urls: ['https://example.com/deck'] } });
    await call(`/c/${r.data.links[0].token}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 'CF-Connecting-IP': '203.0.113.130' },
      cf: { asn: 64504, asOrganization: 'Example Mobile', country: 'GB' },
    });
    const h = await history(id);
    expect(h.events[0].classification).toBe('real');
    expect(h.message.real_clicks).toBe(1);
  });

  it('a later real open from a new place is flagged as possibly forwarded', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000 });
    const ua1 = 'Mozilla/4.0 (compatible; ms-office; MSOffice 16)';
    await call(`/p/${id}.gif`, { headers: { 'User-Agent': ua1, 'CF-Connecting-IP': '203.0.113.140' }, cf: { asn: 64503, asOrganization: 'Example Broadband', country: 'GB' } });
    await call(`/p/${id}.gif`, { headers: { 'User-Agent': ua1, 'CF-Connecting-IP': '203.0.113.141' }, cf: { asn: 64503, asOrganization: 'Example Broadband', country: 'GB' } });
    await call(`/p/${id}.gif`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)', 'CF-Connecting-IP': '198.51.100.200' },
      cf: { asn: 64510, asOrganization: 'Other Telecom', country: 'DE' },
    });
    const h = await history(id);
    expect(h.events.map((e: any) => e.forwarded_suspect)).toEqual([0, 0, 1]);
    expect(h.events.every((e: any) => e.classification === 'real')).toBe(true);
  });
});
