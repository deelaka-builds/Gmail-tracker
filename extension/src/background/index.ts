// Background service worker: the only part that talks to the Worker. Polls for new events,
// raises a notification for each real open or click, keeps warnings for the popup, and retries
// "sent"/"undo" reports that could not reach the Worker (the email itself has already gone).
import { ApiClient, ApiError } from '../shared/api';
import { DEFAULT_SETTINGS, isConfigured, type Settings } from '../shared/settings';
import { clickUrl } from '../shared/urls';
import { recipientsLabel, type MessageSummary, type SentInfo, type TrackEvent } from '../shared/types';
import type { Request, Warning, Status } from '../shared/messages';

const POLL_ALARM = 'poll';
const RETRY_ALARM = 'retry';
const MESSAGES_TTL_MS = 30_000;
const MAX_LOG = 50;

interface Local {
  settings?: Settings;
  cursor?: number;
  warnings?: Warning[];
  queue?: { op: 'sent' | 'cancel'; id: string; info?: SentInfo; at: number }[];
  notifications?: { id: string; messageId: string; title: string; message: string; at: number; eventId: number }[];
  unseen?: number;
  lastPollAt?: number;
  gmailHealth?: Record<string, string>;
}

async function get<K extends keyof Local>(k: K): Promise<Local[K]> {
  return ((await chrome.storage.local.get(k)) as Local)[k];
}
async function set(v: Partial<Local>) {
  await chrome.storage.local.set(v);
}
async function settings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...((await get('settings')) || {}) };
}
async function client(): Promise<ApiClient> {
  return new ApiClient(await settings());
}

// ---------- warnings ----------

async function warn(key: string, level: Warning['level'], text: string) {
  const list = ((await get('warnings')) || []).filter((w) => w.key !== key);
  list.unshift({ key, level, text, at: Date.now() });
  await set({ warnings: list.slice(0, 20) });
  await badge();
}
async function clearWarning(prefix: string) {
  const list = (await get('warnings')) || [];
  const next = list.filter((w) => !w.key.startsWith(prefix));
  if (next.length !== list.length) {
    await set({ warnings: next });
    await badge();
  }
}

async function noteApiError(e: unknown) {
  if (!(e instanceof ApiError)) return;
  if (e.kind === 'auth') await warn('conn', 'error', `${e.message} Open Settings and enter the password you set when deploying.`);
  else if (e.kind === 'unreachable') await warn('conn', 'error', 'Your Worker is not answering. Emails still send normally, but without tracking until it is back.');
  else if (e.kind === 'server') await warn('conn', 'error', `${e.message} Emails still send normally.`);
  else if (e.kind === 'not_configured') await warn('conn', 'warn', 'Tracking is not set up yet. Open Settings to enter your Worker address and password.');
}

async function badge() {
  const unseen = (await get('unseen')) || 0;
  const errors = ((await get('warnings')) || []).some((w) => w.level === 'error');
  await chrome.action.setBadgeBackgroundColor({ color: errors ? '#b3261e' : '#0b57d0' });
  await chrome.action.setBadgeText({ text: errors ? '!' : unseen ? String(Math.min(unseen, 99)) : '' });
}

// ---------- messages cache (for ticks) ----------

let cache: { at: number; messages: MessageSummary[] } = { at: 0, messages: [] };

async function listMessages(fresh: boolean, ids?: string[]): Promise<MessageSummary[]> {
  const api = await client();
  if (ids?.length) {
    const r = await api.status(ids);
    const map = new Map(cache.messages.map((m) => [m.id, m]));
    for (const m of r.messages) map.set(m.id, m);
    cache.messages = [...map.values()];
    return r.messages;
  }
  if (!fresh && Date.now() - cache.at < MESSAGES_TTL_MS) return cache.messages;
  const r = await api.messages(200);
  cache = { at: Date.now(), messages: r.messages };
  return r.messages;
}

// ---------- polling and notifications ----------

function shouldNotify(e: TrackEvent, s: Settings): boolean {
  if (!s.notifications) return false;
  if (e.classification === 'real') return true;
  return s.notifyUncertain && (e.classification === 'proxy' || e.classification === 'apple_mpp');
}

