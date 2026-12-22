// Storage behind one interface. D1Store is the implementation used on Cloudflare (and locally via
// Miniflare's SQLite-backed D1). A different backend (e.g. sharded D1 on a paid plan) implements Store.

import type { Classification, EventKind } from './classify';

export interface Recipient {
  email: string;
  type: 'to' | 'cc' | 'bcc';
}

export interface MessageRow {
  id: string;
  status: string;
  created_at: number;
  sent_at: number | null;
  scheduled_at: number | null;
  subject: string;
  recipients: string;
  recipient_count: number;
  to_self: number;
  track_clicks: number;
  links: string;
  thread_id: string | null;
  sender_ip_hash: string | null;
  untrackable_reason: string | null;
  updated_at: number;
}

export interface EventRow {
  id: number;
  message_id: string;
  kind: EventKind;
  ts: number;
  link_hash: string | null;
  link_url: string | null;
  method: string;
  ip_hash: string | null;
  country: string | null;
  asn: number | null;
  as_org: string | null;
  user_agent: string | null;
  device: string | null;
  classification: Classification;
  reason: string;
  forwarded_suspect: number;
  reclassified_at: number | null;
}

export type NewEvent = Omit<EventRow, 'id' | 'reclassified_at'>;

/** An event with the message fields its classification depends on. */
export interface ReclassifyRow extends EventRow {
  m_status: string;
  m_sent_at: number | null;
  m_scheduled_at: number | null;
  m_sender_ip_hash: string | null;
  m_recipient_count: number;
  m_to_self: number;
}

export interface VerdictUpdate {
  id: number;
  classification: Classification;
  reason: string;
  forwarded: number;
}

export interface MessageSummary extends MessageRow {
  real_opens: number;
  real_clicks: number;
  uncertain: number;
  last_real_at: number | null;
  first_real_at: number | null;
}

export interface SentUpdate {
  status: 'sent' | 'scheduled' | 'untrackable';
  sentAt: number | null;
  scheduledAt: number | null;
  subject: string;
  recipients: Recipient[];
  toSelf: boolean;
  trackClicks: boolean;
  links: { hash: string; url: string }[];
  threadId: string | null;
  senderIpHash: string | null;
  untrackableReason: string | null;
}

export interface Store {
  createMessage(id: string, now: number, senderIpHash: string | null): Promise<void>;
  getMessage(id: string): Promise<MessageRow | null>;
  markSent(id: string, u: SentUpdate, now: number): Promise<boolean>;
  markCancelled(id: string, now: number): Promise<boolean>;
  setThread(id: string, threadId: string, now: number): Promise<boolean>;
  deleteDraft(id: string): Promise<boolean>;
  insertEvent(e: NewEvent): Promise<number>;
  hasRecentDuplicate(messageId: string, kind: EventKind, ipHash: string | null, ua: string, linkHash: string | null, since: number): Promise<boolean>;
  countEventsSince(messageId: string, since: number): Promise<number>;
  recentClicks(messageId: string, since: number): Promise<{ linkHash: string | null; ts: number }[]>;
  /** Places of the REAL opens recorded before `beforeTs`: never scanner, self or uncertain events. */
  priorReal(messageId: string, beforeTs: number): Promise<{ country: string | null; asn: number | null; device: string }[]>;
  selfViewNear(messageId: string, ts: number, windowMs: number): Promise<boolean>;
  recordSelfViews(ids: string[], ts: number): Promise<void>;
  reclassifySelf(ids: string[], from: number, to: number, now: number): Promise<number>;
  reclassifyBurst(messageId: string, from: number, now: number): Promise<number>;
  listMessages(limit: number, before: number | null): Promise<MessageSummary[]>;
  summaries(ids: string[]): Promise<MessageSummary[]>;
  events(messageId: string): Promise<EventRow[]>;
  eventsAfter(afterId: number, settledBefore: number, limit: number): Promise<(EventRow & { subject: string; recipients: string; recipient_count: number })[]>;
  recentActivity(limit: number): Promise<(EventRow & { subject: string; recipients: string; recipient_count: number })[]>;
  purge(eventsBefore: number, draftsBefore: number, selfViewsBefore: number): Promise<{ events: number; messages: number; drafts: number }>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  /** All events of the given messages (all messages when null), ordered by message, time and id. */
  eventsForReclassify(messageIds: string[] | null): Promise<ReclassifyRow[]>;
  selfViewTimes(messageIds: string[] | null): Promise<{ message_id: string; ts: number }[]>;
  updateVerdicts(updates: VerdictUpdate[], now: number): Promise<number>;
}

