// One controller per open compose (window, inline reply/forward, pop-out). Tracking is decided per
// email; the pixel is placed while composing and checked again synchronously at the moment of Send,
// links are rewritten at Send from tokens prepared while typing. Nothing here ever blocks sending.
import { SEL } from '../gmail/selectors';
import { composeParts, readMyAddress, readRecipients, readSubject, isSelfAddressed } from '../gmail/dom';
import { findPixelIds, insertPixel, removePixels, stripForeignPixels, linksToTrack, rewriteLinks, restoreLinks, type RewriteRecord } from './pixel';
import { pixelUrl } from '../shared/urls';
import type { SentInfo } from '../shared/types';
import { ask } from './bridge';

export interface ComposeEnv {
  trackingBase: () => string;
  hosts: () => string[];
  configured: () => boolean;
  trackByDefault: () => boolean;
  trackClicksByDefault: () => boolean;
  onSent: (id: string | null, info: SentInfo, tracked: boolean) => void;
}

type State = 'off' | 'creating' | 'ready' | 'failed' | 'not_configured' | 'plain';

const RETRY_MS = 20_000;
const SEND_CONFIRM_MS = 15_000;
const SEND_ABORT_CHECK_MS = 4_000;
/** While Gmail asks something, look again this often; once it stops asking, allow this long for the compose to close. */
const DIALOG_POLL_MS = 500;
const AFTER_DIALOG_MS = 1_500;

/** A visible Gmail confirm or alert outside this compose, e.g. "Send this message without a subject?". */
function gmailAsking(compose: HTMLElement): boolean {
  for (const d of compose.ownerDocument.querySelectorAll<HTMLElement>(SEL.gmailAlert)) {
    if (compose.contains(d) || d.contains(compose)) continue;
    // getClientRects, not offsetParent: Gmail dialogs are position:fixed, which has no offsetParent.
    // Also rule out dialogs Gmail keeps in the page but hides.
    if (d.getClientRects().length === 0) continue;
    const cs = getComputedStyle(d);
    if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
    return true;
  }
  return false;
}

export class ComposeController {
  id: string | null = null;
  tracking: boolean;
  clicks: boolean;
  state: State = 'off';
  private createdHere = false;
  private tokens = new Map<string, string>(); // original href -> click URL
  private sealing = false;
  private rewrite: RewriteRecord | null = null;
  prepared: { at: number; info: SentInfo } | null = null;
  private ui: HTMLElement | null = null;
  private retryTimer: number | undefined;
  private sealTimer: number | undefined;
  private abortTimer: number | undefined;
  private bodyObserver: MutationObserver | null = null;
  private lastError = '';
  private lastErrorKind = '';

