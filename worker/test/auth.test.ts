import { describe, expect, it } from 'vitest';
import { call } from './helpers';

const basic = (pw: string) => 'Basic ' + btoa('me:' + pw);

describe('password protection (C1)', () => {
  it('rejects API calls without a password', async () => {
    const res = await call('/api/messages', { headers: { 'CF-Connecting-IP': '198.51.100.50' } });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'password_required' });
  });

  it('rejects a wrong password and accepts the right one (Bearer and Basic)', async () => {
    const ip = { 'CF-Connecting-IP': '198.51.100.51' };
    expect((await call('/api/ping', { headers: { ...ip, Authorization: 'Bearer nope' } })).status).toBe(401);
    expect((await call('/api/ping', { headers: { ...ip, Authorization: basic('nope') } })).status).toBe(401);
    expect((await call('/api/ping', { headers: { ...ip, Authorization: 'Bearer test-password' } })).status).toBe(200);
    expect((await call('/api/ping', { headers: { ...ip, Authorization: basic('test-password') } })).status).toBe(200);
  });

  it('dashboard asks the browser for a password', async () => {
    const res = await call('/dashboard', { headers: { 'CF-Connecting-IP': '198.51.100.52' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('Basic');
    const ok = await call('/dashboard', { headers: { 'CF-Connecting-IP': '198.51.100.52', Authorization: basic('test-password') } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('text/html');
    expect(ok.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('locks an IP out after repeated wrong passwords (brute-force limit)', async () => {
    const ip = { 'CF-Connecting-IP': '198.51.100.53' };
    for (let i = 0; i < 10; i++) expect((await call('/api/ping', { headers: { ...ip, Authorization: 'Bearer wrong' + i } })).status).toBe(401);
    const locked = await call('/api/ping', { headers: { ...ip, Authorization: 'Bearer test-password' } });
    expect(locked.status).toBe(429);
    // another IP is unaffected
    expect((await call('/api/ping', { headers: { 'CF-Connecting-IP': '198.51.100.54', Authorization: 'Bearer test-password' } })).status).toBe(200);
  });

  it('refuses to serve data when no password is configured', async () => {
    const res = await call('/api/ping', { headers: { Authorization: 'Bearer x' }, envOverride: { DASHBOARD_PASSWORD: '' } });
    expect(res.status).toBe(503);
  });

  it('pixel and redirect need no password', async () => {
    expect((await call('/p/AAAAAAAAAAAAAAAAAAAAAA.gif')).status).toBe(200);
  });
});
