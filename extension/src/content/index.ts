// Content script for mail.google.com. Watches Gmail's single-page app for composes, message lists
// and conversations. It never reads message body text for anything but finding its own pixel and
// the links to track, and sends no body text anywhere.
import { SEL } from '../gmail/selectors';
import { findComposes, findSendButton } from '../gmail/dom';
import { runHealthCheck } from '../gmail/health';
import { ComposeController } from './compose';
import { decorate } from './ticks';
import { parseScheduledTime } from './schedule';
import { ask } from './bridge';
import { DEFAULT_SETTINGS, isConfigured, trackingHosts, type Settings } from '../shared/settings';
import type { MessageSummary, SentInfo } from '../shared/types';
import type { MessagesReply } from '../shared/messages';

let settings: Settings = { ...DEFAULT_SETTINGS };
const controllers = new Map<HTMLElement, ComposeController>();
let messages: MessageSummary[] = [];
let messagesAt = 0;
let lastHealth = '';
const recentSends: { id: string | null; at: number }[] = [];
let scheduleCompose: ComposeController | null = null;

const env = {
  trackingBase: () => settings.trackingBase,
  hosts: () => trackingHosts(settings),
  configured: () => isConfigured(settings),
  trackByDefault: () => settings.trackByDefault,
  trackClicksByDefault: () => settings.trackClicksByDefault,
  onSent: (id: string | null, info: SentInfo, tracked: boolean) => {
    recentSends.push({ id: tracked ? id : null, at: Date.now() });
    while (recentSends.length > 10) recentSends.shift();
    if (tracked && id) {
      // Show ✓ straight away; the Worker confirms on the next refresh.
      messages = messages.filter((m) => m.id !== id);
      messages.push({
        id, status: info.plainText ? 'untrackable' : info.scheduled ? 'scheduled' : 'sent', created_at: info.sentAt, sent_at: info.scheduled ? info.scheduledAt : info.sentAt,
        scheduled_at: info.scheduledAt, subject: info.subject, recipients: info.recipients, recipient_count: info.recipients.length, to_self: info.toSelf ? 1 : 0,
        track_clicks: info.trackClicks ? 1 : 0, links: [], thread_id: null, untrackable_reason: null, real_opens: 0, real_clicks: 0, uncertain: 0, last_real_at: null, first_real_at: null,
      });
      setTimeout(() => void refreshMessages(true), 1500);
    }
  },
};

function controllerFor(node: Node | null): ComposeController | null {
  for (const [el, c] of controllers) if (node && el.contains(node)) return c;
  return null;
}

// ---------- scanning ----------

let scanQueued = false;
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
    if (Date.now() - messagesAt > 60_000) void refreshMessages(false);
  }
  // Self-check on every scan (a few lookups); report only when what was checked or failed changes.
  const result = runHealthCheck(document);
  const key = JSON.stringify([result.checked, result.failures.map((f) => f.name)]);
  if (key !== lastHealth) {
    lastHealth = key;
    void ask({ t: 'health', result, url: location.pathname });
  }
}

let refreshing = false;
async function refreshMessages(fresh: boolean, ids?: string[]) {
  if (refreshing) return;
  refreshing = true;
  const r = (await ask({ t: 'messages', fresh, ids })) as MessagesReply;
  refreshing = false;
  messagesAt = Date.now();
  if (r.ok) {
    const map = new Map(messages.map((m) => [m.id, m]));
    for (const m of r.messages) map.set(m.id, m);
    messages = [...map.values()];
    decorate(document, messages, trackingHosts(settings));
  }
}

// ---------- send, schedule and undo, caught in the capture phase before Gmail handles them ----------

function onPointer(e: MouseEvent) {
  const target = e.target as Element | null;
  if (!target || !(target instanceof Element)) return;
  if (target.closest('[data-mail-tracker-ui]')) return;

  // Send button
  const compose = controllerFor(target);
  if (compose) {
    // Discarding or closing the compose after Gmail refused the send: not sent.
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
    if (btn && /more send options/i.test(btn.getAttribute('aria-label') || '')) scheduleCompose = compose;
  }

  if (e.type !== 'click') return;

  // "Cancel" in a Gmail question about the send (e.g. "Send without a subject?"): not sent.
  const alertBox = target.closest(SEL.gmailAlert);
  if (alertBox) {
    const b = target.closest('button, [role="button"]');
    const label = (b?.getAttribute('aria-label') || '').trim();
    if (b && (b.getAttribute('name') === 'cancel' || /^cancel$/i.test((b.textContent || '').trim()) || /^close$/i.test(label))) {
      for (const c of controllers.values()) c.abortSend();
    }
  }

  // Schedule send: a time option, or the confirm button after "Pick date & time".
  const dialog = target.closest(SEL.scheduleDialog);
  if (dialog && scheduleCompose && /schedule send/i.test(dialog.textContent || '')) {
    const item = target.closest(`${SEL.menuItem}, [role="button"], button`);
    const text = (item?.textContent || '').trim();
    if (item && (SEL.scheduleOptionLabel.test(text) || SEL.scheduleSendLabel.test(text))) {
      const inputs = [...dialog.querySelectorAll('input')].map((i) => i.value).join(' ');
      const at = parseScheduledTime(`${text} ${inputs}`, Date.now());
      scheduleCompose.prepareSend(true, at);
    }
  }

  // Undo in the "Message sent" toast: the email goes back to being a draft.
  const undo = target.closest(SEL.undoLink) || (target.closest(SEL.toast) && SEL.undoLabel.test((target.textContent || '').trim()) ? target : null);
  if (undo) {
    const last = [...recentSends].reverse().find((s) => Date.now() - s.at < 35_000);
    if (last) {
      recentSends.splice(recentSends.indexOf(last), 1);
      if (last.id) {
        void ask({ t: 'cancel', id: last.id });
        messages = messages.filter((m) => m.id !== last.id);
      }
    }
  }
}

function onKey(e: KeyboardEvent) {
  // Escape while Gmail is asking about a send dismisses the question: not sent.
  if (e.key === 'Escape' && document.querySelector(SEL.gmailAlert)) {
    for (const c of controllers.values()) c.abortSend();
    return;
  }
  const compose = controllerFor(e.target as Node);
  if (!compose) return;
  // Ctrl/Cmd+Enter anywhere in the compose, or Enter/Space on the focused Send button.
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) compose.prepareSend(false, null);
  else if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const send = findSendButton(compose.el);
    if (send && e.target instanceof Node && send.contains(e.target)) compose.prepareSend(false, null);
  }
}

// ---------- start ----------

async function loadSettings() {
  const got = await chrome.storage.local.get('settings');
  settings = { ...DEFAULT_SETTINGS, ...(got.settings || {}) };
}

async function main() {
  await loadSettings();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      queueScan();
    }
  });
  document.addEventListener('mousedown', onPointer, true);
  document.addEventListener('click', onPointer, true);
  document.addEventListener('keydown', onKey, true);
  new MutationObserver(queueScan).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('hashchange', () => {
    queueScan();
    // Moving to another view (e.g. Sent): bring the ticks up to date.
    if (Date.now() - messagesAt > 2_000) void refreshMessages(true);
  });
  window.addEventListener('focus', () => void refreshMessages(true));
  setInterval(() => document.visibilityState === 'visible' && void refreshMessages(true), 60_000);
  scan();
  void refreshMessages(true);
}

void main();
