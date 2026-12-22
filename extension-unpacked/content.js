/* Mail Tracker (personal). AGPL-3.0. Based on github.com/samrathreddy/mail-tracker by Samrath Reddy. Gmail selectors from gmail.js (MIT). */
"use strict";
(() => {
  // extension/src/gmail/selectors.ts
  var SEL = {
    /** Gmail's single-page app root (always present once Gmail has loaded). */
    appMain: 'div[role="main"]',
    // ---------- compose (new, reply, forward, pop-out) ----------
    /** Compose root. gmail.js L4024: compose element has class M9 (or AD for the window wrapper). */
    composeRoots: ["div.M9", "div.AD", 'div[role="dialog"]', "form.bAs"],
    /** Body editor. gmail.js L4265 body: div[contenteditable=true]:not([id=subject]); Gmail labels it role=textbox. */
    composeBody: 'div[contenteditable="true"][role="textbox"], div.Am.Al.editable[contenteditable="true"], div[contenteditable="true"][g_editable="true"]',
    /** Subject. gmail.js L4263-4264. */
    subject: 'input[name="subjectbox"], input[name="subject"]',
    /** Recipient chips in the "peoplekit" compose (gmail.js L4090: tr.bzf div[name] div[data-hovercard-id]). */
    recipientChipsByField: (field) => `div[name="${field}"] [data-hovercard-id], div[name="${field}"] span[email]`,
    /** Older compose: hidden inputs per field (gmail.js L4094: .GS input[type=hidden]). */
    recipientHiddenByField: (field) => `.GS input[type="hidden"][name="${field}"], input[type="hidden"][name="${field}"]`,
    /** Text the user typed but has not turned into a chip yet. gmail.js L4277 (peoplekit): div[name=to] input. */
    recipientInputByField: (field) => `div[name="${field}"] input, textarea[name="${field}"]`,
    /** From selector (shows my own address). gmail.js L4269. */
    fromInput: 'input[name="from"]',
    /** Send button. gmail.js L4271: div.T-I.T-I-atl (excluding buttons other extensions add). */
    sendButton: 'div.T-I.T-I-atl[role="button"]:not(.gmailjscomposebutton)',
    sendButtonLabel: /^Send\b/i,
    // aria-label / data-tooltip start with "Send" (e.g. "Send ‪(Ctrl-Enter)‬")
    /** Row of the compose bottom toolbar that holds Send (where the tracking toggle goes). */
    sendToolbarRow: "tr.btC",
    /** Draft id. gmail.js L4264 draft: input[name=draft]. */
    draftId: 'input[name="draft"]',
    /** Inline reply/forward lives inside .AO (gmail.js L4065 is_inline). */
    inlineComposeAncestor: ".AO",
    /** Quoted earlier messages in a reply / forward. */
    quoted: ".gmail_quote, blockquote.gmail_quote, div.gmail_extra",
    // ---------- compose menus ----------
    /** "More options" menu item that switches plain-text mode (a checkbox menu item). */
    plainTextMenuItem: '[role="menuitemcheckbox"]',
    plainTextLabel: /plain text mode/i,
    /** Schedule-send menu items and their confirm button (English UI). */
    menuItem: '[role="menuitem"]',
    scheduleSendLabel: /^schedule send$/i,
    scheduleDialog: '[role="dialog"]',
    scheduleOptionLabel: /(morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)/i,
    // ---------- after Send ----------
    /** The "Message sent · Undo · View message" toast. gmail.js L3099-3108 (.b8.UC .vh); ids link_undo / link_vsm. */
    toast: '.b8 .vh, .bAq, [role="alert"]',
    /** Gmail's modal confirms and alerts (e.g. "Send this message without a subject?"). Gmail renders them as
     *  role="alertdialog" in a .Kj-JD box. Not yet seen on the user's real Gmail: BLOCKERS check 5. */
    gmailAlert: '[role="alertdialog"], div.Kj-JD',
    /** The compose's own "Discard draft" (trash) and "Save & close" (X) buttons: using either means it was not sent. */
    composeDiscardOrClose: '[aria-label^="Discard draft"], [aria-label^="Save & close"]',
    undoLink: '#link_undo, [id="link_undo"]',
    undoLabel: /^undo$/i,
    viewMessageLink: '#link_vsm, [id="link_vsm"]',
    // ---------- message lists (Sent folder) ----------
    /** List rows. gmail.js L3962: tbody>tr.zA[role="row"]. */
    listRow: "tr.zA",
    /** "To: name" cell in the Sent list carries span[email] (original extension; gmail.js L3964 *[email][name]). */
    rowRecipients: ".yW span[email], .yW [email]",
    rowRecipientsCell: ".yW",
    /** Subject text. original extension: .bog span; gmail.js L3965 *[role=link]. */
    rowSubject: ".bog, .y6",
    /** Thread id. gmail.js L3967: span[data-thread-id] ("#thread-f:1638..."); also data-legacy-thread-id. */
    rowThreadId: "span[data-thread-id], [data-legacy-thread-id]",
    /** Date cell with full date in title (e.g. "Thu, Dec 18, 2026, 3:04 PM"). */
    rowDate: "td.xW span[title], .xW span[title], span[title]",
    // ---------- conversation (thread) view ----------
    /** One displayed message. gmail.js L4303-4305: div.adn[data-legacy-message-id] / [data-message-id]. */
    threadMessage: "div.adn",
    /** Message body. gmail.js L4467: div.a3s. */
    messageBody: "div.a3s",
    /** Timestamp of a message. gmail.js L4470: span.g3. */
    messageDate: "span.g3",
    /** Sender. gmail.js L4468: span[email].gD. */
    messageSender: "span.gD[email]",
    /** Thread subject heading; gmail.js L514: h2[data-legacy-thread-id]. */
    threadHeading: "h2[data-legacy-thread-id], h2.hP"
  };
  var ACCOUNT_IN_TITLE = /\s-\s([^\s@]+@[^\s]+)\s-\s/;

  // extension/src/gmail/dom.ts
  var EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
  function findComposes(root) {
    const out = [];
    for (const body of root.querySelectorAll(SEL.composeBody)) {
      let c = null;
      for (const sel of SEL.composeRoots) {
        c = body.closest(sel);
        if (c) break;
      }
      if (c && !out.includes(c) && (findSendButton(c) || c.querySelector(SEL.subject))) out.push(c);
    }
    return out;
  }
  function findSendButton(compose) {
    for (const b of compose.querySelectorAll(SEL.sendButton)) {
      const label = b.getAttribute("aria-label") || b.getAttribute("data-tooltip") || b.textContent || "";
      if (SEL.sendButtonLabel.test(label.trim())) return b;
    }
    return null;
  }
  function composeParts(compose) {
    const send = findSendButton(compose);
    return {
      body: compose.querySelector(SEL.composeBody),
      subject: compose.querySelector(SEL.subject),
      sendButton: send,
      toolbarRow: (send?.closest(SEL.sendToolbarRow) ?? compose.querySelector(SEL.sendToolbarRow)) || null,
      draftId: compose.querySelector(SEL.draftId)?.value || null
    };
  }
  function cleanEmail(v) {
    const e = (v || "").trim().replace(/^.*<([^>]+)>.*$/, "$1").toLowerCase();
    return EMAIL_RE.test(e) ? e : null;
  }
  function readRecipients(compose) {
    const out = [];
    const add = (email, type) => {
      if (email && !out.some((r) => r.email === email)) out.push({ email, type });
    };
    for (const type of ["to", "cc", "bcc"]) {
      for (const el of compose.querySelectorAll(SEL.recipientChipsByField(type))) add(cleanEmail(el.getAttribute("data-hovercard-id") || el.getAttribute("email")), type);
      for (const el of compose.querySelectorAll(SEL.recipientHiddenByField(type))) for (const part of el.value.split(",")) add(cleanEmail(part), type);
      for (const el of compose.querySelectorAll(SEL.recipientInputByField(type))) for (const part of (el.value || "").split(/[,;]/)) add(cleanEmail(part), type);
    }
    return out;
  }
  function readSubject(compose) {
    return compose.querySelector(SEL.subject)?.value?.trim() || "";
  }
  function readMyAddress(doc, compose) {
    const from = cleanEmail((compose ?? doc).querySelector(SEL.fromInput)?.value);
    if (from) return from;
    const m = doc.title.match(ACCOUNT_IN_TITLE);
    return m ? cleanEmail(m[1]) : null;
  }
  function isSelfAddressed(recipients, mine) {
    if (recipients.length === 0) return false;
    const set = new Set(mine.map((m) => m.toLowerCase()));
    return recipients.every((r) => set.has(r.email));
  }
  function isInsideQuote(el, body) {
    const q = el.closest(SEL.quoted);
    return !!q && body.contains(q);
  }

  // extension/src/gmail/health.ts
  function runHealthCheck(doc) {
    const checked = [];
    const failures = [];
    const check = (name, ok, detail) => {
      checked.push(name);
      if (!ok) failures.push({ name, detail });
    };
    check("app.main", !!doc.querySelector(SEL.appMain), `Gmail's main area (${SEL.appMain}) not found.`);
    const composes = findComposes(doc);
    const looseCompose = doc.querySelector(`${SEL.subject}, div.M9, div.AD`);
    if (composes.length > 0 || looseCompose) {
      const c = composes[0] ?? looseCompose.closest(SEL.composeRoots.join(",")) ?? doc.body;
      check("compose.body", !!c.querySelector(SEL.composeBody), "Compose body editor not found (composeBody).");
      check("compose.subject", !!c.querySelector(SEL.subject), "Compose subject box not found (subject).");
      check("compose.sendButton", !!findSendButton(c), "Send button not found (sendButton).");
      check(
        "compose.recipients",
        !!c.querySelector(`div[name="to"], ${SEL.recipientHiddenByField("to")}, textarea[name="to"]`),
        "Recipient field not found (recipientChipsByField)."
      );
    }
    const rows = doc.querySelectorAll(SEL.listRow);
    if (rows.length > 0) {
      const r = rows[0];
      check("list.subject", !!r.querySelector(SEL.rowSubject), "Subject cell in message list not found (rowSubject).");
      check("list.recipients", !!r.querySelector(SEL.rowRecipientsCell), "Recipient cell in message list not found (rowRecipientsCell).");
    }
    const msgs = doc.querySelectorAll(SEL.threadMessage);
    if (msgs.length > 0) check("thread.body", !!msgs[0].querySelector(SEL.messageBody), "Message body in conversation view not found (messageBody).");
    return { ok: failures.length === 0, checked, failures };
  }

  // extension/src/shared/urls.ts
  var ID_RE = /^[A-Za-z0-9_-]{22}$/;
  var PIXEL_PATH_RE = /^\/p\/([A-Za-z0-9_-]{22})\.gif$/;
  var MAX_LINK_LENGTH = 4096;
  function trimBase(base) {
    return base.replace(/\/+$/, "");
  }
  function pixelUrl(base, id) {
    if (!ID_RE.test(id)) throw new Error("invalid message id");
    return `${trimBase(base)}/p/${id}.gif`;
  }
  function hostOf(url) {
    try {
      return new URL(url).host.toLowerCase();
    } catch {
      return null;
    }
  }
  function parse(url) {
    try {
      return new URL(url);
    } catch {
      return null;
    }
  }
  function extractPixelId(src, hosts) {
    if (!src) return null;
    let u = parse(src);
    if (!u) return null;
    if (/(^|\.)googleusercontent\.com$/i.test(u.hostname) && u.hash.length > 1) {
      u = parse(decodeURIComponent(u.hash.slice(1)));
      if (!u) return null;
    }
    if (!hosts.includes(u.host.toLowerCase())) return null;
    const m = u.pathname.match(PIXEL_PATH_RE);
    return m ? m[1] : null;
  }
  function shouldRewriteLink(href, hosts) {
    if (!href || href.length > MAX_LINK_LENGTH) return false;
    const u = parse(href);
    if (!u || u.protocol !== "https:" && u.protocol !== "http:") return false;
    if (!/^https?:\/\//i.test(href.trim())) return false;
    return !hosts.includes(u.host.toLowerCase());
  }

  // extension/src/content/pixel.ts
  function ourPixels(body, hosts) {
    return [...body.querySelectorAll("img")].filter((img) => extractPixelId(img.getAttribute("src") || "", hosts) !== null);
  }
  function findPixelIds(root, hosts, includeQuoted = false) {
    const ids = [];
    for (const img of ourPixels(root, hosts)) {
      if (!includeQuoted && isInsideQuote(img, root)) continue;
      const id = extractPixelId(img.getAttribute("src") || "", hosts);
      if (!ids.includes(id)) ids.push(id);
    }
    return ids;
  }
  function insertPixel(body, url) {
    for (const img2 of body.querySelectorAll("img")) if (img2.getAttribute("src") === url && !isInsideQuote(img2, body)) return img2;
    const img = body.ownerDocument.createElement("img");
    img.setAttribute("src", url);
    img.setAttribute("width", "1");
    img.setAttribute("height", "1");
    img.setAttribute("alt", "");
    img.setAttribute("style", "border:0;width:1px;height:1px");
    const quote = [...body.children].find((c) => c.matches(SEL.quoted));
    if (quote) body.insertBefore(img, quote);
    else body.appendChild(img);
    return img;
  }
  function removePixels(body, hosts) {
    let n = 0;
    for (const img of ourPixels(body, hosts)) {
      if (isInsideQuote(img, body)) continue;
      img.remove();
      n++;
    }
    return n;
  }
  function stripForeignPixels(body, hosts, keepId) {
    let n = 0;
    for (const img of ourPixels(body, hosts)) {
      const id = extractPixelId(img.getAttribute("src") || "", hosts);
      if (keepId && id === keepId && !isInsideQuote(img, body)) continue;
      img.remove();
      n++;
    }
    return n;
  }
  function trackableAnchors(body, hosts) {
    return [...body.querySelectorAll("a[href]")].filter((a) => !isInsideQuote(a, body) && shouldRewriteLink(a.getAttribute("href") || "", hosts));
  }
  function linksToTrack(body, hosts) {
    const out = [];
    for (const a of trackableAnchors(body, hosts)) {
      const h2 = a.getAttribute("href");
      if (!out.includes(h2)) out.push(h2);
    }
    return out;
  }
  function rewriteLinks(body, hosts, tracked) {
    const rec = { changes: [], rewritten: 0, missing: [], urls: [] };
    for (const a of trackableAnchors(body, hosts)) {
      const original = a.getAttribute("href");
      const target = tracked.get(original);
      if (!target) {
        if (!rec.missing.includes(original)) rec.missing.push(original);
        continue;
      }
      a.setAttribute("href", target);
      rec.changes.push({ a, original });
      rec.rewritten++;
      if (!rec.urls.includes(original)) rec.urls.push(original);
    }
    return rec;
  }
  function restoreLinks(rec) {
    for (const { a, original } of rec.changes) a.setAttribute("href", original);
    rec.changes = [];
    rec.rewritten = 0;
  }

  // extension/src/content/bridge.ts
  async function ask(req) {
    try {
      const r = await chrome.runtime.sendMessage(req);
      return r ?? { ok: false, error: "no_reply", message: "The extension did not answer." };
    } catch (e) {
      return { ok: false, error: "extension_reloaded", message: e instanceof Error ? e.message : String(e) };
    }
  }

  // extension/src/content/compose.ts
  var RETRY_MS = 2e4;
  var SEND_CONFIRM_MS = 15e3;
  var SEND_ABORT_CHECK_MS = 4e3;
  var DIALOG_POLL_MS = 500;
  var AFTER_DIALOG_MS = 1500;
  function gmailAsking(compose) {
    for (const d of compose.ownerDocument.querySelectorAll(SEL.gmailAlert)) {
      if (compose.contains(d) || d.contains(compose)) continue;
      if (d.getClientRects().length === 0) continue;
      const cs = getComputedStyle(d);
      if (cs.visibility === "hidden" || cs.opacity === "0") continue;
      return true;
    }
    return false;
  }
  var ComposeController = class {
    constructor(el, env2) {
      this.el = el;
      this.env = env2;
      const body = composeParts(el).body;
      const existing = body ? findPixelIds(body, env2.hosts()) : [];
      if (existing.length) {
        this.id = existing[0];
        this.tracking = true;
        this.state = "ready";
      } else {
        this.tracking = env2.trackByDefault();
      }
      this.clicks = env2.trackClicksByDefault();
      this.mountUi();
      if (this.tracking && !this.id) void this.ensureId();
      if (body) {
        this.bodyObserver = new MutationObserver(() => this.scheduleSeal());
        this.bodyObserver.observe(body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["href"] });
        this.scheduleSeal();
      }
      this.render();
    }
    el;
    env;
    id = null;
    tracking;
    clicks;
    state = "off";
    createdHere = false;
    tokens = /* @__PURE__ */ new Map();
    // original href -> click URL
    sealing = false;
    rewrite = null;
    prepared = null;
    ui = null;
    retryTimer;
    sealTimer;
    abortTimer;
    bodyObserver = null;
    lastError = "";
    lastErrorKind = "";
    get body() {
      return composeParts(this.el).body;
    }
    isPlainText() {
      const own = [...this.el.querySelectorAll(SEL.plainTextMenuItem)];
      const all = own.length ? own : [...document.querySelectorAll(SEL.plainTextMenuItem)];
      const item = all.find((m) => SEL.plainTextLabel.test(m.textContent || ""));
      return item?.getAttribute("aria-checked") === "true";
    }
    async ensureId() {
      if (this.id || this.state === "creating") return;
      if (!this.env.configured()) {
        this.state = "not_configured";
        this.render();
        return;
      }
      this.state = "creating";
      this.render();
      const r = await ask({ t: "create" });
      if (!this.tracking) {
        if (r.ok) void ask({ t: "deleteDraft", id: r.id });
        this.state = "off";
        this.render();
        return;
      }
      if (r.ok) {
        this.id = r.id;
        this.createdHere = true;
        this.state = "ready";
        this.placePixel();
        this.scheduleSeal();
      } else {
        this.state = r.error === "not_configured" ? "not_configured" : "failed";
        this.lastError = r.message;
        this.lastErrorKind = r.error;
        clearTimeout(this.retryTimer);
        if (this.el.isConnected) this.retryTimer = window.setTimeout(() => this.tracking && !this.id && void this.ensureId(), RETRY_MS);
      }
      this.render();
    }
    placePixel() {
      const body = this.body;
      if (!body || !this.id || !this.tracking) return;
      insertPixel(body, pixelUrl(this.env.trackingBase(), this.id));
    }
    setTracking(on) {
      this.tracking = on;
      const body = this.body;
      if (!on) {
        if (body) removePixels(body, this.env.hosts());
        if (this.rewrite) restoreLinks(this.rewrite);
        this.rewrite = null;
        if (this.id) void ask({ t: "deleteDraft", id: this.id });
        this.id = null;
        this.createdHere = false;
        this.state = "off";
        clearTimeout(this.retryTimer);
      } else {
        void this.ensureId();
      }
      this.render();
    }
    setClicks(on) {
      this.clicks = on;
      if (!on && this.rewrite) {
        restoreLinks(this.rewrite);
        this.rewrite = null;
      }
      if (on) this.scheduleSeal();
      this.render();
    }
    scheduleSeal() {
      if (!this.clicks || !this.id) return;
      clearTimeout(this.sealTimer);
      this.sealTimer = window.setTimeout(() => void this.seal(), 600);
    }
    /** Get click tokens for links while I type, so Send never waits on the network. */
    async seal() {
      const body = this.body;
      if (!body || !this.id || !this.clicks || this.sealing) return;
      const urls = linksToTrack(body, this.env.hosts()).filter((u) => !this.tokens.has(u));
      if (!urls.length) return;
      this.sealing = true;
      const r = await ask({ t: "seal", id: this.id, urls });
      this.sealing = false;
      if (r.ok) for (const l of r.links) this.tokens.set(l.url, l.clickUrl);
      this.render();
    }
    /** Called synchronously when I press Send (click, Ctrl+Enter) or pick a schedule time. */
    prepareSend(scheduled, scheduledAt) {
      const body = this.body;
      if (!body) return;
      const hosts = this.env.hosts();
      const plain = this.isPlainText();
      stripForeignPixels(body, hosts, this.tracking && !plain ? this.id : null);
      if (this.tracking && this.id && !plain) {
        this.placePixel();
        if (this.clicks) {
          const rec = rewriteLinks(body, hosts, this.tokens);
          if (this.rewrite) {
            this.rewrite.changes.push(...rec.changes);
            this.rewrite.rewritten += rec.rewritten;
            this.rewrite.missing = rec.missing;
            for (const u of rec.urls) if (!this.rewrite.urls.includes(u)) this.rewrite.urls.push(u);
          } else this.rewrite = rec;
        }
      }
      const recipients = readRecipients(this.el);
      const mine = readMyAddress(document, this.el);
      this.prepared = {
        at: Date.now(),
        info: {
          subject: readSubject(this.el),
          recipients,
          sentAt: Date.now(),
          scheduled,
          scheduledAt,
          plainText: plain,
          trackClicks: this.tracking && this.clicks && !plain,
          links: this.rewrite?.urls ?? [],
          threadId: null,
          toSelf: mine ? isSelfAddressed(recipients, [mine]) : false
        }
      };
      clearTimeout(this.abortTimer);
      let asked = false;
      const check = () => {
        if (this.prepared && gmailAsking(this.el)) {
          asked = true;
          this.prepared.at = Date.now();
          this.abortTimer = window.setTimeout(check, DIALOG_POLL_MS);
          return;
        }
        if (asked) {
          asked = false;
          this.abortTimer = window.setTimeout(check, AFTER_DIALOG_MS);
          return;
        }
        if (this.el.isConnected && this.el.offsetParent !== null) this.abortSend();
      };
      this.abortTimer = window.setTimeout(check, SEND_ABORT_CHECK_MS);
    }
    /** Gmail did not send (refused, or I cancelled its question): put the links back as I wrote them. */
    abortSend() {
      clearTimeout(this.abortTimer);
      if (!this.prepared) return;
      this.prepared = null;
      if (this.rewrite) restoreLinks(this.rewrite);
      this.rewrite = null;
    }
    /** The compose left the page. Sent if Send was pressed just before; otherwise closed or discarded. */
    closed() {
      clearTimeout(this.retryTimer);
      clearTimeout(this.sealTimer);
      clearTimeout(this.abortTimer);
      this.bodyObserver?.disconnect();
      if (!this.prepared || Date.now() - this.prepared.at > SEND_CONFIRM_MS) return;
      const info = this.prepared.info;
      this.prepared = null;
      const tracked = this.tracking && !!this.id;
      this.env.onSent(tracked || info.plainText ? this.id : null, info, tracked);
      if (tracked && this.id) void ask({ t: "sent", id: this.id, info });
      else if (this.tracking) {
        void ask({ t: "note", kind: "skipped", subject: info.subject, detail: this.lastError || "Tracking was not ready when you pressed Send." });
      }
      if (tracked && info.plainText) void ask({ t: "note", kind: "untrackable", subject: info.subject, detail: "Plain-text mode cannot carry a tracking image." });
      if (tracked && this.rewrite?.missing.length) {
        void ask({ t: "note", kind: "links_skipped", subject: info.subject, detail: `${this.rewrite.missing.length} link(s) were sent untracked (token not ready).` });
      }
    }
    // ---------- the small toggle next to Send ----------
    mountUi() {
      const host = document.createElement("div");
      host.className = "mt-compose-ui";
      host.setAttribute("data-mail-tracker-ui", "");
      host.style.cssText = "display:inline-flex;align-items:center;margin-left:8px;vertical-align:middle;";
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = `<style>
      :host{all:initial}
      .w{display:inline-flex;gap:4px;align-items:center;font:500 13px/1 "Google Sans",Roboto,Arial,sans-serif}
      button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border-radius:14px;
        color:#444746;background:transparent;border:1px solid #c4c7c5;font:inherit;white-space:nowrap}
      button:hover{background:rgba(68,71,70,.08)}
      button:focus-visible{outline:2px solid #0b57d0;outline-offset:1px}
      button.on{color:#0b57d0;border-color:#0b57d0;background:#d3e3fd}
      button.warn{color:#b3261e;border-color:#b3261e;background:#fce8e6}
      button[disabled]{cursor:default;opacity:.7}
      .ck{font-size:12px;letter-spacing:-3px;margin-right:3px}
      @media (prefers-color-scheme: dark){
        button{color:#c4c7c5;border-color:#8e918f}
        button.on{color:#a8c7fa;border-color:#a8c7fa;background:#0842a0}
        button.warn{color:#f2b8b5;border-color:#f2b8b5;background:#601410}
      }
    </style><span class="w"><button class="track" type="button"></button><button class="links" type="button"></button></span>`;
      const trackBtn = root.querySelector("button.track");
      const linksBtn = root.querySelector("button.links");
      for (const b of [trackBtn, linksBtn]) {
        for (const ev of ["mousedown", "mouseup", "keydown"]) b.addEventListener(ev, (e) => e.stopPropagation());
      }
      trackBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.state === "not_configured") {
          void ask({ t: "openOptions" });
          return;
        }
        this.setTracking(!this.tracking);
      });
      linksBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setClicks(!this.clicks);
      });
      this.ui = host;
      this.attachUi();
    }
    attachUi() {
      if (!this.ui || this.ui.isConnected) return;
      const { sendButton, toolbarRow } = composeParts(this.el);
      const cell = sendButton?.closest("td");
      if (cell && toolbarRow?.contains(cell)) {
        const td = document.createElement("td");
        td.setAttribute("data-mail-tracker-ui", "");
        td.appendChild(this.ui);
        cell.after(td);
      } else if (sendButton?.parentElement) {
        sendButton.parentElement.after(this.ui);
      }
    }
    render() {
      if (!this.ui) return;
      this.attachUi();
      const root = this.ui.shadowRoot;
      const t = root.querySelector("button.track");
      const l = root.querySelector("button.links");
      const plain = this.isPlainText();
      t.className = "track";
      let label;
      let title;
      if (!this.tracking) {
        label = "Not tracked";
        title = "Tracking is off for this email. Click to track it.";
      } else if (plain) {
        label = "Plain text: can\u2019t track";
        title = "Plain-text emails cannot carry a tracking image. Switch off plain-text mode in More options to track.";
        t.classList.add("warn");
      } else if (this.state === "ready") {
        label = "Tracked";
        title = "This email is tracked. Click to stop tracking it.";
        t.classList.add("on");
      } else if (this.state === "creating") {
        label = "Tracking\u2026";
        title = "Getting a tracking id from your Worker.";
        t.classList.add("on");
      } else if (this.state === "not_configured") {
        label = "Set up tracking";
        title = "Open the extension settings to enter your Worker address and password.";
        t.classList.add("warn");
      } else {
        label = this.lastErrorKind === "auth" ? /too many/i.test(this.lastError) ? "Not tracked: too many wrong passwords" : "Not tracked: wrong password" : "Not tracked: Worker unreachable";
        title = `${this.lastError || "The Worker did not answer."} The email will still send normally. Retrying every 20 s.`;
        t.classList.add("warn");
      }
      t.innerHTML = "";
      const ck = document.createElement("span");
      ck.className = "ck";
      ck.textContent = "\u2713\u2713";
      t.append(ck, document.createTextNode(label));
      t.title = title;
      t.setAttribute("aria-pressed", String(this.tracking));
      t.setAttribute("aria-label", `Mail tracking: ${label}`);
      l.hidden = !this.tracking || plain || this.state === "not_configured";
      l.className = "links" + (this.clicks ? " on" : "");
      l.textContent = this.clicks ? "Links tracked" : "Links not tracked";
      l.title = this.clicks ? "Clicks on links in this email are tracked. Click to stop." : "Click to also track clicks on links in this email.";
      l.setAttribute("aria-pressed", String(this.clicks));
    }
    dispose() {
      this.ui?.closest("td[data-mail-tracker-ui]")?.remove();
      this.ui?.remove();
    }
  };

  // extension/src/content/match.ts
  function normalizeSubject(s) {
    let v = (s || "").trim().replace(/\s+/g, " ");
    for (; ; ) {
      const n = v.replace(/^(re|fwd?|aw|wg|tr)\s*:\s*/i, "");
      if (n === v) break;
      v = n;
    }
    return v.toLowerCase();
  }
  function parseRowDate(title) {
    if (!title) return null;
    const t = title.replace(/^[A-Za-z]{2,9},\s*/, "").replace(/\u202f/g, " ");
    const ms = Date.parse(t);
    return Number.isNaN(ms) ? null : ms;
  }
  function rowThreadIds(row) {
    const el = row.querySelector(SEL.rowThreadId);
    if (!el) return [];
    const out = [];
    const legacy = el.getAttribute("data-legacy-thread-id");
    if (legacy) out.push(legacy);
    const t = el.getAttribute("data-thread-id");
    if (t) out.push(t.replace(/^#/, ""));
    return out;
  }
  var MATCH_SLACK_MS = 2 * 6e4;
  function matchRow(row, messages2) {
    const sentOnes = messages2.filter((m) => m.status !== "draft" && (m.sent_at !== null || m.scheduled_at !== null));
    const tids = rowThreadIds(row);
    if (tids.length) {
      const byThread = sentOnes.filter((m) => m.thread_id && tids.includes(m.thread_id));
      if (byThread.length) return byThread.sort((a, b) => (b.sent_at ?? 0) - (a.sent_at ?? 0))[0];
    }
    const subject = normalizeSubject(row.querySelector(SEL.rowSubject)?.textContent || "");
    const emails = [...row.querySelectorAll(SEL.rowRecipients)].map((e) => (e.getAttribute("email") || "").toLowerCase()).filter(Boolean);
    if (!emails.length) return null;
    const when = parseRowDate(row.querySelector(SEL.rowDate)?.getAttribute("title") || "");
    const cands = sentOnes.filter(
      (m) => normalizeSubject(m.subject || "") === subject && m.recipients.some((r) => emails.includes(r.email))
    );
    if (!cands.length) return null;
    const t = (m) => m.sent_at ?? m.scheduled_at ?? 0;
    if (when === null) return cands.sort((a, b) => t(b) - t(a))[0];
    const eligible = cands.filter((m) => t(m) <= when + MATCH_SLACK_MS);
    if (!eligible.length) return null;
    return eligible.sort((a, b) => Math.abs(when - t(a)) - Math.abs(when - t(b)))[0];
  }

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
  var THEME_CSS = `
:root,:host{--fg:#1f1f1f;--muted:#5e5e5e;--line:#e3e3e3;--bg:#fff;--bg2:#f8fafd;--accent:#0b57d0;--accent-bg:#d3e3fd;--warn:#b3261e;--warn-bg:#fce8e6;--hover:rgba(31,31,31,.06)}
@media (prefers-color-scheme: dark){
:root,:host{--fg:#e3e3e3;--muted:#a8abaf;--line:#444746;--bg:#1f1f1f;--bg2:#282a2c;--accent:#a8c7fa;--accent-bg:#0842a0;--warn:#f2b8b5;--warn-bg:#601410;--hover:rgba(227,227,227,.08)}
}`;

  // extension/src/content/ticks.ts
  var seenMessageEls = /* @__PURE__ */ new WeakSet();
  var selfSentAt = /* @__PURE__ */ new Map();
  var SELF_RESEND_MS = 6e4;
  function placeTick(container, before, m, where) {
    const existing = container.querySelector(":scope > .mt-tick-wrap");
    const state = `${m.id}:${m.status}:${m.real_opens}:${m.real_clicks}:${m.uncertain}`;
    if (existing && existing.dataset.state === state) return;
    existing?.remove();
    const wrap = document.createElement("span");
    wrap.className = "mt-tick-wrap";
    wrap.dataset.state = state;
    wrap.dataset.mtId = m.id;
    wrap.setAttribute("data-mail-tracker-ui", "");
    wrap.style.cssText = `display:inline-flex;align-items:center;cursor:pointer;margin:${where === "list" ? "0 6px 0 0" : "0 0 0 8px"};vertical-align:middle;`;
    const root = wrap.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = THEME_CSS + HISTORY_CSS + ":host{all:initial}.mt-tick{font:700 12px/1 Roboto,Arial,sans-serif;cursor:pointer}";
    const btn = document.createElement("span");
    btn.setAttribute("role", "button");
    btn.tabIndex = 0;
    btn.append(tickNode(m));
    root.append(style, btn);
    const open = (e) => {
      e.preventDefault();
      e.stopPropagation();
      void showHistory(wrap, m.id);
    };
    wrap.addEventListener("mousedown", (e) => e.stopPropagation());
    wrap.addEventListener("click", open);
    wrap.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && open(e));
    container.insertBefore(wrap, before);
  }
  function decorate(doc, messages2, hosts) {
    const byId = new Map(messages2.map((m) => [m.id, m]));
    const unknown = /* @__PURE__ */ new Set();
    for (const row of doc.querySelectorAll(SEL.listRow)) {
      const m = matchRow(row, messages2);
      const subj = row.querySelector(SEL.rowSubject);
      if (!m || !subj?.parentElement) {
        row.querySelector(".mt-tick-wrap")?.remove();
        continue;
      }
      placeTick(subj.parentElement, subj, m, "list");
    }
    const legacyThread = doc.querySelector(SEL.threadHeading)?.getAttribute("data-legacy-thread-id") || null;
    const newlySeen = [];
    for (const msgEl of doc.querySelectorAll(SEL.threadMessage)) {
      const body = msgEl.querySelector(SEL.messageBody);
      if (!body) continue;
      if (!seenMessageEls.has(msgEl)) {
        seenMessageEls.add(msgEl);
        for (const q of findPixelIds(body, hosts, true)) if (!newlySeen.includes(q)) newlySeen.push(q);
      }
      const ids = findPixelIds(body, hosts);
      if (!ids.length) continue;
      const id = ids[0];
      const m = byId.get(id);
      if (!m) {
        unknown.add(id);
        continue;
      }
      if (legacyThread && m.thread_id !== legacyThread && m.status !== "draft") {
        m.thread_id = legacyThread;
        void ask({ t: "thread", id, threadId: legacyThread });
      }
      const date = msgEl.querySelector(SEL.messageDate);
      if (date?.parentElement) placeTick(date.parentElement, date.nextSibling, m, "thread");
    }
    const now = Date.now();
    const toSignal = newlySeen.filter((id) => now - (selfSentAt.get(id) ?? 0) > SELF_RESEND_MS);
    if (toSignal.length) {
      for (const id of toSignal) selfSentAt.set(id, now);
      void ask({ t: "self", ids: toSignal });
    }
    return { unknownIds: [...unknown] };
  }
  var openCard = null;
  function closeCard() {
    openCard?.remove();
    openCard = null;
    document.removeEventListener("mousedown", outside, true);
    document.removeEventListener("keydown", onEsc, true);
  }
  function outside(e) {
    if (openCard && !e.composedPath().includes(openCard)) closeCard();
  }
  function onEsc(e) {
    if (e.key === "Escape") closeCard();
  }
  async function showHistory(anchor, id) {
    closeCard();
    const host = document.createElement("div");
    host.setAttribute("data-mail-tracker-ui", "");
    host.className = "mt-history-card";
    const r = anchor.getBoundingClientRect();
    const width = 360;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 16));
    const below = r.bottom + 6;
    host.style.cssText = `position:fixed;z-index:2147483000;left:${left}px;top:${Math.min(below, window.innerHeight - 120)}px;width:${width}px;`;
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${THEME_CSS}${HISTORY_CSS}
  .card{background:var(--bg);color:var(--fg);border-radius:12px;box-shadow:0 4px 8px 3px rgba(0,0,0,.15),0 1px 3px rgba(0,0,0,.3);padding:16px;max-height:${Math.max(200, window.innerHeight - below - 16)}px;overflow:auto;box-sizing:border-box}
  .x{all:unset;float:right;cursor:pointer;color:var(--muted);font:20px/1 Arial;padding:0 2px}
  .loading,.err{color:var(--muted);font:14px Roboto,Arial,sans-serif}
  .err{color:var(--warn)}
  </style><div class="card" role="dialog" aria-label="Tracking history"><button class="x" aria-label="Close">\xD7</button><div class="loading">Loading history\u2026</div></div>`;
    root.querySelector(".x").addEventListener("click", closeCard);
    document.body.appendChild(host);
    openCard = host;
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", onEsc, true);
    const res = await ask({ t: "history", id });
    if (openCard !== host) return;
    const card = root.querySelector(".card");
    card.querySelector(".loading")?.remove();
    if (!res.ok) {
      const p = document.createElement("div");
      p.className = "err";
      p.textContent = `Could not load the history: ${res.message}`;
      card.append(p);
      return;
    }
    const view = renderHistory(res.message, res.events, { dashboardUrl: res.dashboardUrl });
    const more = document.createElement("a");
    more.href = "#";
    more.textContent = "Full history";
    more.style.marginLeft = "16px";
    more.addEventListener("click", (e) => {
      e.preventDefault();
      void ask({ t: "openHistory", id });
    });
    view.querySelector(".mt-h-foot")?.append(more);
    card.append(view);
  }

  // extension/src/content/schedule.ts
  var RE = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(?:(\d{4}),?\s+)?(\d{1,2}):(\d{2})\s*([AP]M)\b/i;
  var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  function parseScheduledTime(text, now) {
    const m = (text || "").replace(/\u202f/g, " ").match(RE);
    if (!m) return null;
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    const day = Number(m[2]);
    let hour = Number(m[4]) % 12;
    if (m[6].toUpperCase() === "PM") hour += 12;
    const minute = Number(m[5]);
    const year = m[3] ? Number(m[3]) : new Date(now).getFullYear();
    let d = new Date(year, month, day, hour, minute, 0, 0).getTime();
    if (!m[3] && d < now - 24 * 36e5) d = new Date(year + 1, month, day, hour, minute, 0, 0).getTime();
    return d;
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
  function trackingHosts(s) {
    const set = /* @__PURE__ */ new Set();
    for (const v of [s.trackingBase, s.workerUrl]) {
      const h2 = v ? hostOf(v) : null;
      if (h2) set.add(h2);
    }
    for (const h2 of s.pastTrackingHosts) set.add(h2.toLowerCase());
    return [...set];
  }
  function isConfigured(s) {
    return !!(s.workerUrl && s.password && s.trackingBase);
  }

  // extension/src/content/index.ts
  var settings = { ...DEFAULT_SETTINGS };
  var controllers = /* @__PURE__ */ new Map();
  var messages = [];
  var messagesAt = 0;
  var lastHealth = "";
  var recentSends = [];
  var scheduleCompose = null;
  var env = {
    trackingBase: () => settings.trackingBase,
    hosts: () => trackingHosts(settings),
    configured: () => isConfigured(settings),
    trackByDefault: () => settings.trackByDefault,
    trackClicksByDefault: () => settings.trackClicksByDefault,
    onSent: (id, info, tracked) => {
      recentSends.push({ id: tracked ? id : null, at: Date.now() });
      while (recentSends.length > 10) recentSends.shift();
      if (tracked && id) {
        messages = messages.filter((m) => m.id !== id);
        messages.push({
          id,
          status: info.plainText ? "untrackable" : info.scheduled ? "scheduled" : "sent",
          created_at: info.sentAt,
          sent_at: info.scheduled ? info.scheduledAt : info.sentAt,
          scheduled_at: info.scheduledAt,
          subject: info.subject,
          recipients: info.recipients,
          recipient_count: info.recipients.length,
          to_self: info.toSelf ? 1 : 0,
          track_clicks: info.trackClicks ? 1 : 0,
          links: [],
          thread_id: null,
          untrackable_reason: null,
          real_opens: 0,
          real_clicks: 0,
          uncertain: 0,
          last_real_at: null,
          first_real_at: null
        });
        setTimeout(() => void refreshMessages(true), 1500);
      }
    }
  };
  function controllerFor(node) {
    for (const [el, c] of controllers) if (node && el.contains(node)) return c;
    return null;
  }
  var scanQueued = false;
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => {
      scanQueued = false;
      scan();
    }, 120);
  }
  function scan() {
    const found = findComposes(document);
    for (const el of found) if (!controllers.has(el)) controllers.set(el, new ComposeController(el, env));
    for (const [el, c] of controllers) {
      if (!el.isConnected || !found.includes(el)) {
        controllers.delete(el);
        c.closed();
        c.dispose();
      } else c.render();
    }
    if (isConfigured(settings)) {
      const { unknownIds } = decorate(document, messages, trackingHosts(settings));
      if (unknownIds.length) void refreshMessages(true, unknownIds);
      if (Date.now() - messagesAt > 6e4) void refreshMessages(false);
    }
    const result = runHealthCheck(document);
    const key = JSON.stringify([result.checked, result.failures.map((f) => f.name)]);
    if (key !== lastHealth) {
      lastHealth = key;
      void ask({ t: "health", result, url: location.pathname });
    }
  }
  var refreshing = false;
  async function refreshMessages(fresh, ids) {
    if (refreshing) return;
    refreshing = true;
    const r = await ask({ t: "messages", fresh, ids });
    refreshing = false;
    messagesAt = Date.now();
    if (r.ok) {
      const map = new Map(messages.map((m) => [m.id, m]));
      for (const m of r.messages) map.set(m.id, m);
      messages = [...map.values()];
      decorate(document, messages, trackingHosts(settings));
    }
  }
  function onPointer(e) {
    const target = e.target;
    if (!target || !(target instanceof Element)) return;
    if (target.closest("[data-mail-tracker-ui]")) return;
    const compose = controllerFor(target);
    if (compose) {
      if (target.closest(SEL.composeDiscardOrClose)) {
        compose.abortSend();
        return;
      }
      const send = findSendButton(compose.el);
      if (send && send.contains(target)) {
        compose.prepareSend(false, null);
        return;
      }
      const btn = target.closest('[role="button"]');
      if (btn && /more send options/i.test(btn.getAttribute("aria-label") || "")) scheduleCompose = compose;
    }
    if (e.type !== "click") return;
    const alertBox = target.closest(SEL.gmailAlert);
    if (alertBox) {
      const b = target.closest('button, [role="button"]');
      const label = (b?.getAttribute("aria-label") || "").trim();
      if (b && (b.getAttribute("name") === "cancel" || /^cancel$/i.test((b.textContent || "").trim()) || /^close$/i.test(label))) {
        for (const c of controllers.values()) c.abortSend();
      }
    }
    const dialog = target.closest(SEL.scheduleDialog);
    if (dialog && scheduleCompose && /schedule send/i.test(dialog.textContent || "")) {
      const item = target.closest(`${SEL.menuItem}, [role="button"], button`);
      const text = (item?.textContent || "").trim();
      if (item && (SEL.scheduleOptionLabel.test(text) || SEL.scheduleSendLabel.test(text))) {
        const inputs = [...dialog.querySelectorAll("input")].map((i) => i.value).join(" ");
        const at = parseScheduledTime(`${text} ${inputs}`, Date.now());
        scheduleCompose.prepareSend(true, at);
      }
    }
    const undo = target.closest(SEL.undoLink) || (target.closest(SEL.toast) && SEL.undoLabel.test((target.textContent || "").trim()) ? target : null);
    if (undo) {
      const last = [...recentSends].reverse().find((s) => Date.now() - s.at < 35e3);
      if (last) {
        recentSends.splice(recentSends.indexOf(last), 1);
        if (last.id) {
          void ask({ t: "cancel", id: last.id });
          messages = messages.filter((m) => m.id !== last.id);
        }
      }
    }
  }
  function onKey(e) {
    if (e.key === "Escape" && document.querySelector(SEL.gmailAlert)) {
      for (const c of controllers.values()) c.abortSend();
      return;
    }
    const compose = controllerFor(e.target);
    if (!compose) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) compose.prepareSend(false, null);
    else if ((e.key === "Enter" || e.key === " ") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const send = findSendButton(compose.el);
      if (send && e.target instanceof Node && send.contains(e.target)) compose.prepareSend(false, null);
    }
  }
  async function loadSettings() {
    const got = await chrome.storage.local.get("settings");
    settings = { ...DEFAULT_SETTINGS, ...got.settings || {} };
  }
  async function main() {
    await loadSettings();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.settings) {
        settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue || {} };
        queueScan();
      }
    });
    document.addEventListener("mousedown", onPointer, true);
    document.addEventListener("click", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    new MutationObserver(queueScan).observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("hashchange", () => {
      queueScan();
      if (Date.now() - messagesAt > 2e3) void refreshMessages(true);
    });
    window.addEventListener("focus", () => void refreshMessages(true));
    setInterval(() => document.visibilityState === "visible" && void refreshMessages(true), 6e4);
    scan();
    void refreshMessages(true);
  }
  void main();
})();
