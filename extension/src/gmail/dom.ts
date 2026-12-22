// Reading Gmail's page. Uses only the selectors in selectors.ts.
import { SEL, ACCOUNT_IN_TITLE } from './selectors';
import type { Recipient, RecipientType } from '../shared/types';

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

/** Every open compose (window, inline reply/forward, pop-out), found from its body editor outwards. */
export function findComposes(root: ParentNode): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const body of root.querySelectorAll<HTMLElement>(SEL.composeBody)) {
    let c: HTMLElement | null = null;
    for (const sel of SEL.composeRoots) {
      c = body.closest<HTMLElement>(sel);
      if (c) break;
    }
    // Only a real compose: other dialogs with a text box (labels, chat) have no Send button or subject.
    if (c && !out.includes(c) && (findSendButton(c) || c.querySelector(SEL.subject))) out.push(c);
  }
  return out;
}

export interface ComposeParts {
  body: HTMLElement | null;
  subject: HTMLInputElement | null;
  sendButton: HTMLElement | null;
  toolbarRow: HTMLElement | null;
  draftId: string | null;
}

export function findSendButton(compose: ParentNode): HTMLElement | null {
  for (const b of compose.querySelectorAll<HTMLElement>(SEL.sendButton)) {
    const label = b.getAttribute('aria-label') || b.getAttribute('data-tooltip') || b.textContent || '';
    if (SEL.sendButtonLabel.test(label.trim())) return b;
  }
  return null;
}

export function composeParts(compose: HTMLElement): ComposeParts {
  const send = findSendButton(compose);
  return {
    body: compose.querySelector<HTMLElement>(SEL.composeBody),
    subject: compose.querySelector<HTMLInputElement>(SEL.subject),
    sendButton: send,
    toolbarRow: (send?.closest<HTMLElement>(SEL.sendToolbarRow) ?? compose.querySelector<HTMLElement>(SEL.sendToolbarRow)) || null,
    draftId: compose.querySelector<HTMLInputElement>(SEL.draftId)?.value || null,
  };
}

function cleanEmail(v: string | null | undefined): string | null {
  const e = (v || '').trim().replace(/^.*<([^>]+)>.*$/, '$1').toLowerCase();
  return EMAIL_RE.test(e) ? e : null;
}

export function readRecipients(compose: ParentNode): Recipient[] {
  const out: Recipient[] = [];
  const add = (email: string | null, type: RecipientType) => {
    if (email && !out.some((r) => r.email === email)) out.push({ email, type });
  };
  for (const type of ['to', 'cc', 'bcc'] as const) {
    for (const el of compose.querySelectorAll<HTMLElement>(SEL.recipientChipsByField(type))) add(cleanEmail(el.getAttribute('data-hovercard-id') || el.getAttribute('email')), type);
    for (const el of compose.querySelectorAll<HTMLInputElement>(SEL.recipientHiddenByField(type))) for (const part of el.value.split(',')) add(cleanEmail(part), type);
    for (const el of compose.querySelectorAll<HTMLInputElement>(SEL.recipientInputByField(type))) for (const part of (el.value || '').split(/[,;]/)) add(cleanEmail(part), type);
  }
  return out;
}

export function readSubject(compose: ParentNode): string {
  return compose.querySelector<HTMLInputElement>(SEL.subject)?.value?.trim() || '';
}

/** My Gmail address: from the compose "from" field, else Gmail's tab title. */
export function readMyAddress(doc: Document, compose?: ParentNode): string | null {
  const from = cleanEmail((compose ?? doc).querySelector<HTMLInputElement>(SEL.fromInput)?.value);
  if (from) return from;
  const m = doc.title.match(ACCOUNT_IN_TITLE);
  return m ? cleanEmail(m[1]) : null;
}

export function isSelfAddressed(recipients: Recipient[], mine: string[]): boolean {
  if (recipients.length === 0) return false;
  const set = new Set(mine.map((m) => m.toLowerCase()));
  return recipients.every((r) => set.has(r.email));
}

export function isInsideQuote(el: Element, body: Element): boolean {
  const q = el.closest(SEL.quoted);
  return !!q && body.contains(q);
}