  constructor(public el: HTMLElement, private env: ComposeEnv) {
    const body = composeParts(el).body;
    const existing = body ? findPixelIds(body, env.hosts()) : [];
    // A draft reopened later, or the compose that Undo brings back, already carries its pixel.
    if (existing.length) {
      this.id = existing[0];
      this.tracking = true;
      this.state = 'ready';
    } else {
      this.tracking = env.trackByDefault();
    }
    this.clicks = env.trackClicksByDefault();
    this.mountUi();
    if (this.tracking && !this.id) void this.ensureId();
    if (body) {
      this.bodyObserver = new MutationObserver(() => this.scheduleSeal());
      this.bodyObserver.observe(body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href'] });
      this.scheduleSeal();
    }
    this.render();
  }

  get body(): HTMLElement | null {
    return composeParts(this.el).body;
  }

  isPlainText(): boolean {
    const own = [...this.el.querySelectorAll(SEL.plainTextMenuItem)];
    const all = own.length ? own : [...document.querySelectorAll(SEL.plainTextMenuItem)];
    const item = all.find((m) => SEL.plainTextLabel.test(m.textContent || ''));
    return item?.getAttribute('aria-checked') === 'true';
  }

  private async ensureId(): Promise<void> {
    if (this.id || this.state === 'creating') return;
    if (!this.env.configured()) {
      this.state = 'not_configured';
      this.render();
      return;
    }
    this.state = 'creating';
    this.render();
    const r = await ask<{ id: string }>({ t: 'create' });
    if (!this.tracking) {
      // switched off while the request was in flight
      if (r.ok) void ask({ t: 'deleteDraft', id: r.id });
      this.state = 'off';
      this.render();
      return;
    }
    if (r.ok) {
      this.id = r.id;
      this.createdHere = true;
      this.state = 'ready';
      this.placePixel();
      this.scheduleSeal();
    } else {
      this.state = r.error === 'not_configured' ? 'not_configured' : 'failed';
      this.lastError = r.message;
      this.lastErrorKind = r.error;
      clearTimeout(this.retryTimer);
      if (this.el.isConnected) this.retryTimer = window.setTimeout(() => this.tracking && !this.id && void this.ensureId(), RETRY_MS);
    }
    this.render();
  }

  private placePixel(): void {
    const body = this.body;
    if (!body || !this.id || !this.tracking) return;
    insertPixel(body, pixelUrl(this.env.trackingBase(), this.id));
  }

  setTracking(on: boolean): void {
    this.tracking = on;
    const body = this.body;
    if (!on) {
      if (body) removePixels(body, this.env.hosts());
      if (this.rewrite) restoreLinks(this.rewrite);
      this.rewrite = null;
      if (this.id) void ask({ t: 'deleteDraft', id: this.id }); // the Worker only deletes unsent drafts
      this.id = null;
      this.createdHere = false;
      this.state = 'off';
      clearTimeout(this.retryTimer);
    } else {
      void this.ensureId();
    }
    this.render();
  }

  setClicks(on: boolean): void {
    this.clicks = on;
    if (!on && this.rewrite) {
      restoreLinks(this.rewrite);
      this.rewrite = null;
    }
    if (on) this.scheduleSeal();
    this.render();
  }

  private scheduleSeal(): void {
    if (!this.clicks || !this.id) return;
    clearTimeout(this.sealTimer);
    this.sealTimer = window.setTimeout(() => void this.seal(), 600);
  }

  /** Get click tokens for links while I type, so Send never waits on the network. */
  async seal(): Promise<void> {
    const body = this.body;
    if (!body || !this.id || !this.clicks || this.sealing) return;
    const urls = linksToTrack(body, this.env.hosts()).filter((u) => !this.tokens.has(u));
    if (!urls.length) return;
    this.sealing = true;
    const r = await ask<{ links: { url: string; clickUrl: string }[] }>({ t: 'seal', id: this.id, urls });
    this.sealing = false;
    if (r.ok) for (const l of r.links) this.tokens.set(l.url, l.clickUrl);
    this.render();
  }

  /** Called synchronously when I press Send (click, Ctrl+Enter) or pick a schedule time. */
  prepareSend(scheduled: boolean, scheduledAt: number | null): void {
    const body = this.body;
    if (!body) return;
    const hosts = this.env.hosts();
    const plain = this.isPlainText();
    // Never re-send an older tracking pixel quoted from a previous email (forward / reply).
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
        toSelf: mine ? isSelfAddressed(recipients, [mine]) : false,
      },
    };
    clearTimeout(this.abortTimer);
    // If the compose is still open a few seconds later, Gmail refused to send (e.g. no recipient):
    // put the links back as I wrote them.
    let asked = false;
    const check = () => {
      // Gmail is asking something first (e.g. "Send without a subject?"): wait for the answer.
      if (this.prepared && gmailAsking(this.el)) {
        asked = true;
        this.prepared.at = Date.now();
        this.abortTimer = window.setTimeout(check, DIALOG_POLL_MS);
        return;
      }
      if (asked) {
        // Answered: if it was OK, Gmail closes the compose now; otherwise the send was refused.
        asked = false;
        this.abortTimer = window.setTimeout(check, AFTER_DIALOG_MS);
        return;
      }
      if (this.el.isConnected && this.el.offsetParent !== null) this.abortSend();
    };
    this.abortTimer = window.setTimeout(check, SEND_ABORT_CHECK_MS);
  }

  /** Gmail did not send (refused, or I cancelled its question): put the links back as I wrote them. */
  abortSend(): void {
    clearTimeout(this.abortTimer);
    if (!this.prepared) return;
    this.prepared = null;
    if (this.rewrite) restoreLinks(this.rewrite);
    this.rewrite = null;
  }

  /** The compose left the page. Sent if Send was pressed just before; otherwise closed or discarded. */
  closed(): void {
    clearTimeout(this.retryTimer);
    clearTimeout(this.sealTimer);
    clearTimeout(this.abortTimer);
    this.bodyObserver?.disconnect();
    if (!this.prepared || Date.now() - this.prepared.at > SEND_CONFIRM_MS) return;
    const info = this.prepared.info;
    this.prepared = null;
    const tracked = this.tracking && !!this.id;
    this.env.onSent(tracked || info.plainText ? this.id : null, info, tracked);
    if (tracked && this.id) void ask({ t: 'sent', id: this.id, info });
    else if (this.tracking) {
      void ask({ t: 'note', kind: 'skipped', subject: info.subject, detail: this.lastError || 'Tracking was not ready when you pressed Send.' });
    }
    if (tracked && info.plainText) void ask({ t: 'note', kind: 'untrackable', subject: info.subject, detail: 'Plain-text mode cannot carry a tracking image.' });
    if (tracked && this.rewrite?.missing.length) {
      void ask({ t: 'note', kind: 'links_skipped', subject: info.subject, detail: `${this.rewrite.missing.length} link(s) were sent untracked (token not ready).` });
    }
  }

  // ---------- the small toggle next to Send ----------

  private mountUi(): void {
    const host = document.createElement('div');
    host.className = 'mt-compose-ui';
    host.setAttribute('data-mail-tracker-ui', '');
    host.style.cssText = 'display:inline-flex;align-items:center;margin-left:8px;vertical-align:middle;';
    const root = host.attachShadow({ mode: 'open' });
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
    const trackBtn = root.querySelector('button.track') as HTMLButtonElement;
    const linksBtn = root.querySelector('button.links') as HTMLButtonElement;
    for (const b of [trackBtn, linksBtn]) {
      // Gmail listens for mouse events on the compose; keep ours to ourselves.
      for (const ev of ['mousedown', 'mouseup', 'keydown']) b.addEventListener(ev, (e) => e.stopPropagation());
    }
    trackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.state === 'not_configured') {
        void ask({ t: 'openOptions' });
        return;
      }
      this.setTracking(!this.tracking);
    });
    linksBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setClicks(!this.clicks);
    });
    this.ui = host;
    this.attachUi();
  }

  attachUi(): void {
    if (!this.ui || this.ui.isConnected) return;
    const { sendButton, toolbarRow } = composeParts(this.el);
    const cell = sendButton?.closest('td');
    if (cell && toolbarRow?.contains(cell)) {
      const td = document.createElement('td');
      td.setAttribute('data-mail-tracker-ui', '');
      td.appendChild(this.ui);
      cell.after(td);
    } else if (sendButton?.parentElement) {
      sendButton.parentElement.after(this.ui);
    }
  }

  render(): void {
    if (!this.ui) return;
    this.attachUi();
    const root = this.ui.shadowRoot!;
    const t = root.querySelector('button.track') as HTMLButtonElement;
    const l = root.querySelector('button.links') as HTMLButtonElement;
    const plain = this.isPlainText();
    t.className = 'track';
    let label: string;
    let title: string;
    if (!this.tracking) {
      label = 'Not tracked';
      title = 'Tracking is off for this email. Click to track it.';
    } else if (plain) {
      label = 'Plain text: can’t track';
      title = 'Plain-text emails cannot carry a tracking image. Switch off plain-text mode in More options to track.';
      t.classList.add('warn');
    } else if (this.state === 'ready') {
      label = 'Tracked';
      title = 'This email is tracked. Click to stop tracking it.';
      t.classList.add('on');
    } else if (this.state === 'creating') {
      label = 'Tracking…';
      title = 'Getting a tracking id from your Worker.';
      t.classList.add('on');
    } else if (this.state === 'not_configured') {
      label = 'Set up tracking';
      title = 'Open the extension settings to enter your Worker address and password.';
      t.classList.add('warn');
    } else {
      label = this.lastErrorKind === 'auth'
        ? /too many/i.test(this.lastError) ? 'Not tracked: too many wrong passwords' : 'Not tracked: wrong password'
        : 'Not tracked: Worker unreachable';
      title = `${this.lastError || 'The Worker did not answer.'} The email will still send normally. Retrying every 20 s.`;
      t.classList.add('warn');
    }
    t.innerHTML = '';
    const ck = document.createElement('span');
    ck.className = 'ck';
    ck.textContent = '✓✓';
    t.append(ck, document.createTextNode(label));
    t.title = title;
    t.setAttribute('aria-pressed', String(this.tracking));
    t.setAttribute('aria-label', `Mail tracking: ${label}`);
    l.hidden = !this.tracking || plain || this.state === 'not_configured';
    l.className = 'links' + (this.clicks ? ' on' : '');
    l.textContent = this.clicks ? 'Links tracked' : 'Links not tracked';
    l.title = this.clicks ? 'Clicks on links in this email are tracked. Click to stop.' : 'Click to also track clicks on links in this email.';
    l.setAttribute('aria-pressed', String(this.clicks));
  }

  dispose(): void {
    this.ui?.closest('td[data-mail-tracker-ui]')?.remove();
    this.ui?.remove();
  }
}