function notificationText(e: TrackEvent): { title: string; message: string } {
  const subject = e.subject || '(no subject)';
  const n = e.recipient_count ?? e.recipients?.length ?? 1;
  const verb = e.kind === 'click' ? 'Clicked' : e.classification === 'real' ? 'Opened' : 'Possibly opened';
  const who = n > 1 ? 'Someone in this group' : recipientsLabel(e.recipients || []);
  const extra = e.forwarded_suspect ? (n > 1 ? ' · another recipient or forwarded' : ' · new place, possibly forwarded') : '';
  const where = [e.device, e.country].filter(Boolean).join(' · ');
  const link = e.kind === 'click' && e.link_url ? `\n${e.link_url}` : '';
  return { title: `${verb}: ${subject}`, message: `${who}${extra}${where ? `\n${where}` : ''}${link}` };
}

let polling = false;
async function poll(): Promise<number> {
  if (polling) return 0;
  polling = true;
  try {
    const s = await settings();
    if (!isConfigured(s)) {
      await noteApiError(new ApiError('not_configured', ''));
      return 0;
    }
    const api = new ApiClient(s);
    let cursor = await get('cursor');
    const first = cursor === undefined;
    const r = await api.eventsAfter(cursor ?? 0);
    await clearWarning('conn');
    await set({ lastPollAt: Date.now() });
    let shown = 0;
    let unseen = (await get('unseen')) || 0;
    const log = (await get('notifications')) || [];
    for (const e of r.events) {
      cursor = Math.max(cursor ?? 0, e.id);
      if (first) continue; // first run after install: start from now, no flood of old events
      if (!shouldNotify(e, s)) continue;
      const { title, message } = notificationText(e);
      const nid = `mt:${e.message_id}:${e.id}`;
      try {
        await chrome.notifications.create(nid, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, priority: 1 });
      } catch (err) {
        console.warn('notification failed', err); // still listed in the popup's activity
      }
      log.unshift({ id: nid, messageId: e.message_id, title, message, at: Date.now(), eventId: e.id });
      shown++;
      unseen++;
    }
    await set({ cursor: cursor ?? 0, notifications: log.slice(0, MAX_LOG), unseen });
    if (shown) cache.at = 0;
    await badge();
    return shown;
  } catch (e) {
    await noteApiError(e);
    return 0;
  } finally {
    polling = false;
  }
}

async function flushQueue() {
  const q = (await get('queue')) || [];
  if (!q.length) return;
  const api = await client();
  const left: typeof q = [];
  for (const item of q) {
    try {
      if (item.op === 'sent' && item.info) await api.markSent(item.id, item.info);
      else if (item.op === 'cancel') await api.cancel(item.id);
    } catch (e) {
      if (e instanceof ApiError && (e.kind === 'unreachable' || e.kind === 'server') && Date.now() - item.at < 7 * 86400_000) left.push(item);
      else if (item.op === 'sent' && item.info && e instanceof ApiError && e.status === 404) {
        await warn(`note:${Date.now()}`, 'info', `Sent without tracking: “${item.info.subject || '(no subject)'}”. Its draft was older than the Worker keeps drafts, so its tracking record was already removed.`);
      }
    }
  }
  await set({ queue: left });
  if (!left.length) await clearWarning('queue');
}

async function enqueue(item: NonNullable<Local['queue']>[number]) {
  const q = (await get('queue')) || [];
  q.push(item);
  await set({ queue: q });
  await warn('queue', 'warn', `${q.length} sent email(s) could not be reported to your Worker yet. They will be retried automatically.`);
}

// ---------- pages ----------

async function dashboardUrl(id?: string): Promise<string> {
  const s = await settings();
  return s.workerUrl ? `${s.workerUrl}/dashboard${id ? `/m/${id}` : ''}` : '';
}
function openHistoryPage(id: string) {
  return chrome.tabs.create({ url: chrome.runtime.getURL(`history.html?id=${encodeURIComponent(id)}`) });
}

// ---------- message router ----------

