// Personal Gmail tracker Worker.
// Based on samrathreddy/mail-tracker (AGPL-3.0, https://github.com/samrathreddy/mail-tracker); rewritten.
//
// Public (no password): GET/HEAD /p/<id>.gif (pixel), GET/HEAD /c/<token> (click redirect), GET /health
// Password:             /api/* (JSON for the extension), /dashboard (HTML)

import { classify, deviceLabel, type EventKind } from './classify';
import { loadConfig, type Config, type Env } from './config';
import { ID_RE, hashIp, isSafeDestination, newId, openLink, sealLink, sha256Short, timingSafeEqual } from './crypto';
import { pixelResponse } from './pixel';
import { WindowCounter } from './ratelimit';
import { ensureRulesCurrent, reclassifyMessages } from './reclassify';
import { D1Store, type Recipient, type Store } from './store';
import { renderDashboard, renderDetail, renderLinkError } from './views';

export const VERSION = '2.0.0';

const ipCounter = new WindowCounter(60_000);
const authFailCounter = new WindowCounter(10 * 60_000);

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function clientIp(req: Request): string | null {
  return req.headers.get('CF-Connecting-IP') || null;
}

function cfProps(req: Request): { country: string | null; asn: number | null; asOrg: string | null } {
  const cf = (req as unknown as { cf?: Record<string, unknown> }).cf || {};
  const country = (typeof cf.country === 'string' ? cf.country : null) || req.headers.get('CF-IPCountry') || null;
  const asn = typeof cf.asn === 'number' ? cf.asn : null;
  const asOrg = typeof cf.asOrganization === 'string' ? cf.asOrganization : null;
  return { country, asn, asOrg };
}

// ---------------- auth ----------------

export type AuthResult = 'ok' | 'missing' | 'wrong' | 'locked' | 'unconfigured';

export function checkAuth(req: Request, env: Env, cfg: Config, now: number): AuthResult {
  const expected = env.DASHBOARD_PASSWORD;
  if (!expected) return 'unconfigured';
  const ipKey = clientIp(req) || 'unknown';
  if (authFailCounter.peek(ipKey, now) >= cfg.authFailsPer10Min) return 'locked';
  const h = req.headers.get('Authorization') || '';
  let given: string | null = null;
  if (h.startsWith('Bearer ')) given = h.slice(7);
  else if (h.startsWith('Basic ')) {
    try {
      const decoded = atob(h.slice(6));
      given = decoded.slice(decoded.indexOf(':') + 1);
    } catch {
      given = null;
    }
  }
  if (given === null) return 'missing';
  if (timingSafeEqual(given, expected)) return 'ok';
  authFailCounter.hit(ipKey, now);
  return 'wrong';
}

function authFailure(result: AuthResult, html: boolean): Response {
  if (result === 'unconfigured') {
    return json({ error: 'server_password_not_set', message: 'Set DASHBOARD_PASSWORD (the deploy launcher does this).' }, 503);
  }
  if (result === 'locked') return json({ error: 'too_many_attempts', message: 'Too many wrong passwords. Wait 10 minutes.' }, 429);
  const headers: Record<string, string> = html
    ? { 'WWW-Authenticate': 'Basic realm="Mail Tracker", charset="UTF-8"', 'Content-Type': 'text/plain' }
    : JSON_HEADERS;
  const body = html ? 'Password required' : JSON.stringify({ error: result === 'missing' ? 'password_required' : 'wrong_password' });
  return new Response(body, { status: 401, headers });
}

// ---------------- recording ----------------

