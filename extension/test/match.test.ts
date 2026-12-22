import { describe, it, expect, beforeEach } from 'vitest';
import { matchRow, normalizeSubject, parseRowDate } from '../src/content/match';
import { parseScheduledTime } from '../src/content/schedule';
import type { MessageSummary } from '../src/shared/types';

function msg(p: Partial<MessageSummary>): MessageSummary {
  return {
    id: 'AbCdEfGhIjKlMnOpQrStU' + (p.id ?? 'a'), status: 'sent', created_at: 0, sent_at: Date.parse('2026-12-18T15:04:00'), scheduled_at: null,
    subject: 'Quarterly numbers', recipients: [{ email: 'alice@example.com', type: 'to' }], recipient_count: 1, to_self: 0, track_clicks: 0, links: [],
    thread_id: null, untrackable_reason: null, real_opens: 0, real_clicks: 0, uncertain: 0, last_real_at: null, first_real_at: null, ...p,
  } as MessageSummary;
}
function row(subject: string, emails: string[], title: string, legacyThread = '17a0000000000001') {
  document.body.innerHTML = `<table><tbody><tr class="zA yO" role="row"><td><div class="yW">${emails.map((e) => `<span email="${e}" name="x">x</span>`).join('')}</div></td>
  <td><div class="xS"><span class="bog"><span data-thread-id="#thread-f:1" data-legacy-thread-id="${legacyThread}">${subject}</span></span></div></td>
  <td class="xW xY"><span title="${title}">3:04 PM</span></td></tr></tbody></table>`;
  return document.querySelector('tr') as HTMLElement;
}

beforeEach(() => { document.body.innerHTML = ''; });

describe('Sent-list rows are matched to tracked emails', () => {
  it('matches by the thread id once it is known', () => {
    const r = row('Totally different', ['zed@example.com'], 'Thu, Dec 18, 2026, 3:04 PM', '17abc');
    expect(matchRow(r, [msg({ id: 'b' }), msg({ id: 'c', thread_id: '17abc' })])?.id).toMatch(/c$/);
  });
  it('matches by subject + recipient + time, picking the closest earlier send', () => {
    const r = row('Quarterly numbers', ['alice@example.com'], 'Thu, Dec 18, 2026, 3:04 PM');
    const older = msg({ id: 'o', sent_at: Date.parse('2026-12-11T09:00:00') });
    const right = msg({ id: 'r', sent_at: Date.parse('2026-12-18T15:04:20') });
    const later = msg({ id: 'l', sent_at: Date.parse('2026-12-19T10:00:00') });
    expect(matchRow(r, [older, right, later])?.id).toMatch(/r$/);
  });
  it('ignores Re:/Fwd: prefixes and case when comparing subjects', () => {
    expect(normalizeSubject('RE: Fwd:  Quarterly Numbers ')).toBe('quarterly numbers');
    const r = row('Quarterly numbers', ['alice@example.com'], 'Thu, Dec 18, 2026, 3:04 PM');
    expect(matchRow(r, [msg({ subject: 'Re: Quarterly numbers' })])).not.toBeNull();
  });
  it('does not match a different recipient or a different subject', () => {
    const r = row('Quarterly numbers', ['bob@example.com'], 'Thu, Dec 18, 2026, 3:04 PM');
    expect(matchRow(r, [msg({})])).toBeNull();
    const r2 = row('Other', ['alice@example.com'], 'Thu, Dec 18, 2026, 3:04 PM');
    expect(matchRow(r2, [msg({})])).toBeNull();
  });
  it('never matches drafts', () => {
    const r = row('Quarterly numbers', ['alice@example.com'], 'Thu, Dec 18, 2026, 3:04 PM');
    expect(matchRow(r, [msg({ status: 'draft', sent_at: null })])).toBeNull();
  });
  it('parses the full date Gmail keeps in the title attribute', () => {
    expect(parseRowDate('Thu, Dec 18, 2026, 3:04 PM')).toBe(Date.parse('2026-12-18T15:04:00'));
    expect(parseRowDate('')).toBeNull();
    expect(parseRowDate('garbage')).toBeNull();
  });
});

describe('scheduled-send time', () => {
  const now = Date.parse('2026-12-19T14:00:00');
  it('reads a Gmail schedule option', () => {
    expect(parseScheduledTime('Tomorrow morning\nDec 20, 8:00 AM', now)).toBe(Date.parse('2026-12-20T08:00:00'));
    expect(parseScheduledTime('Monday morning Dec 21, 8:00 AM', now)).toBe(Date.parse('2026-12-21T08:00:00'));
  });
  it('reads the confirmation toast and rolls over the year', () => {
    expect(parseScheduledTime('Send scheduled for Jan 2, 1:30 PM', now)).toBe(Date.parse('2027-01-02T13:30:00'));
  });
  it('returns null when there is no time in the text', () => {
    expect(parseScheduledTime('Pick date & time', now)).toBeNull();
  });
});
