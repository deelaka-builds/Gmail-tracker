// ✓ / ✓✓ marks in message lists and inside conversations, the self-view signal, and the history card.
import { SEL } from '../gmail/selectors';
import { findPixelIds } from './pixel';
import { matchRow } from './match';
import { tickNode, renderHistory, HISTORY_CSS, THEME_CSS } from '../ui/render';
import { ask } from './bridge';
import type { MessageSummary } from '../shared/types';
import type { HistoryReply } from '../shared/messages';

const seenMessageEls = new WeakSet<Element>();
const selfSentAt = new Map<string, number>();
const SELF_RESEND_MS = 60_000;

function placeTick(container: Element, before: Node | null, m: MessageSummary, where: 'list' | 'thread'): void {
  const existing = container.querySelector(':scope > .mt-tick-wrap') as HTMLElement | null;
  const state = `${m.id}:${m.status}:${m.real_opens}:${m.real_clicks}:${m.uncertain}`;
  if (existing && existing.dataset.state === state) return;
  existing?.remove();
  const wrap = document.createElement('span');
  wrap.className = 'mt-tick-wrap';
  wrap.dataset.state = state;
  wrap.dataset.mtId = m.id;
  wrap.setAttribute('data-mail-tracker-ui', '');
  wrap.style.cssText = `display:inline-flex;align-items:center;cursor:pointer;margin:${where === 'list' ? '0 6px 0 0' : '0 0 0 8px'};vertical-align:middle;`;
  const root = wrap.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = THEME_CSS + HISTORY_CSS + ':host{all:initial}.mt-tick{font:700 12px/1 Roboto,Arial,sans-serif;cursor:pointer}';
  const btn = document.createElement('span');
  btn.setAttribute('role', 'button');
  btn.tabIndex = 0;
  btn.append(tickNode(m));
  root.append(style, btn);
  const open = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    void showHistory(wrap, m.id);
  };
  // Gmail opens the row on mousedown/click: stop both so the tick only opens the history.
  wrap.addEventListener('mousedown', (e) => e.stopPropagation());
  wrap.addEventListener('click', open);
  wrap.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && open(e));
  container.insertBefore(wrap, before);
}

export interface TickResult {
  unknownIds: string[];
}

export function decorate(doc: Document, messages: MessageSummary[], hosts: string[]): TickResult {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const unknown = new Set<string>();

  // Message lists (Sent, Inbox, search results...)
  for (const row of doc.querySelectorAll(SEL.listRow)) {
    const m = matchRow(row, messages);
    const subj = row.querySelector(SEL.rowSubject);
    if (!m || !subj?.parentElement) {
      row.querySelector('.mt-tick-wrap')?.remove();
      continue;
    }
    placeTick(subj.parentElement, subj, m, 'list');
  }

  // Conversation view: find my pixel in each displayed message.
  const legacyThread = doc.querySelector(SEL.threadHeading)?.getAttribute('data-legacy-thread-id') || null;
  const newlySeen: string[] = [];
  for (const msgEl of doc.querySelectorAll(SEL.threadMessage)) {
    const body = msgEl.querySelector<HTMLElement>(SEL.messageBody);
    if (!body) continue;
    // Every pixel of mine in what I'm reading loads now, through Google's proxy, because I'm looking:
    // also those quoted in a reply (Gmail loads images in the hidden quoted part too).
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
    if (legacyThread && m.thread_id !== legacyThread && m.status !== 'draft') {
      m.thread_id = legacyThread;
      void ask({ t: 'thread', id, threadId: legacyThread });
    }
    const date = msgEl.querySelector(SEL.messageDate);
    if (date?.parentElement) placeTick(date.parentElement, date.nextSibling, m, 'thread');
  }

  // I am looking at my own sent message: tell the Worker, so the image fetch this view causes is mine.
  const now = Date.now();
  const toSignal = newlySeen.filter((id) => now - (selfSentAt.get(id) ?? 0) > SELF_RESEND_MS);
  if (toSignal.length) {
    for (const id of toSignal) selfSentAt.set(id, now);
    void ask({ t: 'self', ids: toSignal });
  }
  return { unknownIds: [...unknown] };
}

// ---------- history card ----------

let openCard: HTMLElement | null = null;

function closeCard() {
  openCard?.remove();
  openCard = null;
  document.removeEventListener('mousedown', outside, true);
  document.removeEventListener('keydown', onEsc, true);
}
function outside(e: Event) {
  if (openCard && !e.composedPath().includes(openCard)) closeCard();
}
function onEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') closeCard();
}

export async function showHistory(anchor: HTMLElement, id: string): Promise<void> {
  closeCard();
  const host = document.createElement('div');
  host.setAttribute('data-mail-tracker-ui', '');
  host.className = 'mt-history-card';
  const r = anchor.getBoundingClientRect();
  const width = 360;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 16));
  const below = r.bottom + 6;
  host.style.cssText = `position:fixed;z-index:2147483000;left:${left}px;top:${Math.min(below, window.innerHeight - 120)}px;width:${width}px;`;
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${THEME_CSS}${HISTORY_CSS}
  .card{background:var(--bg);color:var(--fg);border-radius:12px;box-shadow:0 4px 8px 3px rgba(0,0,0,.15),0 1px 3px rgba(0,0,0,.3);padding:16px;max-height:${Math.max(200, window.innerHeight - below - 16)}px;overflow:auto;box-sizing:border-box}
  .x{all:unset;float:right;cursor:pointer;color:var(--muted);font:20px/1 Arial;padding:0 2px}
  .loading,.err{color:var(--muted);font:14px Roboto,Arial,sans-serif}
  .err{color:var(--warn)}
  </style><div class="card" role="dialog" aria-label="Tracking history"><button class="x" aria-label="Close">×</button><div class="loading">Loading history…</div></div>`;
  root.querySelector('.x')!.addEventListener('click', closeCard);
  document.body.appendChild(host);
  openCard = host;
  document.addEventListener('mousedown', outside, true);
  document.addEventListener('keydown', onEsc, true);
  const res = (await ask({ t: 'history', id })) as HistoryReply;
  if (openCard !== host) return;
  const card = root.querySelector('.card')!;
  card.querySelector('.loading')?.remove();
  if (!res.ok) {
    const p = document.createElement('div');
    p.className = 'err';
    p.textContent = `Could not load the history: ${res.message}`;
    card.append(p);
    return;
  }
  const view = renderHistory(res.message, res.events, { dashboardUrl: res.dashboardUrl });
  const more = document.createElement('a');
  more.href = '#';
  more.textContent = 'Full history';
  more.style.marginLeft = '16px';
  more.addEventListener('click', (e) => {
    e.preventDefault();
    void ask({ t: 'openHistory', id });
  });
  view.querySelector('.mt-h-foot')?.append(more);
  card.append(view);
}
