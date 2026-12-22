import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../src/index';
import { runRetention } from '../src/app';
import { CHROME_UA, GMAIL_PROXY_UA, api, call, history, hitPixel, sentMessage } from './helpers';

describe('extension API and message lifecycle', () => {
  it('register -> sent -> status, with recipients/subject only (no body text accepted or stored)', async () => {
    const c = await api<{ id: string; pixelPath: string }>('/api/messages', { method: 'POST' });
    expect(c.status).toBe(201);
    expect(c.data.pixelPath).toBe(`/p/${c.data.id}.gif`);
    const s = await api(`/api/messages/${c.data.id}/sent`, {
      method: 'POST',
      body: { subject: 'Hello', recipients: [{ email: 'A@Example.com', type: 'to' }, { email: 'b@example.com', type: 'cc' }], body: 'SECRET BODY', bodyPreview: 'SECRET' },
    });
    expect(s.data).toEqual({ ok: true, status: 'sent' });
    const h = await history(c.data.id);
    expect(h.message.recipients).toEqual([{ email: 'a@example.com', type: 'to' }, { email: 'b@example.com', type: 'cc' }]);
    expect(h.message.recipient_count).toBe(2);
    expect(JSON.stringify(h)).not.toContain('SECRET');
    expect(h.message).not.toHaveProperty('sender_ip_hash');
  });

  it('undo send returns the message to draft; sending again works', async () => {
    const id = await sentMessage({ sentAgoMs: 1000 });
    expect((await api(`/api/messages/${id}/cancel`, { method: 'POST' })).data).toEqual({ ok: true });
    expect((await history(id)).message.status).toBe('draft');
    await hitPixel(id, CHROME_UA, '203.0.113.200');
    expect((await history(id)).events[0].classification).toBe('self');
  });

  it('scheduled send uses the scheduled time as delivery time', async () => {
    const c = await api<{ id: string }>('/api/messages', { method: 'POST' });
    const at = Date.now() + 3_600_000;
    const s = await api(`/api/messages/${c.data.id}/sent`, { method: 'POST', body: { subject: 'Later', recipients: [{ email: 'x@example.com' }], scheduled: true, scheduledAt: at } });
    expect(s.data.status).toBe('scheduled');
    const h = await history(c.data.id);
    expect(h.message.scheduled_at).toBe(at);
    // before the scheduled time, any hit is me (I can only be looking at my own scheduled copy)
    await hitPixel(c.data.id, GMAIL_PROXY_UA, '66.249.84.30', { asn: 15169, asOrganization: 'Google LLC', country: 'US' });
    expect((await history(c.data.id)).events[0].classification).toBe('self');
  });

  it('plain-text mode marks the message untrackable', async () => {
    const c = await api<{ id: string }>('/api/messages', { method: 'POST' });
    const s = await api(`/api/messages/${c.data.id}/sent`, { method: 'POST', body: { subject: 'Plain', recipients: [{ email: 'x@example.com' }], plainText: true } });
    expect(s.data.status).toBe('untrackable');
    expect((await history(c.data.id)).message.untrackable_reason).toBe('plain_text_mode');
  });

  it('tracking turned off mid-compose deletes the draft registration', async () => {
    const c = await api<{ id: string }>('/api/messages', { method: 'POST' });
    expect((await api(`/api/messages/${c.data.id}`, { method: 'DELETE' })).data).toEqual({ deleted: true });
    expect((await api(`/api/messages/${c.data.id}`)).status).toBe(404);
    // a sent message cannot be deleted this way
    const id = await sentMessage();
    expect((await api(`/api/messages/${id}`, { method: 'DELETE' })).data).toEqual({ deleted: false });
  });

  it('rejects invalid recipients and oversized bodies', async () => {
    const c = await api<{ id: string }>('/api/messages', { method: 'POST' });
    expect((await api(`/api/messages/${c.data.id}/sent`, { method: 'POST', body: { recipients: [{ email: 'not-an-email' }] } })).status).toBe(400);
    expect((await api(`/api/messages/${c.data.id}/sent`, { method: 'POST', body: 'x'.repeat(70_000) })).status).toBe(400);
  });

  it('status, events (settled only) and activity feeds', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000 });
    await hitPixel(id, CHROME_UA, '203.0.113.210');
    const st = await api(`/api/status?ids=${id},bad`);
    expect(st.data.messages).toHaveLength(1);
    expect(st.data.messages[0].real_opens).toBe(1);
    // not settled yet (default settle 30 s)
    const before = await api('/api/events?after=0');
    expect(before.data.events.some((e: any) => e.message_id === id)).toBe(false);
    const settled = await api('/api/events?after=0', { envOverride: { SETTLE_SECONDS: '0' } });
    const ev = settled.data.events.find((e: any) => e.message_id === id);
    expect(ev).toMatchObject({ kind: 'open', classification: 'real', subject: 'Proposal' });
    expect(ev).not.toHaveProperty('ip_hash');
    const act = await api('/api/activity?limit=5');
    expect(act.data.events.length).toBeGreaterThan(0);
  });

  it('group email shows recipient count (one body for all: per-recipient attribution impossible)', async () => {
    const id = await sentMessage({ recipients: [{ email: 'a@x.com' }, { email: 'b@x.com' }, { email: 'c@x.com', type: 'cc' }] });
    const h = await history(id);
    expect(h.message.recipient_count).toBe(3);
  });

  it('dedups identical hits within seconds, rate-limits floods per message', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000 });
    await hitPixel(id, CHROME_UA, '203.0.113.220');
    await hitPixel(id, CHROME_UA, '203.0.113.220');
    expect((await history(id)).events).toHaveLength(1);
    const id2 = await sentMessage({ sentAgoMs: 3_600_000 });
    for (let i = 0; i < 8; i++) {
      await call(`/p/${id2}.gif`, { headers: { 'User-Agent': CHROME_UA, 'CF-Connecting-IP': `198.18.0.${i}` }, envOverride: { MAX_EVENTS_PER_MESSAGE_PER_HOUR: '5' } });
    }
    expect((await history(id2)).events).toHaveLength(5);
  });

  it('rate-limits a single IP flooding the pixel', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await sentMessage({ sentAgoMs: 3_600_000 }));
    for (let i = 0; i < 8; i++) {
      await call(`/p/${ids[i % 4]}.gif`, { headers: { 'User-Agent': CHROME_UA + ' n' + i, 'CF-Connecting-IP': '198.19.9.9' }, envOverride: { IP_RATE_PER_MINUTE: '3' } });
    }
    let total = 0;
    for (const id of ids) total += (await history(id)).events.length;
    expect(total).toBe(3);
  });

  it('retention removes old events, old messages and abandoned drafts', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000 });
    await hitPixel(id, CHROME_UA, '203.0.113.230');
    const draft = (await api<{ id: string }>('/api/messages', { method: 'POST' })).data.id;
    const future = Date.now() + 400 * 86_400_000;
    const r = await runRetention(env as never, future);
    expect(r.events).toBeGreaterThan(0);
    expect((await api(`/api/messages/${id}`)).status).toBe(404);
    expect((await api(`/api/messages/${draft}`)).status).toBe(404);
  });

  it('retention setting is honoured (RETENTION_DAYS)', async () => {
    const id = await sentMessage({ sentAgoMs: 3_600_000 });
    await hitPixel(id, CHROME_UA, '203.0.113.231');
    await runRetention({ ...env, RETENTION_DAYS: '1000' } as never, Date.now() + 400 * 86_400_000);
    expect((await history(id)).events).toHaveLength(1);
  });

  it('scheduled() cron handler runs retention', async () => {
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: '17 3 * * *' }), env as never, ctx);
    await waitOnExecutionContext(ctx);
  });

  it('dashboard lists messages and shows per-email history', async () => {
    const id = await sentMessage({ subject: 'Dash <b>test</b>', sentAgoMs: 3_600_000 });
    await hitPixel(id, GMAIL_PROXY_UA, '66.249.84.40', { asn: 15169, asOrganization: 'Google LLC', country: 'US' });
    const list = await call('/dashboard', { headers: { Authorization: 'Bearer test-password' } });
    const html = await list.text();
    expect(html).toContain('Dash &lt;b&gt;test&lt;/b&gt;');
    expect(html).toContain(`/dashboard/m/${id}`);
    const detail = await call(`/dashboard/m/${id}`, { headers: { Authorization: 'Bearer test-password' } });
    const d = await detail.text();
    expect(d).toContain('Opened in Gmail (via Google image proxy)');
    expect(d).toContain('Gmail (Google image proxy)');
    const nonce = detail.headers.get('content-security-policy')!.match(/nonce-([^']+)/)![1];
    expect(d).toContain(`nonce="${nonce}"`);
  });

  it('thread id can be attached for exact Sent-list ticks', async () => {
    const id = await sentMessage();
    expect((await api(`/api/messages/${id}/thread`, { method: 'POST', body: { threadId: 'thread-f:1818' } })).data).toEqual({ ok: true });
    expect((await history(id)).message.thread_id).toBe('thread-f:1818');
    expect((await api(`/api/messages/${id}/thread`, { method: 'POST', body: { threadId: 'bad thread <x>' } })).status).toBe(400);
  });
});