async function handle(req: Request): Promise<unknown> {
  const s = await settings();
  const api = new ApiClient(s);
  switch (req.t) {
    case 'create': {
      const r = await api.createMessage();
      await clearWarning('conn');
      return { id: r.id };
    }
    case 'deleteDraft':
      return await api.deleteDraft(req.id);
    case 'seal': {
      const r = await api.sealLinks(req.id, req.urls);
      return { links: r.links.map((l) => ({ url: l.url, clickUrl: clickUrl(s.trackingBase, l.token) })) };
    }
    case 'sent':
      try {
        await api.markSent(req.id, req.info);
      } catch (e) {
        if (e instanceof ApiError && (e.kind === 'unreachable' || e.kind === 'server')) await enqueue({ op: 'sent', id: req.id, info: req.info, at: Date.now() });
        else if (e instanceof ApiError && e.status === 404) {
          // The draft's record was removed (drafts are kept 30 days): the email went out, but its opens can't be shown.
          await warn(`note:${Date.now()}`, 'info', `Sent without tracking: “${req.info.subject || '(no subject)'}”. Its draft was older than the Worker keeps drafts, so its tracking record was already removed.`);
        }
        throw e;
      }
      cache.at = 0;
      return {};
    case 'cancel':
      try {
        await api.cancel(req.id);
      } catch (e) {
        if (e instanceof ApiError && (e.kind === 'unreachable' || e.kind === 'server')) await enqueue({ op: 'cancel', id: req.id, at: Date.now() });
        throw e;
      }
      cache.at = 0;
      return {};
    case 'thread':
      return await api.setThread(req.id, req.threadId);
    case 'self':
      return await api.selfView(req.ids);
    case 'messages':
      return { messages: await listMessages(!!req.fresh, req.ids) };
    case 'history': {
      const r = await api.history(req.id);
      return { ...r, dashboardUrl: await dashboardUrl(req.id) };
    }
    case 'activity':
      return { events: (await api.activity(30)).events };
    case 'health': {
      // A part stays reported as broken until that same part is checked again and passes, so a
      // warning raised while a compose was open survives closing the compose.
      const broken = { ...((await get('gmailHealth')) || {}) };
      for (const name of req.result.checked) delete broken[name];
      for (const f of req.result.failures) broken[f.name] = f.detail;
      await set({ gmailHealth: broken });
      const details = Object.values(broken);
      if (!details.length) await clearWarning('gmail');
      else await warn('gmail', 'error', `Gmail's page has changed, so tracking may not work: ${details.join(' ')} Check for an extension update.`);
      return {};
    }
    case 'note': {
      const what = req.kind === 'skipped' ? 'Sent without tracking' : req.kind === 'untrackable' ? 'Not trackable' : 'Some links not tracked';
      await warn(`note:${Date.now()}`, 'info', `${what}: “${req.subject || '(no subject)'}”. ${req.detail}`);
      return {};
    }
    case 'openHistory':
      await openHistoryPage(req.id);
      return {};
    case 'openDashboard': {
      const url = await dashboardUrl();
      if (url) await chrome.tabs.create({ url });
      return {};
    }
    case 'openOptions':
      await chrome.runtime.openOptionsPage();
      return {};
    case 'pollNow':
      await flushQueue();
      return { shown: await poll() };
    case 'testConnection': {
      const r = await api.ping();
      await clearWarning('conn');
      return { version: r.version, plan: r.plan };
    }
    case 'status': {
      const st: Status = {
        configured: isConfigured(s),
        warnings: (await get('warnings')) || [],
        lastPollAt: (await get('lastPollAt')) ?? null,
        unseen: (await get('unseen')) || 0,
      };
      return st;
    }
    case 'seen':
      await set({ unseen: 0 });
      await badge();
      return {};
  }
}

chrome.runtime.onMessage.addListener((req: Request, _sender, reply) => {
  handle(req).then(
    (r) => reply({ ok: true, ...(r as object) }),
    async (e) => {
      await noteApiError(e);
      reply({ ok: false, error: e instanceof ApiError ? e.kind : 'error', message: e instanceof Error ? e.message : String(e) });
    },
  );
  return true;
});

chrome.notifications.onClicked.addListener((nid) => {
  const m = nid.match(/^mt:([A-Za-z0-9_-]{22}):/);
  if (m) void openHistoryPage(m[1]);
  chrome.notifications.clear(nid);
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === POLL_ALARM) void poll();
  if (a.name === RETRY_ALARM) void flushQueue();
});

async function setup() {
  await chrome.alarms.create(POLL_ALARM, { periodInMinutes: 0.5 });
  await chrome.alarms.create(RETRY_ALARM, { periodInMinutes: 5 });
  await badge();
}
chrome.runtime.onInstalled.addListener((d) => {
  void setup();
  if (d.reason === 'install') void chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => void setup());
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c.settings) {
    cache = { at: 0, messages: [] };
    // A different Worker has different event ids: start its feed from now.
    if (((c.settings.oldValue as Settings | undefined)?.workerUrl || '') !== ((c.settings.newValue as Settings | undefined)?.workerUrl || '')) void chrome.storage.local.remove(['cursor']).then(() => poll());
    else void poll();
  }
});
