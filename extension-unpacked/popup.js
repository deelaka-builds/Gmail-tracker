/* Mail Tracker (personal). AGPL-3.0. Based on github.com/samrathreddy/mail-tracker by Samrath Reddy. Gmail selectors from gmail.js (MIT). */
"use strict";
(() => {
  // extension/src/shared/types.ts
  var CLASS_LABELS = {
    real: "Opened",
    self: "You (not counted)",
    bot: "Scanner or bot (not counted)",
    proxy: "Mail proxy (uncertain)",
    apple_mpp: "Apple Mail privacy prefetch (uncertain)"
  };

  // extension/src/ui/render.ts
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === void 0 || v === false) continue;
      el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children) if (c !== null && c !== void 0 && c !== false) el.append(typeof c === "string" ? document.createTextNode(c) : c);
    return el;
  }
  function fmtTime(ms, withSeconds = false) {
    if (!ms) return "\u2014";
    return new Date(ms).toLocaleString(void 0, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: withSeconds ? "2-digit" : void 0 });
  }
  function ago(ms, now = Date.now()) {
    const s = Math.max(0, Math.round((now - ms) / 1e3));
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return fmtTime(ms);
  }
  function eventLine(e, groupSize) {
    const what = e.kind === "click" ? "Clicked" : "Opened";
    if (e.classification !== "real") return CLASS_LABELS[e.classification] ?? e.classification;
    if (e.forwarded_suspect) return groupSize > 1 ? `${what}: another recipient or forwarded` : `${what}: new place, possibly forwarded`;
    return groupSize > 1 ? `${what} by someone in this group` : what;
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

  // extension/src/ui/popup.ts
  var ask = (r) => chrome.runtime.sendMessage(r);
  async function renderWarnings() {
    const box = document.getElementById("warnings");
    const st = await ask({ t: "status" });
    box.innerHTML = "";
    if (!st.ok) return;
    if (!st.configured) {
      const b = h("div", { class: "banner warn", role: "status" }, "Tracking is not set up yet. ", h("a", { href: "#", id: "setup" }, "Open settings"));
      b.querySelector("a").addEventListener("click", (e) => {
        e.preventDefault();
        void ask({ t: "openOptions" });
      });
      box.append(b);
    }
    for (const w of st.warnings.filter((w2) => w2.key !== "conn" || st.configured).slice(0, 5)) {
      box.append(h("div", { class: `banner ${w.level}`, role: w.level === "error" ? "alert" : "status" }, w.text));
    }
    document.getElementById("polled").textContent = st.lastPollAt ? `Checked ${ago(st.lastPollAt)}` : "";
  }
  async function renderActivity() {
    const ul = document.getElementById("activity");
    const r = await ask({ t: "activity" });
    ul.innerHTML = "";
    if (!r.ok) {
      ul.append(h("li", { class: "empty muted" }, r.error === "not_configured" ? "Set up tracking to see activity here." : "Could not load activity."));
      return;
    }
    const shown = r.events.filter((e) => e.classification !== "bot");
    if (!shown.length) {
      ul.append(h("li", { class: "empty muted" }, "No opens yet. Activity on your tracked emails appears here."));
      return;
    }
    for (const e of shown.slice(0, 20)) {
      const real = e.classification === "real";
      const n = e.recipient_count ?? e.recipients?.length ?? 1;
      const who = n > 1 ? `${n} recipients` : e.recipients?.[0]?.email || "";
      const li = h(
        "li",
        { tabindex: "0", role: "button", "aria-label": `${eventLine(e, n)}: ${e.subject || "(no subject)"}` },
        h("span", { class: `ev-icon ${e.kind === "click" ? "click" : ""} ${real ? "" : "uncertain"}`, "aria-hidden": "true" }, e.kind === "click" ? "\u2197" : "\u2713\u2713"),
        h("div", { class: "ev-main" }, h("div", { class: "ev-subject" }, e.subject || "(no subject)"), h("div", { class: "ev-meta" }, [eventLine(e, n), who, e.device].filter(Boolean).join(" \xB7 "))),
        h("span", { class: "ev-time" }, ago(e.ts))
      );
      const open = () => void ask({ t: "openHistory", id: e.message_id });
      li.addEventListener("click", open);
      li.addEventListener("keydown", (k) => k.key === "Enter" && open());
      ul.append(li);
    }
  }
  async function main() {
    const got = await chrome.storage.local.get("settings");
    const s = { ...DEFAULT_SETTINGS, ...got.settings || {} };
    const cb = document.getElementById("trackDefault");
    cb.checked = s.trackByDefault;
    cb.addEventListener("change", async () => {
      const cur = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...cur.settings || {}, trackByDefault: cb.checked } });
    });
    document.getElementById("settings").addEventListener("click", () => void ask({ t: "openOptions" }));
    document.getElementById("dashboard").addEventListener("click", (e) => {
      e.preventDefault();
      void ask({ t: "openDashboard" });
    });
    document.getElementById("refresh").addEventListener("click", async () => {
      await ask({ t: "pollNow" });
      await Promise.all([renderWarnings(), renderActivity()]);
    });
    void ask({ t: "seen" });
    await Promise.all([renderWarnings(), renderActivity()]);
  }
  void main();
})();
