import { describe, it, expect } from 'vitest';
import { ApiClient, ApiError } from '../src/shared/api';

type Call = { url: string; init: RequestInit };
function fakeFetch(responder: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return responder(url, init);
  }) as unknown as typeof fetch;
  return { f, calls };
}
const settings = { workerUrl: 'https://x.workers.dev', password: 'secret pw' };

describe('ApiClient', () => {
  it('sends the password as a Bearer token and parses the new message id', async () => {
    const { f, calls } = fakeFetch(() => new Response(JSON.stringify({ id: 'AbCdEfGhIjKlMnOpQrStUv', pixelPath: '/p/AbCdEfGhIjKlMnOpQrStUv.gif' }), { status: 201 }));
    const api = new ApiClient(settings, f);
    const r = await api.createMessage();
    expect(r.id).toBe('AbCdEfGhIjKlMnOpQrStUv');
    expect(calls[0].url).toBe('https://x.workers.dev/api/messages');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer secret pw');
    expect(calls[0].init.method).toBe('POST');
  });

  it('maps 401 to an auth error (wrong or changed password)', async () => {
    const { f } = fakeFetch(() => new Response('{"error":"unauthorized"}', { status: 401 }));
    await expect(new ApiClient(settings, f).ping()).rejects.toMatchObject({ kind: 'auth' });
  });

  it('maps 429 lockout to an auth error too', async () => {
    const { f } = fakeFetch(() => new Response('{"error":"too_many_attempts"}', { status: 429 }));
    await expect(new ApiClient(settings, f).ping()).rejects.toMatchObject({ kind: 'auth' });
  });

  it('maps a network failure to unreachable', async () => {
    const f = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    await expect(new ApiClient(settings, f).ping()).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('times out a hanging Worker as unreachable', async () => {
    const f = ((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch;
    await expect(new ApiClient(settings, f, 50).ping()).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('maps 5xx to a server error', async () => {
    const { f } = fakeFetch(() => new Response('{"error":"internal_error"}', { status: 500 }));
    await expect(new ApiClient(settings, f).ping()).rejects.toMatchObject({ kind: 'server' });
  });

  it('refuses to call anything before a Worker address and password are set', async () => {
    const { f, calls } = fakeFetch(() => new Response('{}'));
    await expect(new ApiClient({ workerUrl: '', password: '' }, f).ping()).rejects.toBeInstanceOf(ApiError);
    await expect(new ApiClient({ workerUrl: '', password: '' }, f).ping()).rejects.toMatchObject({ kind: 'not_configured' });
    expect(calls.length).toBe(0);
  });

  it('markSent posts only tracking metadata, never body text', async () => {
    const { f, calls } = fakeFetch(() => new Response('{"ok":true,"status":"sent"}'));
    await new ApiClient(settings, f).markSent('AbCdEfGhIjKlMnOpQrStUv', {
      subject: 'Hi', recipients: [{ email: 'a@example.com', type: 'to' }], sentAt: 1, scheduled: false, scheduledAt: null,
      plainText: false, trackClicks: false, links: [], threadId: null, toSelf: false,
    });
    const body = JSON.parse(String(calls[0].init.body));
    expect(Object.keys(body).sort()).toEqual(['links', 'plainText', 'recipients', 'scheduled', 'scheduledAt', 'sentAt', 'subject', 'threadId', 'toSelf', 'trackClicks']);
    expect(calls[0].url).toBe('https://x.workers.dev/api/messages/AbCdEfGhIjKlMnOpQrStUv/sent');
  });

  it('builds the events polling URL with the cursor', async () => {
    const { f, calls } = fakeFetch(() => new Response('{"events":[]}'));
    await new ApiClient(settings, f).eventsAfter(42);
    expect(calls[0].url).toBe('https://x.workers.dev/api/events?after=42');
  });
});