export async function recordHit(
  store: Store, env: Env, cfg: Config, req: Request, kind: EventKind, messageId: string, now: number,
  link: { hash: string; url: string } | null,
): Promise<{ recorded: boolean; reason?: string; classification?: string; eventId?: number }> {
  const msg = await store.getMessage(messageId);
  if (!msg) return { recorded: false, reason: 'unknown_message' };
  const ip = clientIp(req);
  const ipHash = await hashIp(ip, env.IP_SALT);
  if (ipCounter.hit(ipHash || 'none', now) > cfg.ipRatePerMinute) return { recorded: false, reason: 'ip_rate_limited' };
  if ((await store.countEventsSince(messageId, now - 3_600_000)) >= cfg.maxEventsPerMessagePerHour) {
    return { recorded: false, reason: 'message_rate_limited' };
  }
  const ua = (req.headers.get('User-Agent') || '').slice(0, 512);
  const linkHash = link?.hash ?? null;
  if (await store.hasRecentDuplicate(messageId, kind, ipHash, ua, linkHash, now - cfg.dedupMs)) {
    return { recorded: false, reason: 'duplicate' };
  }
  const { country, asn, asOrg } = cfProps(req);
  const [selfViewNear, recentClicks, priorReal] = await Promise.all([
    store.selfViewNear(messageId, now, cfg.selfWindowMs),
    kind === 'click' ? store.recentClicks(messageId, now - cfg.burstWindowMs) : Promise.resolve([]),
    store.priorReal(messageId, now),
  ]);
  const verdict = classify(
    { kind, ts: now, method: req.method, userAgent: ua, ip, ipHash, country, asn, asOrg, linkHash },
    { status: msg.status, sentAt: msg.sent_at, scheduledAt: msg.scheduled_at, senderIpHash: msg.sender_ip_hash, recipientCount: msg.recipient_count, toSelf: msg.to_self === 1 },
    { selfViewNear, recentClicks, priorReal },
    cfg,
  );
  const eventId = await store.insertEvent({
    message_id: messageId, kind, ts: now, link_hash: linkHash, link_url: link?.url ?? null, method: req.method,
    ip_hash: ipHash, country, asn, as_org: asOrg, user_agent: ua, device: deviceLabel(ua, asOrg),
    classification: verdict.classification, reason: verdict.reason, forwarded_suspect: verdict.forwardedSuspect ? 1 : 0,
  });
  if (verdict.reason === 'link_burst' && (await store.reclassifyBurst(messageId, now - cfg.burstWindowMs, now)) > 0) {
    await reclassifyMessages(store, cfg, [messageId], now); // "possibly forwarded" must not rest on the burst clicks
  }
  console.log(`[${kind}] id=${messageId} class=${verdict.classification} reason=${verdict.reason} ua=${ua.slice(0, 80)}`);
  return { recorded: true, classification: verdict.classification, reason: verdict.reason, eventId };
}

function safeWaitUntil(ctx: ExecutionContext, p: Promise<unknown>, label: string) {
  ctx.waitUntil(p.catch((e) => console.error(`[${label}] recording failed:`, e instanceof Error ? e.message : e)));
}

// ---------------- API helpers ----------------

