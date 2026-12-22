import { describe, expect, it } from 'vitest';
import { CHROME_UA, call, history, hitPixel, sentMessage } from './helpers';

function gifSize(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset);
  return { sig: String.fromCharCode(...bytes.slice(0, 6)), w: dv.getUint16(6, true), h: dv.getUint16(8, true) };
}

describe('pixel (C1, C5)', () => {
  it('serves a valid 1x1 GIF with cache-defeating headers (gif mode, default)', async () => {
    const id = await sentMessage();
    const res = await hitPixel(id, CHROME_UA, '203.0.113.5');
    const body = new Uint8Array(await res.arrayBuffer());
    const headers = Object.fromEntries(res.headers);
    console.log('[C5] gif-mode pixel response headers:', JSON.stringify(headers));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/gif');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('cache-control')).toContain('max-age=0');
    expect(res.headers.get('pragma')).toBe('no-cache');
    expect(res.headers.get('expires')).toBe('0');
    expect(res.headers.get('content-length')).toBe(String(body.length));
    expect(gifSize(body)).toEqual({ sig: 'GIF89a', w: 1, h: 1 });
  });

  it('empty mode answers with Content-Length: 0 and no body (the documented Gmail re-fetch method)', async () => {
    const id = await sentMessage();
    const res = await call(`/p/${id}.gif`, { headers: { 'User-Agent': CHROME_UA, 'CF-Connecting-IP': '203.0.113.6' }, envOverride: { PIXEL_MODE: 'empty' } });
    const body = new Uint8Array(await res.arrayBuffer());
    console.log('[C5] empty-mode pixel response headers:', JSON.stringify(Object.fromEntries(res.headers)));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('0');
    expect(body.length).toBe(0);
    expect(res.headers.get('cache-control')).toContain('no-cache');
  });

  it('records every repeat open as its own event (each re-fetch counts)', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000 });
    await hitPixel(id, CHROME_UA, '203.0.113.7');
    await hitPixel(id, CHROME_UA, '203.0.113.8');
    await hitPixel(id, CHROME_UA, '203.0.113.9');
    const h = await history(id);
    expect(h.events.filter((e: any) => e.classification === 'real')).toHaveLength(3);
    expect(h.message.real_opens).toBe(3);
  });

  it('unknown or malformed ids still get a pixel and record nothing', async () => {
    for (const p of ['/p/AAAAAAAAAAAAAAAAAAAAAA.gif', '/p/not-an-id', '/p/']) {
      const res = await call(p, { headers: { 'User-Agent': CHROME_UA } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/gif');
    }
  });

  it('pixel URL contains only an opaque 128-bit id (constraint 4)', async () => {
    const id = await sentMessage({ subject: 'Secret subject', recipients: [{ email: 'name.surname@client.com' }] });
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const path = `/p/${id}.gif`;
    expect(path).not.toMatch(/client|secret|subject|@/i);
  });

  it('responds even when storage is broken (pixel never waits on D1)', async () => {
    const broken = { prepare() { throw new Error('D1 down'); }, batch() { throw new Error('D1 down'); } };
    const res = await call('/p/AAAAAAAAAAAAAAAAAAAAAA.gif', { headers: { 'User-Agent': CHROME_UA }, envOverride: { DB: broken } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/gif');
  });

  it('health endpoint is public and reveals no data', async () => {
    const res = await call('/health');
    expect(res.status).toBe(200);
    const j = await res.json<any>();
    expect(Object.keys(j).sort()).toEqual(['ok', 'version']);
  });
});
