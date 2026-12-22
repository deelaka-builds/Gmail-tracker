import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import worker from '../src/index';

export const PASSWORD = 'test-password';
export const AUTH = { Authorization: 'Bearer ' + PASSWORD };
export const BASE = 'https://tracker.example.workers.dev';
export const SENDER_IP = '192.0.2.10';
export const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const GMAIL_PROXY_UA = 'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)';

export interface CallInit {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  cf?: Record<string, unknown>;
  envOverride?: Record<string, unknown>;
}

/** Calls the Worker's fetch handler and waits for its waitUntil work (event recording). */
export async function call(path: string, init: CallInit = {}): Promise<Response> {
  const headers: Record<string, string> = { ...(init.headers || {}) };
  let body: string | undefined;
  if (init.body !== undefined) {
    body = typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }
  const req = new Request(BASE + path, { method: init.method || 'GET', headers, body, cf: init.cf as never, redirect: 'manual' });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, { ...env, ...(init.envOverride || {}) } as never, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

export async function api<T = any>(path: string, init: CallInit = {}): Promise<{ status: number; data: T }> {
  const res = await call(path, { ...init, headers: { ...AUTH, 'CF-Connecting-IP': SENDER_IP, ...(init.headers || {}) } });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

/** Registers a message and marks it sent `sentAgoMs` ago. */
export async function sentMessage(opts: { sentAgoMs?: number; recipients?: { email: string; type?: string }[]; subject?: string; trackClicks?: boolean; toSelf?: boolean } = {}) {
  const created = await api<{ id: string }>('/api/messages', { method: 'POST' });
  const id = created.data.id;
  const r = await api(`/api/messages/${id}/sent`, {
    method: 'POST',
    body: {
      subject: opts.subject ?? 'Proposal',
      recipients: opts.recipients ?? [{ email: 'client@example.com', type: 'to' }],
      sentAt: Date.now() - (opts.sentAgoMs ?? 600_000),
      trackClicks: opts.trackClicks ?? false,
      toSelf: opts.toSelf ?? false,
    },
  });
  if (r.status !== 200) throw new Error('markSent failed ' + JSON.stringify(r));
  return id;
}

export async function hitPixel(id: string, ua: string, ip: string, cf: Record<string, unknown> = { asn: 64500, asOrganization: 'Example Broadband', country: 'GB' }, method = 'GET') {
  return call(`/p/${id}.gif`, { method, headers: { 'User-Agent': ua, 'CF-Connecting-IP': ip }, cf });
}

export async function history(id: string) {
  const r = await api<{ message: any; events: any[] }>(`/api/messages/${id}`);
  return r.data;
}
