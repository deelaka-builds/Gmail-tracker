/* Mail Tracker (personal). AGPL-3.0. Based on github.com/samrathreddy/mail-tracker by Samrath Reddy. Gmail selectors from gmail.js (MIT). */
"use strict";
(() => {
  // extension/src/shared/types.ts
  function tickState(s) {
    if (s.status === "untrackable") return "untrackable";
    if (s.real_opens > 0 || s.real_clicks > 0) return "real";
    if (s.uncertain > 0) return "uncertain";
    if (s.status === "scheduled") return "scheduled";
    return "sent";
  }
  var CLASS_LABELS = {
    real: "Opened",
    self: "You (not counted)",
    bot: "Scanner or bot (not counted)",
    proxy: "Mail proxy (uncertain)",
    apple_mpp: "Apple Mail privacy prefetch (uncertain)"
  };
  function recipientsLabel(recipients) {
    if (recipients.length === 0) return "(no recipients)";
    if (recipients.length === 1) return recipients[0].email;
    return `${recipients[0].email} +${recipients.length - 1}`;
  }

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
  var TICK_TEXT = { sent: "\u2713", scheduled: "\u25F7", uncertain: "\u2713\u2713", real: "\u2713\u2713", untrackable: "\u2013", skipped: "!" };
  var TICK_TITLE = {
    sent: "Sent, not opened yet",
    scheduled: "Scheduled, not sent yet",
    uncertain: "Possibly opened (a mail proxy or privacy prefetch, not certain)",
    real: "Opened",
    untrackable: "Plain-text email: cannot be tracked",
    skipped: "Sent without tracking"
  };
  function fmtTime(ms, withSeconds = false) {
    if (!ms) return "\u2014";
    return new Date(ms).toLocaleString(void 0, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: withSeconds ? "2-digit" : void 0 });
  }
  function tickNode(m) {
    const st = tickState(m);
    const el = h("span", { class: `mt-tick mt-${st}`, title: TICK_TITLE[st], "aria-label": TICK_TITLE[st], role: "img" }, TICK_TEXT[st]);
    return el;
  }
  function who(m) {
    if (m.to_self) return "Yourself";
    return recipientsLabel(m.recipients);
  }
  function eventLine(e, groupSize) {
    const what = e.kind === "click" ? "Clicked" : "Opened";
    if (e.classification !== "real") return CLASS_LABELS[e.classification] ?? e.classification;
    if (e.forwarded_suspect) return groupSize > 1 ? `${what}: another recipient or forwarded` : `${what}: new place, possibly forwarded`;
    return groupSize > 1 ? `${what} by someone in this group` : what;
  }
  function renderHistory(m, events, opts = {}) {
    const st = tickState(m);
    const group = m.recipient_count > 1;
    const head = h(
      "div",
      { class: "mt-h-head" },
      h("div", { class: "mt-h-title" }, tickNode(m), h("span", {}, m.subject || "(no subject)")),
      h("div", { class: "mt-h-sub" }, `To ${who(m)}`, m.sent_at ? ` \xB7 sent ${fmtTime(m.sent_at)}` : m.scheduled_at ? ` \xB7 scheduled for ${fmtTime(m.scheduled_at)}` : "")
    );
    const summary = h(
      "div",
      { class: "mt-h-sum" },
      st === "untrackable" ? "Sent in plain-text mode, so it cannot be tracked." : `${m.real_opens} open${m.real_opens === 1 ? "" : "s"}` + (m.track_clicks ? ` \xB7 ${m.real_clicks} click${m.real_clicks === 1 ? "" : "s"}` : "") + (m.uncertain ? ` \xB7 ${m.uncertain} uncertain` : ""),
      group ? h("div", { class: "mt-h-note" }, `Sent to ${m.recipient_count} people. One email goes to everyone, so an open means someone in this group opened it, not who.`) : null
    );
    const list = h("ol", { class: "mt-h-list" });
    const shown = [...events].sort((a, b) => b.ts - a.ts);
    for (const e of shown) {
      const counted = e.classification === "real";
      list.append(
        h(
          "li",
          { class: counted ? "real" : "muted" },
          h("span", { class: "mt-h-dot", "aria-hidden": "true" }, counted ? "\u25CF" : "\u25CB"),
          h(
            "div",
            {},
            h("div", { class: "mt-h-what" }, eventLine(e, m.recipient_count)),
            h("div", { class: "mt-h-meta" }, [fmtTime(e.ts, true), e.device, e.country].filter(Boolean).join(" \xB7 ")),
            e.kind === "click" && e.link_url ? h("div", { class: "mt-h-link", title: e.link_url }, e.link_url) : null
          )
        )
      );
    }
    const empty = shown.length ? null : h("div", { class: "mt-h-empty" }, st === "scheduled" ? "Not sent yet." : "No opens yet.");
    const foot = opts.dashboardUrl ? h("div", { class: "mt-h-foot" }, h("a", { href: opts.dashboardUrl, target: "_blank", rel: "noopener noreferrer" }, "Open in dashboard")) : null;
    return h("div", { class: "mt-h" }, head, summary, empty, shown.length ? list : null, foot);
  }
  var HISTORY_CSS = `
.mt-h{font:14px/1.45 "Google Sans",Roboto,"Segoe UI",Arial,sans-serif;color:var(--fg)}
.mt-h-title{display:flex;gap:8px;align-items:center;font-size:16px;font-weight:500;word-break:break-word}
.mt-h-sub{color:var(--muted);font-size:12px;margin-top:2px;word-break:break-all}
.mt-h-sum{margin:12px 0 8px;font-weight:500}
.mt-h-note{font-weight:400;color:var(--muted);font-size:12px;margin-top:4px}
.mt-h-list{list-style:none;margin:0;padding:0}
.mt-h-list li{display:flex;gap:10px;padding:8px 0;border-top:1px solid var(--line)}
.mt-h-list li.muted .mt-h-what{color:var(--muted)}
.mt-h-dot{color:var(--accent);font-size:10px;line-height:20px}
.mt-h-list li.muted .mt-h-dot{color:var(--muted)}
.mt-h-meta{color:var(--muted);font-size:12px}
.mt-h-link{color:var(--muted);font-size:12px;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mt-h-empty{color:var(--muted);padding:8px 0}
.mt-h-foot{margin-top:8px;padding-top:8px;border-top:1px solid var(--line)}
.mt-h-foot a{color:var(--accent);text-decoration:none;font-weight:500}
.mt-h-foot a:hover{text-decoration:underline}
.mt-tick{font-weight:700;letter-spacing:-2px;font-size:12px;color:var(--muted);white-space:nowrap}
.mt-tick.mt-real{color:var(--accent)}
.mt-tick.mt-uncertain{color:var(--muted)}
`;

  // extension/src/ui/history.ts
  var style = document.createElement("style");
  style.textContent = HISTORY_CSS;
  document.head.append(style);
  async function main() {
    const id = new URLSearchParams(location.search).get("id") || "";
    const view = document.getElementById("view");
    const r = await chrome.runtime.sendMessage({ t: "history", id });
    view.innerHTML = "";
    if (!r.ok) {
      view.append(h("p", { class: "banner error" }, `Could not load this email's history: ${r.message}`));
      return;
    }
    document.title = `${r.message.subject || "(no subject)"} \xB7 Mail Tracker`;
    view.append(renderHistory(r.message, r.events, { dashboardUrl: r.dashboardUrl }));
  }
  void main();
})();
