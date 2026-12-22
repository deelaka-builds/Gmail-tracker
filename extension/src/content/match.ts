// Matching rows of Gmail's message lists to my tracked emails. The thread id is exact once known
// (learned when the sent message is seen in a conversation); before that, subject + recipient + time.
import { SEL } from '../gmail/selectors';
import type { MessageSummary } from '../shared/types';

export function normalizeSubject(s: string): string {
  let v = (s || '').trim().replace(/\s+/g, ' ');
  for (;;) {
    const n = v.replace(/^(re|fwd?|aw|wg|tr)\s*:\s*/i, '');
    if (n === v) break;
    v = n;
  }
  return v.toLowerCase();
}

export function parseRowDate(title: string): number | null {
  if (!title) return null;
  const t = title.replace(/^[A-Za-z]{2,9},\s*/, '').replace(/\u202f/g, ' ');
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}

export function rowThreadIds(row: Element): string[] {
  const el = row.querySelector(SEL.rowThreadId);
  if (!el) return [];
  const out: string[] = [];
  const legacy = el.getAttribute('data-legacy-thread-id');
  if (legacy) out.push(legacy);
  const t = el.getAttribute('data-thread-id');
  if (t) out.push(t.replace(/^#/, ''));
  return out;
}

const MATCH_SLACK_MS = 2 * 60_000;

export function matchRow(row: Element, messages: MessageSummary[]): MessageSummary | null {
  const sentOnes = messages.filter((m) => m.status !== 'draft' && (m.sent_at !== null || m.scheduled_at !== null));
  const tids = rowThreadIds(row);
  if (tids.length) {
    const byThread = sentOnes.filter((m) => m.thread_id && tids.includes(m.thread_id));
    if (byThread.length) return byThread.sort((a, b) => (b.sent_at ?? 0) - (a.sent_at ?? 0))[0];
  }
  const subject = normalizeSubject(row.querySelector(SEL.rowSubject)?.textContent || '');
  const emails = [...row.querySelectorAll(SEL.rowRecipients)].map((e) => (e.getAttribute('email') || '').toLowerCase()).filter(Boolean);
  if (!emails.length) return null;
  const when = parseRowDate(row.querySelector(SEL.rowDate)?.getAttribute('title') || '');
  const cands = sentOnes.filter(
    (m) => normalizeSubject(m.subject || '') === subject && m.recipients.some((r) => emails.includes(r.email)),
  );
  if (!cands.length) return null;
  const t = (m: MessageSummary) => m.sent_at ?? m.scheduled_at ?? 0;
  if (when === null) return cands.sort((a, b) => t(b) - t(a))[0];
  const eligible = cands.filter((m) => t(m) <= when + MATCH_SLACK_MS);
  if (!eligible.length) return null;
  return eligible.sort((a, b) => Math.abs(when - t(a)) - Math.abs(when - t(b)))[0];
}
