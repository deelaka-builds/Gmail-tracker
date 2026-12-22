/* Mail Tracker (personal). AGPL-3.0. Based on github.com/samrathreddy/mail-tracker by Samrath Reddy. Gmail selectors from gmail.js (MIT). */
"use strict";
(() => {
  // extension/src/shared/api.ts
  var ApiError = class extends Error {
    constructor(kind, message, status = 0) {
      super(message);
      this.kind = kind;
      this.status = status;
      this.name = "ApiError";
    }
    kind;
    status;
  };
  var ApiClient = class {
    constructor(s, fetchImpl = fetch.bind(globalThis), timeoutMs = 8e3) {
      this.s = s;
      this.fetchImpl = fetchImpl;
      this.timeoutMs = timeoutMs;
    }
    s;
    fetchImpl;
    timeoutMs;
    async call(method, path, body) {
      if (!this.s.workerUrl || !this.s.password) throw new ApiError("not_configured", "Worker address or password not set.");
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      let res;
      try {
        res = await this.fetchImpl(this.s.workerUrl.replace(/\/+$/, "") + path, {
          method,
          headers: {
            Authorization: `Bearer ${this.s.password}`,
            ...body !== void 0 ? { "Content-Type": "application/json" } : {}
          },
          body: body !== void 0 ? JSON.stringify(body) : void 0,
          signal: ctrl.signal,
          cache: "no-store",
          credentials: "omit"
        });
      } catch (e) {
        throw new ApiError("unreachable", `Worker unreachable: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 401 || res.status === 429) throw new ApiError("auth", res.status === 429 ? "Too many wrong passwords; wait 10 minutes." : "Wrong password.", res.status);
      if (res.status >= 500) throw new ApiError("server", `Worker error ${res.status}.`, res.status);
      if (!res.ok) throw new ApiError("bad_request", `Worker refused the request (${res.status}).`, res.status);
      try {
        return await res.json();
      } catch {
        throw new ApiError("server", "Worker sent an unreadable answer.", res.status);
      }
    }
    ping() {
      return this.call("GET", "/api/ping");
    }
    createMessage() {
      return this.call("POST", "/api/messages");
    }
    deleteDraft(id) {
      return this.call("DELETE", `/api/messages/${id}`);
    }
    markSent(id, info) {
      const body = {
        subject: info.subject,
        recipients: info.recipients,
        sentAt: info.sentAt,
        scheduled: info.scheduled,
        scheduledAt: info.scheduledAt,
        plainText: info.plainText,
        trackClicks: info.trackClicks,
        links: info.links,
        threadId: info.threadId,
        toSelf: info.toSelf
      };
      return this.call("POST", `/api/messages/${id}/sent`, body);
    }
    cancel(id) {
      return this.call("POST", `/api/messages/${id}/cancel`);
    }
    setThread(id, threadId) {
      return this.call("POST", `/api/messages/${id}/thread`, { threadId });
    }
    sealLinks(messageId, urls) {
      return this.call("POST", "/api/links", { messageId, urls });
    }
    selfView(ids) {
      return this.call("POST", "/api/self", { ids });
    }
    status(ids) {
      return this.call("GET", `/api/status?ids=${ids.map(encodeURIComponent).join(",")}`);
    }
    messages(limit = 100) {
      return this.call("GET", `/api/messages?limit=${limit}`);
    }
    history(id) {
      return this.call("GET", `/api/messages/${id}`);
    }
    eventsAfter(after) {
      return this.call("GET", `/api/events?after=${after}`);
    }
    activity(limit = 30) {
      return this.call("GET", `/api/activity?limit=${limit}`);
    }
  };

  // extension/src/shared/urls.ts
  function trimBase(base) {
    return base.replace(/\/+$/, "");
  }
  function clickUrl(base, token) {
    return `${trimBase(base)}/c/${token}`;
  }

  // extension/src/shared/settings.ts
  var DEFAULT_SETTINGS = {
    workerUrl: "",
    password: "",
    trackingBase: "",
    pastTrackingHosts: [],
    trackByDefault: true,
    trackClicksByDefault: false,
    notifications: true,
    notifyUncertain: false
  };
  function isConfigured(s) {
    return !!(s.workerUrl && s.password && s.trackingBase);
  }

  // extension/src/shared/types.ts
  function recipientsLabel(recipients) {
    if (recipients.length === 0) return "(no recipients)";
    if (recipients.length === 1) return recipients[0].email;
    return `${recipients[0].email} +${recipients.length - 1}`;
  }

  // extension/src/background/index.ts
  var POLL_ALARM = "poll";
  var RETRY_ALARM = "retry";
  var MESSAGES_TTL_MS = 3e4;
  var MAX_LOG = 50;
  async function get(k) {
    return (await chrome.storage.local.get(k))[k];
  }
  async function set(v) {
    await chrome.storage.local.set(v);
  }
  async function settings() {
    return { ...DEFAULT_SETTINGS, ...await get("settings") || {} };
  }
  async function client() {
    return new ApiClient(await settings());
  }
  async function warn(key, level, text) {
    const list = (await get("warnings") || []).filter((w) => w.key !== key);
    list.unshift({ key, level, text, at: Date.now() });
    await set({ warnings: list.slice(0, 20) });
    await badge();
  }
  async function clearWarning(prefix) {
    const list = await get("warnings") || [];
    const next = list.filter((w) => !w.key.startsWith(prefix));
    if (next.length !== list.length) {
      await set({ warnings: next });
      await badge();
    }
  }
  async function noteApiError(e) {
    if (!(e instanceof ApiError)) return;
    if (e.kind === "auth") await warn("conn", "error", `${e.message} Open Settings and enter the password you set when deploying.`);
    else if (e.kind === "unreachable") await warn("conn", "error", "Your Worker is not answering. Emails still send normally, but without tracking until it is back.");
    else if (e.kind === "server") await warn("conn", "error", `${e.message} Emails still send normally.`);
    else if (e.kind === "not_configured") await warn("conn", "warn", "Tracking is not set up yet. Open Settings to enter your Worker address and password.");
  }
  async function badge() {
    const unseen = await get("unseen") || 0;
    const errors = (await get("warnings") || []).some((w) => w.level === "error");
    await chrome.action.setBadgeBackgroundColor({ color: errors ? "#b3261e" : "#0b57d0" });
    await chrome.action.setBadgeText({ text: errors ? "!" : unseen ? String(Math.min(unseen, 99)) : "" });
  }
  var cache = { at: 0, messages: [] };
  async function listMessages(fresh, ids) {
    const api = await client();
    if (ids?.length) {
      const r2 = await api.status(ids);
      const map = new Map(cache.messages.map((m) => [m.id, m]));
      for (const m of r2.messages) map.set(m.id, m);
      cache.messages = [...map.values()];
      return r2.messages;
    }
    if (!fresh && Date.now() - cache.at < MESSAGES_TTL_MS) return cache.messages;
    const r = await api.messages(200);
    cache = { at: Date.now(), messages: r.messages };
    return r.messages;
  }
  function shouldNotify(e, s) {
    if (!s.notifications) return false;
    if (e.classification === "real") return true;
    return s.notifyUncertain && (e.classification === "proxy" || e.classification === "apple_mpp");
  }
  function notificationText(e) {
    const subject = e.subject || "(no subject)";
    const n = e.recipient_count ?? e.recipients?.length ?? 1;
    const verb = e.kind === "click" ? "Clicked" : e.classification === "real" ? "Opened" : "Possibly opened";
    const who = n > 1 ? "Someone in this group" : recipientsLabel(e.recipients || []);
    const extra = e.forwarded_suspect ? n > 1 ? " \xB7 another recipient or forwarded" : " \xB7 new place, possibly forwarded" : "";
    const where = [e.device, e.country].filter(Boolean).join(" \xB7 ");
    const link = e.kind === "click" && e.link_url ? `
${e.link_url}` : "";
    return { title: `${verb}: ${subject}`, message: `${who}${extra}${where ? `
${where}` : ""}${link}` };
  }
  var polling = false;
  async function poll() {
    if (polling) return 0;
    polling = true;
    try {
      const s = await settings();
      if (!isConfigured(s)) {
        await noteApiError(new ApiError("not_configured", ""));
        return 0;
      }
      const api = new ApiClient(s);
      let cursor = await get("cursor");
      const first = cursor === void 0;
      const r = await api.eventsAfter(cursor ?? 0);
      await clearWarning("conn");
      await set({ lastPollAt: Date.now() });
      let shown = 0;
      let unseen = await get("unseen") || 0;
      const log = await get("notifications") || [];
      for (const e of r.events) {
        cursor = Math.max(cursor ?? 0, e.id);
        if (first) continue;
        if (!shouldNotify(e, s)) continue;
        const { title, message } = notificationText(e);
        const nid = `mt:${e.message_id}:${e.id}`;
        try {
          await chrome.notifications.create(nid, { type: "basic", iconUrl: chrome.runtime.getURL("icons/icon128.png"), title, message, priority: 1 });
        } catch (err) {
          console.warn("notification failed", err);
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
    const q = await get("queue") || [];
    if (!q.length) return;
    const api = await client();
    const left = [];
    for (const item of q) {
      try {
        if (item.op === "sent" && item.info) await api.markSent(item.id, item.info);
        else if (item.op === "cancel") await api.cancel(item.id);
      } catch (e) {
        if (e instanceof ApiError && (e.kind === "unreachable" || e.kind === "server") && Date.now() - item.at < 7 * 864e5) left.push(item);
        else if (item.op === "sent" && item.info && e instanceof ApiError && e.status === 404) {
          await warn(`note:${Date.now()}`, "info", `Sent without tracking: \u201C${item.info.subject || "(no subject)"}\u201D. Its draft was older than the Worker keeps drafts, so its tracking record was already removed.`);
        }
      }
    }
    await set({ queue: left });
    if (!left.length) await clearWarning("queue");
  }
  async function enqueue(item) {
    const q = await get("queue") || [];
    q.push(item);
    await set({ queue: q });
    await warn("queue", "warn", `${q.length} sent email(s) could not be reported to your Worker yet. They will be retried automatically.`);
  }
  async function dashboardUrl(id) {
    const s = await settings();
    return s.workerUrl ? `${s.workerUrl}/dashboard${id ? `/m/${id}` : ""}` : "";
  }
  function openHistoryPage(id) {
    return chrome.tabs.create({ url: chrome.runtime.getURL(`history.html?id=${encodeURIComponent(id)}`) });
  }
  async function handle(req) {
    const s = await settings();
    const api = new ApiClient(s);
    switch (req.t) {
      case "create": {
        const r = await api.createMessage();
        await clearWarning("conn");
        return { id: r.id };
      }
      case "deleteDraft":
        return await api.deleteDraft(req.id);
      case "seal": {
        const r = await api.sealLinks(req.id, req.urls);
        return { links: r.links.map((l) => ({ url: l.url, clickUrl: clickUrl(s.trackingBase, l.token) })) };
      }
      case "sent":
        try {
          await api.markSent(req.id, req.info);
        } catch (e) {
          if (e instanceof ApiError && (e.kind === "unreachable" || e.kind === "server")) await enqueue({ op: "sent", id: req.id, info: req.info, at: Date.now() });
          else if (e instanceof ApiError && e.status === 404) {
            await warn(`note:${Date.now()}`, "info", `Sent without tracking: \u201C${req.info.subject || "(no subject)"}\u201D. Its draft was older than the Worker keeps drafts, so its tracking record was already removed.`);
          }
          throw e;
        }
        cache.at = 0;
        return {};
      case "cancel":
        try {
          await api.cancel(req.id);
        } catch (e) {
          if (e instanceof ApiError && (e.kind === "unreachable" || e.kind === "server")) await enqueue({ op: "cancel", id: req.id, at: Date.now() });
          throw e;
        }
        cache.at = 0;
        return {};
      case "thread":
        return await api.setThread(req.id, req.threadId);
      case "self":
        return await api.selfView(req.ids);
      case "messages":
        return { messages: await listMessages(!!req.fresh, req.ids) };
      case "history": {
        const r = await api.history(req.id);
        return { ...r, dashboardUrl: await dashboardUrl(req.id) };
      }
      case "activity":
        return { events: (await api.activity(30)).events };
      case "health": {
        const broken = { ...await get("gmailHealth") || {} };
        for (const name of req.result.checked) delete broken[name];
        for (const f of req.result.failures) broken[f.name] = f.detail;
        await set({ gmailHealth: broken });
        const details = Object.values(broken);
        if (!details.length) await clearWarning("gmail");
        else await warn("gmail", "error", `Gmail's page has changed, so tracking may not work: ${details.join(" ")} Check for an extension update.`);
        return {};
      }
      case "note": {
        const what = req.kind === "skipped" ? "Sent without tracking" : req.kind === "untrackable" ? "Not trackable" : "Some links not tracked";
        await warn(`note:${Date.now()}`, "info", `${what}: \u201C${req.subject || "(no subject)"}\u201D. ${req.detail}`);
        return {};
      }
      case "openHistory":
        await openHistoryPage(req.id);
        return {};
      case "openDashboard": {
        const url = await dashboardUrl();
        if (url) await chrome.tabs.create({ url });
        return {};
      }
      case "openOptions":
        await chrome.runtime.openOptionsPage();
        return {};
      case "pollNow":
        await flushQueue();
        return { shown: await poll() };
      case "testConnection": {
        const r = await api.ping();
        await clearWarning("conn");
        return { version: r.version, plan: r.plan };
      }
      case "status": {
        const st = {
          configured: isConfigured(s),
          warnings: await get("warnings") || [],
          lastPollAt: await get("lastPollAt") ?? null,
          unseen: await get("unseen") || 0
        };
        return st;
      }
      case "seen":
        await set({ unseen: 0 });
        await badge();
        return {};
    }
  }
  chrome.runtime.onMessage.addListener((req, _sender, reply) => {
    handle(req).then(
      (r) => reply({ ok: true, ...r }),
      async (e) => {
        await noteApiError(e);
        reply({ ok: false, error: e instanceof ApiError ? e.kind : "error", message: e instanceof Error ? e.message : String(e) });
      }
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
    if (d.reason === "install") void chrome.runtime.openOptionsPage();
  });
  chrome.runtime.onStartup.addListener(() => void setup());
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && c.settings) {
      cache = { at: 0, messages: [] };
      if ((c.settings.oldValue?.workerUrl || "") !== (c.settings.newValue?.workerUrl || "")) void chrome.storage.local.remove(["cursor"]).then(() => poll());
      else void poll();
    }
  });
})();