async function readJson<T>(req: Request): Promise<T | null> {
  const len = Number(req.headers.get('Content-Length') || '0');
  if (len > 65_536) return null;
  try {
    const text = await req.text();
    if (text.length > 65_536) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

function parseRecipients(v: unknown): Recipient[] | null {
  if (!Array.isArray(v) || v.length > 200) return null;
  const out: Recipient[] = [];
  for (const r of v) {
    const email = typeof r?.email === 'string' ? r.email.trim().toLowerCase() : '';
    const type = r?.type === 'cc' || r?.type === 'bcc' ? r.type : 'to';
    if (!EMAIL_RE.test(email) || email.length > 320) return null;
    if (!out.some((o) => o.email === email)) out.push({ email, type });
  }
  return out;
}

function publicSummary(s: Awaited<ReturnType<Store['summaries']>>[number]) {
  const { sender_ip_hash: _omit, recipients, links, ...rest } = s;
  return { ...rest, recipients: JSON.parse(recipients || '[]'), links: JSON.parse(links || '[]') };
}

function publicEvent(e: Awaited<ReturnType<Store['events']>>[number]) {
  const { ip_hash, ...rest } = e;
  return { ...rest, ip_hash_short: ip_hash ? ip_hash.slice(0, 6) : null };
}

async function handleApi(req: Request, env: Env, cfg: Config, store: Store, url: URL, now: number): Promise<Response> {
  const auth = checkAuth(req, env, cfg, now);
  if (auth !== 'ok') return authFailure(auth, false);
  await ensureRulesCurrent(store, cfg, now);
  const path = url.pathname;
  const m = path.match(/^\/api\/messages\/([A-Za-z0-9_-]{22})(?:\/(sent|cancel|thread))?$/);

  if (path === '/api/ping' && req.method === 'GET') {
    return json({ ok: true, version: VERSION, plan: cfg.plan, pixelMode: cfg.pixelMode, selfWindowSeconds: cfg.selfWindowMs / 1000, senderIpWindowMinutes: cfg.senderIpWindowMs / 60_000 });
  }

  // Register a message (a compose with tracking on). Returns the opaque id used in the pixel URL.
  if (path === '/api/messages' && req.method === 'POST') {
    const id = newId();
    await store.createMessage(id, now, await hashIp(clientIp(req), env.IP_SALT));
    return json({ id, pixelPath: `/p/${id}.gif` }, 201);
  }

  if (path === '/api/messages' && req.method === 'GET') {
    const limit = Math.min(Number(url.searchParams.get('limit') || cfg.pageSize) || cfg.pageSize, cfg.pageSize);
    const before = url.searchParams.get('before');
    const rows = await store.listMessages(limit, before ? Number(before) : null);
    return json({ messages: rows.map(publicSummary) });
  }

  if (m && !m[2] && req.method === 'GET') {
    const [s] = await store.summaries([m[1]]);
    if (!s) return json({ error: 'not_found' }, 404);
    return json({ message: publicSummary(s), events: (await store.events(m[1])).map(publicEvent) });
  }

  if (m && !m[2] && req.method === 'DELETE') {
    return json({ deleted: await store.deleteDraft(m[1]) });
  }

  if (m && m[2] === 'sent' && req.method === 'POST') {
    const b = await readJson<Record<string, unknown>>(req);
    if (!b) return json({ error: 'invalid_json' }, 400);
    const recipients = parseRecipients(b.recipients ?? []);
    if (!recipients) return json({ error: 'invalid_recipients' }, 400);
    const subject = typeof b.subject === 'string' ? b.subject.slice(0, 998) : '';
    const scheduledAt = typeof b.scheduledAt === 'number' ? b.scheduledAt : null;
    const plainText = b.plainText === true;
    const status = plainText ? 'untrackable' : b.scheduled === true ? 'scheduled' : 'sent';
    const linksIn = Array.isArray(b.links) ? b.links.slice(0, 200) : [];
    const links: { hash: string; url: string }[] = [];
    for (const u of linksIn) if (typeof u === 'string' && u.length <= 4096 && isSafeDestination(u)) links.push({ hash: await sha256Short(u), url: u });
    const ok = await store.markSent(m[1], {
      status, sentAt: status === 'scheduled' ? scheduledAt : typeof b.sentAt === 'number' ? Math.min(b.sentAt, now) : now,
      scheduledAt, subject, recipients, toSelf: b.toSelf === true, trackClicks: b.trackClicks === true, links,
      threadId: typeof b.threadId === 'string' ? b.threadId.slice(0, 64) : null,
      senderIpHash: await hashIp(clientIp(req), env.IP_SALT),
      untrackableReason: plainText ? 'plain_text_mode' : null,
    }, now);
    return ok ? json({ ok: true, status }) : json({ error: 'not_found' }, 404);
  }

  if (m && m[2] === 'cancel' && req.method === 'POST') {
    return (await store.markCancelled(m[1], now)) ? json({ ok: true }) : json({ error: 'not_found' }, 404);
  }

  if (m && m[2] === 'thread' && req.method === 'POST') {
    const b = await readJson<{ threadId?: string }>(req);
    if (!b || typeof b.threadId !== 'string' || !/^[A-Za-z0-9:#_-]{1,64}$/.test(b.threadId)) return json({ error: 'invalid_thread' }, 400);
    return (await store.setThread(m[1], b.threadId, now)) ? json({ ok: true }) : json({ error: 'not_found' }, 404);
  }

  // Seal links for click tracking. Stateless: no storage write, so the extension can prepare tokens
  // while I type and rewrite links synchronously at the moment I press Send.
  if (path === '/api/links' && req.method === 'POST') {
    if (!env.LINK_KEY) return json({ error: 'link_key_not_set' }, 503);
    const b = await readJson<{ messageId?: string; urls?: unknown }>(req);
    if (!b || typeof b.messageId !== 'string' || !ID_RE.test(b.messageId) || !Array.isArray(b.urls)) return json({ error: 'invalid_request' }, 400);
    const out: { url: string; token: string }[] = [];
    for (const u of b.urls.slice(0, 200)) {
      if (typeof u !== 'string' || u.length > 4096 || !isSafeDestination(u)) continue;
      out.push({ url: u, token: await sealLink(env.LINK_KEY, { m: b.messageId, u }) });
    }
    return json({ links: out });
  }

  // I opened a thread in Gmail that contains these pixels: my own view, not the recipient's.
  if (path === '/api/self' && req.method === 'POST') {
    const b = await readJson<{ ids?: unknown }>(req);
    const ids = Array.isArray(b?.ids) ? (b!.ids as unknown[]).filter((x): x is string => typeof x === 'string' && ID_RE.test(x)).slice(0, 50) : [];
    if (ids.length === 0) return json({ error: 'ids_required' }, 400);
    await store.recordSelfViews(ids, now);
    const reclassified = await store.reclassifySelf(ids, now - cfg.selfWindowMs, now + cfg.selfWindowMs, now);
    if (reclassified > 0) await reclassifyMessages(store, cfg, ids, now); // later opens were compared against my view
    return json({ ok: true, reclassified });
  }

  if (path === '/api/status' && req.method === 'GET') {
    const ids = (url.searchParams.get('ids') || '').split(',').filter((x) => ID_RE.test(x)).slice(0, 100);
    const rows = await store.summaries(ids);
    return json({ messages: rows.map(publicSummary) });
  }

  if (path === '/api/events' && req.method === 'GET') {
    const after = Number(url.searchParams.get('after') || '0') || 0;
    const rows = await store.eventsAfter(after, now - cfg.settleMs, 200);
    return json({ events: rows.map((r) => ({ ...publicEvent(r), recipients: JSON.parse(r.recipients || '[]') })) });
  }

  if (path === '/api/activity' && req.method === 'GET') {
    const limit = Math.min(Number(url.searchParams.get('limit') || '30') || 30, 200);
    const rows = await store.recentActivity(limit);
    return json({ events: rows.map((r) => ({ ...publicEvent(r), recipients: JSON.parse(r.recipients || '[]') })) });
  }

  return json({ error: 'not_found' }, 404);
}

// ---------------- entry ----------------

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cfg = loadConfig(env);
    const url = new URL(req.url);
    const now = Date.now();
    const store = new D1Store(env.DB);
    const isGetLike = req.method === 'GET' || req.method === 'HEAD';

    // Pixel: respond first, record after.
    const px = url.pathname.match(/^\/p\/([A-Za-z0-9_-]{22})(?:\.gif)?$/);
    if (px && isGetLike) {
      safeWaitUntil(ctx, recordHit(store, env, cfg, req, 'open', px[1], now, null), 'open');
      return pixelResponse(cfg.pixelMode, req.method);
    }
    if (url.pathname.startsWith('/p/') && isGetLike) return pixelResponse(cfg.pixelMode, req.method);

    // Click redirect: the destination comes from the sealed token, never from storage.
    const ck = url.pathname.match(/^\/c\/([A-Za-z0-9_-]{20,8000})$/);
    if (ck && isGetLike) {
      let payload = null;
      try {
        payload = env.LINK_KEY ? await openLink(env.LINK_KEY, ck[1]) : null;
      } catch (e) {
        console.error('[click] token open failed', e);
      }
      if (!payload || !isSafeDestination(payload.u)) return renderLinkError();
      const dest = payload.u;
      if (ID_RE.test(payload.m)) {
        const linkP = sha256Short(dest).then((hash) => recordHit(store, env, cfg, req, 'click', payload!.m, now, { hash, url: dest }));
        safeWaitUntil(ctx, linkP, 'click');
      }
      // Headers are bytes: send the URL in its ASCII form (spaces and non-ASCII percent-encoded, IDN
      // hosts in punycode), which every browser treats as the same address.
      return new Response(null, { status: 302, headers: { Location: new URL(dest).href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }

    if (url.pathname === '/health') return json({ ok: true, version: VERSION });

    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, env, cfg, store, url, now);

      if (url.pathname === '/' || url.pathname === '/dashboard' || url.pathname.startsWith('/dashboard/')) {
        const auth = checkAuth(req, env, cfg, now);
        if (auth !== 'ok') return authFailure(auth, true);
        await ensureRulesCurrent(store, cfg, now);
        if (url.pathname === '/') return Response.redirect(new URL('/dashboard', url).toString(), 302);
        const dm = url.pathname.match(/^\/dashboard\/m\/([A-Za-z0-9_-]{22})$/);
        if (dm) {
          const [s] = await store.summaries([dm[1]]);
          if (!s) return new Response('Not found', { status: 404 });
          const nonce = newId();
          return html(renderDetail(publicSummary(s), (await store.events(dm[1])).map(publicEvent), nonce), nonce);
        }
        if (url.pathname === '/dashboard') {
          const rows = await store.listMessages(cfg.pageSize, null);
          const activity = await store.recentActivity(15);
          const nonce = newId();
          return html(renderDashboard(rows.map(publicSummary), activity.map((r) => ({ ...publicEvent(r), subject: r.subject })), nonce), nonce);
        }
      }
    } catch (e) {
      console.error('[api] error', e);
      return json({ error: 'internal_error' }, 500);
    }
    return new Response('Not found', { status: 404 });
  },

  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runRetention(env, Date.now()));
  },
};

export async function runRetention(env: Env, now: number) {
  const cfg = loadConfig(env);
  const store = new D1Store(env.DB);
  await ensureRulesCurrent(store, cfg, now);
  const r = await store.purge(now - cfg.retentionDays * 86_400_000, now - cfg.draftRetentionDays * 86_400_000, now - 86_400_000);
  console.log(`[retention] deleted events=${r.events} messages=${r.messages} drafts=${r.drafts}`);
  return r;
}

function html(body: string, nonce: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:; form-action 'none'; frame-ancestors 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
