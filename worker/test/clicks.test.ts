import { describe, expect, it } from 'vitest';
import { api, call, history, sentMessage } from './helpers';

const HUMAN = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
const ISP = { asn: 64500, asOrganization: 'Example Broadband', country: 'GB' };

async function seal(id: string, urls: string[]) {
  const r = await api<{ links: { url: string; token: string }[] }>('/api/links', { method: 'POST', body: { messageId: id, urls } });
  expect(r.status).toBe(200);
  return r.data.links;
}

const UNUSUAL = [
  'https://example.com/search?q=a+b&lang=si&x=%20y',
  'https://example.com/page#section-2',
  'https://example.com/path?utm_source=mail&a[]=1&a[]=2#frag?not=query',
  'https://例え.jp/パス?名前=値',
  'https://user:pa%40ss@example.com:8443/a/b;param?x=%E2%9C%93',
  'http://example.com/a%2Fb/../c?redirect=https%3A%2F%2Fother.example%2F',
  "https://example.com/it's(quoted)\"and<angles>",
  'https://example.com/' + 'long-segment/'.repeat(150),
];

describe('click tracking (C6)', () => {
  it('redirects to the exact original URL, for query strings, fragments and unusual characters', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000, trackClicks: true });
    const links = await seal(id, UNUSUAL);
    expect(links).toHaveLength(UNUSUAL.length);
    for (const l of links) {
      expect(l.token).toMatch(/^[A-Za-z0-9_-]+$/);
      // token is opaque: the destination is not readable from it
      expect(l.token).not.toContain('example');
      const res = await call(`/c/${l.token}`, { headers: { ...HUMAN, 'CF-Connecting-IP': '203.0.113.' + (10 + links.indexOf(l)) }, cf: ISP });
      console.log(`[C6] ${res.status} -> ${res.headers.get('location')?.slice(0, 90)}`);
      expect(res.status).toBe(302);
      // HTTP headers carry bytes: the Location must be ASCII (non-ASCII percent-encoded, as browsers
      // do) and must resolve to exactly the same address as the original link.
      const loc = res.headers.get('location')!;
      expect(loc).toMatch(/^[\x21-\x7e]+$/);
      expect(loc).toBe(new URL(l.url).href);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('records each click with its destination', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000, trackClicks: true });
    const [l] = await seal(id, ['https://example.com/deck?id=7']);
    await call(`/c/${l.token}`, { headers: { ...HUMAN, 'CF-Connecting-IP': '203.0.113.60' }, cf: ISP });
    const h = await history(id);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ kind: 'click', link_url: 'https://example.com/deck?id=7', classification: 'real' });
  });

  it('still redirects when storage errors (original link always reached)', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000, trackClicks: true });
    const [l] = await seal(id, ['https://example.com/still-works?a=1#b']);
    const broken = { prepare() { throw new Error('D1 down'); }, batch() { throw new Error('D1 down'); } };
    const res = await call(`/c/${l.token}`, { headers: HUMAN, envOverride: { DB: broken } });
    console.log('[C6] storage broken ->', res.status, res.headers.get('location'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://example.com/still-works?a=1#b');
  });

  it('still redirects for a message that no longer exists (deleted by retention)', async () => {
    const links = await seal('AAAAAAAAAAAAAAAAAAAAAA', ['https://example.com/old']);
    const res = await call(`/c/${links[0].token}`, { headers: HUMAN });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://example.com/old');
  });

  it('refuses non-web schemes and tampered tokens', async () => {
    const id = await sentMessage({ trackClicks: true });
    const links = await seal(id, ['javascript:alert(1)', 'mailto:a@b.com', 'data:text/html,hi', 'https://ok.example/']);
    expect(links.map((l) => l.url)).toEqual(['https://ok.example/']);
    const t = links[0].token;
    const tampered = t.slice(0, -2) + (t.endsWith('A') ? 'BB' : 'AA');
    expect((await call(`/c/${tampered}`)).status).toBe(400);
  });

  it('a token sealed with another key does not open (no open redirect)', async () => {
    const id = await sentMessage({ trackClicks: true });
    const [l] = await seal(id, ['https://example.com/x']);
    const res = await call(`/c/${l.token}`, { envOverride: { LINK_KEY: 'HyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4' } });
    expect(res.status).toBe(400);
  });

  it('click tracking is per email: stored with the message as on/off', async () => {
    const on = await sentMessage({ trackClicks: true });
    const off = await sentMessage({ trackClicks: false });
    expect((await history(on)).message.track_clicks).toBe(1);
    expect((await history(off)).message.track_clicks).toBe(0);
  });
});
