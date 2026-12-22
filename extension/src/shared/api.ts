// Client for the Worker API. Used only from the background service worker (it holds the host
// permission, so no CORS is needed). Every failure becomes an ApiError with a kind the UI can explain.
import type { MessageSummary, SentInfo, TrackEvent } from './types';

export type ApiErrorKind = 'not_configured' | 'unreachable' | 'auth' | 'server' | 'bad_request';

export class ApiError extends Error {
  constructor(public kind: ApiErrorKind, message: string, public status = 0) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiSettings {
  workerUrl: string;
  password: string;
}

export class ApiClient {
  constructor(private s: ApiSettings, private fetchImpl: typeof fetch = fetch.bind(globalThis), private timeoutMs = 8000) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.s.workerUrl || !this.s.password) throw new ApiError('not_configured', 'Worker address or password not set.');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(this.s.workerUrl.replace(/\/+$/, '') + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.s.password}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        cache: 'no-store',
        credentials: 'omit',
      });
    } catch (e) {
      throw new ApiError('unreachable', `Worker unreachable: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401 || res.status === 429) throw new ApiError('auth', res.status === 429 ? 'Too many wrong passwords; wait 10 minutes.' : 'Wrong password.', res.status);
    if (res.status >= 500) throw new ApiError('server', `Worker error ${res.status}.`, res.status);
    if (!res.ok) throw new ApiError('bad_request', `Worker refused the request (${res.status}).`, res.status);
    try {
      return (await res.json()) as T;
    } catch {
      throw new ApiError('server', 'Worker sent an unreadable answer.', res.status);
    }
  }

  ping() {
    return this.call<{ ok: boolean; version: string; plan: string; selfWindowSeconds: number; senderIpWindowMinutes: number }>('GET', '/api/ping');
  }
  createMessage() {
    return this.call<{ id: string; pixelPath: string }>('POST', '/api/messages');
  }
  deleteDraft(id: string) {
    return this.call<{ deleted: boolean }>('DELETE', `/api/messages/${id}`);
  }
  markSent(id: string, info: SentInfo) {
    const body: SentInfo = {
      subject: info.subject, recipients: info.recipients, sentAt: info.sentAt, scheduled: info.scheduled, scheduledAt: info.scheduledAt,
      plainText: info.plainText, trackClicks: info.trackClicks, links: info.links, threadId: info.threadId, toSelf: info.toSelf,
    };
    return this.call<{ ok: boolean; status: string }>('POST', `/api/messages/${id}/sent`, body);
  }
  cancel(id: string) {
    return this.call<{ ok: boolean }>('POST', `/api/messages/${id}/cancel`);
  }
  setThread(id: string, threadId: string) {
    return this.call<{ ok: boolean }>('POST', `/api/messages/${id}/thread`, { threadId });
  }
  sealLinks(messageId: string, urls: string[]) {
    return this.call<{ links: { url: string; token: string }[] }>('POST', '/api/links', { messageId, urls });
  }
  selfView(ids: string[]) {
    return this.call<{ ok: boolean; reclassified: number }>('POST', '/api/self', { ids });
  }
  status(ids: string[]) {
    return this.call<{ messages: MessageSummary[] }>('GET', `/api/status?ids=${ids.map(encodeURIComponent).join(',')}`);
  }
  messages(limit = 100) {
    return this.call<{ messages: MessageSummary[] }>('GET', `/api/messages?limit=${limit}`);
  }
  history(id: string) {
    return this.call<{ message: MessageSummary; events: TrackEvent[] }>('GET', `/api/messages/${id}`);
  }
  eventsAfter(after: number) {
    return this.call<{ events: TrackEvent[] }>('GET', `/api/events?after=${after}`);
  }
  activity(limit = 30) {
    return this.call<{ events: TrackEvent[] }>('GET', `/api/activity?limit=${limit}`);
  }
}