const SUMMARY_SELECT = `
  SELECT m.*,
    COALESCE(SUM(CASE WHEN e.classification='real' AND e.kind='open' THEN 1 ELSE 0 END),0) AS real_opens,
    COALESCE(SUM(CASE WHEN e.classification='real' AND e.kind='click' THEN 1 ELSE 0 END),0) AS real_clicks,
    COALESCE(SUM(CASE WHEN e.classification IN ('proxy','apple_mpp') THEN 1 ELSE 0 END),0) AS uncertain,
    MAX(CASE WHEN e.classification='real' THEN e.ts END) AS last_real_at,
    MIN(CASE WHEN e.classification='real' THEN e.ts END) AS first_real_at
  FROM messages m LEFT JOIN events e ON e.message_id = m.id`;

export class D1Store implements Store {
  constructor(private db: D1Database) {}

  async createMessage(id: string, now: number, senderIpHash: string | null) {
    await this.db
      .prepare(`INSERT INTO messages (id, status, created_at, sender_ip_hash, updated_at) VALUES (?, 'draft', ?, ?, ?)`)
      .bind(id, now, senderIpHash, now)
      .run();
  }

  async getMessage(id: string) {
    return (await this.db.prepare(`SELECT * FROM messages WHERE id = ?`).bind(id).first<MessageRow>()) ?? null;
  }

  async markSent(id: string, u: SentUpdate, now: number) {
    const r = await this.db
      .prepare(
        `UPDATE messages SET status=?, sent_at=?, scheduled_at=?, subject=?, recipients=?, recipient_count=?, to_self=?,
           track_clicks=?, links=?, thread_id=COALESCE(?, thread_id), sender_ip_hash=COALESCE(?, sender_ip_hash),
           untrackable_reason=?, updated_at=? WHERE id=?`,
      )
      .bind(
        u.status, u.sentAt, u.scheduledAt, u.subject, JSON.stringify(u.recipients), u.recipients.length, u.toSelf ? 1 : 0,
        u.trackClicks ? 1 : 0, JSON.stringify(u.links), u.threadId, u.senderIpHash, u.untrackableReason, now, id,
      )
      .run();
    return (r.meta.changes ?? 0) > 0;
  }

  async markCancelled(id: string, now: number) {
    const r = await this.db
      .prepare(`UPDATE messages SET status='draft', sent_at=NULL, scheduled_at=NULL, updated_at=? WHERE id=?`)
      .bind(now, id)
      .run();
    return (r.meta.changes ?? 0) > 0;
  }

  async setThread(id: string, threadId: string, now: number) {
    const r = await this.db.prepare(`UPDATE messages SET thread_id=?, updated_at=? WHERE id=?`).bind(threadId, now, id).run();
    return (r.meta.changes ?? 0) > 0;
  }

  async deleteDraft(id: string) {
    const r = await this.db.prepare(`DELETE FROM messages WHERE id=? AND status='draft'`).bind(id).run();
    if ((r.meta.changes ?? 0) > 0) {
      await this.db.prepare(`DELETE FROM events WHERE message_id=?`).bind(id).run();
      return true;
    }
    return false;
  }

  async insertEvent(e: NewEvent) {
    const r = await this.db
      .prepare(
        `INSERT INTO events (message_id, kind, ts, link_hash, link_url, method, ip_hash, country, asn, as_org, user_agent, device,
           classification, reason, forwarded_suspect) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        e.message_id, e.kind, e.ts, e.link_hash, e.link_url, e.method, e.ip_hash, e.country, e.asn, e.as_org, e.user_agent, e.device,
        e.classification, e.reason, e.forwarded_suspect,
      )
      .run();
    return Number(r.meta.last_row_id);
  }

  async hasRecentDuplicate(messageId: string, kind: EventKind, ipHash: string | null, ua: string, linkHash: string | null, since: number) {
    const row = await this.db
      .prepare(
        `SELECT 1 AS x FROM events WHERE message_id=? AND kind=? AND ts>=? AND ip_hash IS ? AND user_agent IS ? AND link_hash IS ? LIMIT 1`,
      )
      .bind(messageId, kind, since, ipHash, ua, linkHash)
      .first();
    return !!row;
  }

  async countEventsSince(messageId: string, since: number) {
    const row = await this.db.prepare(`SELECT COUNT(*) AS n FROM events WHERE message_id=? AND ts>=?`).bind(messageId, since).first<{ n: number }>();
    return row?.n ?? 0;
  }

  async recentClicks(messageId: string, since: number) {
    const r = await this.db
      .prepare(`SELECT link_hash AS linkHash, ts FROM events WHERE message_id=? AND kind='click' AND ts>=? ORDER BY ts`)
      .bind(messageId, since)
      .all<{ linkHash: string | null; ts: number }>();
    return r.results;
  }

  async priorReal(messageId: string, beforeTs: number) {
    const r = await this.db
      .prepare(`SELECT DISTINCT country, asn, device FROM events WHERE message_id=? AND kind='open' AND classification='real' AND ts<=? LIMIT 50`)
      .bind(messageId, beforeTs)
      .all<{ country: string | null; asn: number | null; device: string }>();
    return r.results;
  }

  async selfViewNear(messageId: string, ts: number, windowMs: number) {
    const row = await this.db
      .prepare(`SELECT 1 AS x FROM self_views WHERE message_id=? AND ts BETWEEN ? AND ? LIMIT 1`)
      .bind(messageId, ts - windowMs, ts + windowMs)
      .first();
    return !!row;
  }

  async recordSelfViews(ids: string[], ts: number) {
    if (ids.length === 0) return;
    await this.db.batch(ids.map((id) => this.db.prepare(`INSERT INTO self_views (message_id, ts) VALUES (?, ?)`).bind(id, ts)));
  }

  async reclassifySelf(ids: string[], from: number, to: number, now: number) {
    if (ids.length === 0) return 0;
    const res = await this.db.batch(
      ids.map((id) =>
        this.db
          .prepare(
            `UPDATE events SET classification='self', reason='self_view', reclassified_at=?
             WHERE message_id=? AND kind='open' AND ts BETWEEN ? AND ? AND classification IN ('real','proxy')
               AND user_agent LIKE '%GoogleImageProxy%'`,
          )
          .bind(now, id, from, to),
      ),
    );
    return res.reduce((s, r) => s + (r.meta.changes ?? 0), 0);
  }

  async reclassifyBurst(messageId: string, from: number, now: number) {
    const r = await this.db
      .prepare(
        `UPDATE events SET classification='bot', reason='link_burst', reclassified_at=?
         WHERE message_id=? AND kind='click' AND ts>=? AND classification='real'`,
      )
      .bind(now, messageId, from)
      .run();
    return r.meta.changes ?? 0;
  }

  async listMessages(limit: number, before: number | null) {
    const r = await this.db
      .prepare(`${SUMMARY_SELECT} WHERE m.status != 'draft' AND (? IS NULL OR m.created_at < ?) GROUP BY m.id ORDER BY m.created_at DESC LIMIT ?`)
      .bind(before, before, limit)
      .all<MessageSummary>();
    return r.results;
  }

  async summaries(ids: string[]) {
    if (ids.length === 0) return [];
    const ph = ids.map(() => '?').join(',');
    const r = await this.db.prepare(`${SUMMARY_SELECT} WHERE m.id IN (${ph}) GROUP BY m.id`).bind(...ids).all<MessageSummary>();
    return r.results;
  }

  async events(messageId: string) {
    const r = await this.db.prepare(`SELECT * FROM events WHERE message_id=? ORDER BY ts, id`).bind(messageId).all<EventRow>();
    return r.results;
  }

  async eventsAfter(afterId: number, settledBefore: number, limit: number) {
    const r = await this.db
      .prepare(
        `SELECT e.*, m.subject, m.recipients, m.recipient_count FROM events e JOIN messages m ON m.id=e.message_id
         WHERE e.id > ? AND e.ts <= ? ORDER BY e.id LIMIT ?`,
      )
      .bind(afterId, settledBefore, limit)
      .all<EventRow & { subject: string; recipients: string; recipient_count: number }>();
    return r.results;
  }

  async recentActivity(limit: number) {
    const r = await this.db
      .prepare(
        `SELECT e.*, m.subject, m.recipients, m.recipient_count FROM events e JOIN messages m ON m.id=e.message_id
         WHERE e.classification != 'self' ORDER BY e.ts DESC, e.id DESC LIMIT ?`,
      )
      .bind(limit)
      .all<EventRow & { subject: string; recipients: string; recipient_count: number }>();
    return r.results;
  }

  async purge(eventsBefore: number, draftsBefore: number, selfViewsBefore: number) {
    const [ev, msg, drafts] = await this.db.batch([
      this.db.prepare(`DELETE FROM events WHERE ts < ?`).bind(eventsBefore),
      this.db
        .prepare(`DELETE FROM messages WHERE status != 'draft' AND created_at < ? AND NOT EXISTS (SELECT 1 FROM events e WHERE e.message_id = messages.id)`)
        .bind(eventsBefore),
      this.db.prepare(`DELETE FROM messages WHERE status = 'draft' AND updated_at < ?`).bind(draftsBefore),
    ]);
    await this.db.prepare(`DELETE FROM self_views WHERE ts < ?`).bind(selfViewsBefore).run();
    return { events: ev.meta.changes ?? 0, messages: msg.meta.changes ?? 0, drafts: drafts.meta.changes ?? 0 };
  }

  async getMeta(key: string) {
    const row = await this.db.prepare(`SELECT value FROM meta WHERE key=?`).bind(key).first<{ value: string }>();
    return row?.value ?? null;
  }

  async setMeta(key: string, value: string) {
    await this.db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).bind(key, value).run();
  }

  async eventsForReclassify(messageIds: string[] | null) {
    const r = await this.db
      .prepare(
        `SELECT e.*, m.status AS m_status, m.sent_at AS m_sent_at, m.scheduled_at AS m_scheduled_at,
           m.sender_ip_hash AS m_sender_ip_hash, m.recipient_count AS m_recipient_count, m.to_self AS m_to_self
         FROM events e JOIN messages m ON m.id = e.message_id
         WHERE ? IS NULL OR e.message_id IN (SELECT value FROM json_each(?))
         ORDER BY e.message_id, e.ts, e.id`,
      )
      .bind(messageIds ? 1 : null, JSON.stringify(messageIds ?? []))
      .all<ReclassifyRow>();
    return r.results;
  }

  async selfViewTimes(messageIds: string[] | null) {
    const r = await this.db
      .prepare(`SELECT message_id, ts FROM self_views WHERE ? IS NULL OR message_id IN (SELECT value FROM json_each(?))`)
      .bind(messageIds ? 1 : null, JSON.stringify(messageIds ?? []))
      .all<{ message_id: string; ts: number }>();
    return r.results;
  }

  async updateVerdicts(updates: VerdictUpdate[], now: number) {
    let changed = 0;
    // One statement per 500 updates keeps far inside D1's per-invocation query limit and statement size.
    for (let i = 0; i < updates.length; i += 500) {
      const r = await this.db
        .prepare(
          `UPDATE events SET classification = json_extract(j.value, '$.classification'), reason = json_extract(j.value, '$.reason'),
             forwarded_suspect = json_extract(j.value, '$.forwarded'), reclassified_at = ?
           FROM json_each(?) AS j WHERE events.id = json_extract(j.value, '$.id')`,
        )
        .bind(now, JSON.stringify(updates.slice(i, i + 500)))
        .run();
      changed += r.meta.changes ?? 0;
    }
    return changed;
  }
}
