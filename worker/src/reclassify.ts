// Re-runs the current classification rules over events already stored, so that a rule fix also corrects
// past events. Runs once per rules version (on the first authenticated request or the daily cron after a
// deploy), and for single messages whenever an event is reclassified after the fact (my own view recognised
// late, a link-scanner burst), so that "possibly forwarded" never rests on an event that is no longer real.

import { classify, isForwardedSuspect, type ClassifyContext, type Classification } from './classify';
import type { Config } from './config';
import type { ReclassifyRow, Store, VerdictUpdate } from './store';

/**
 * Bump whenever a rule change should be applied to stored events.
 * 2: cloud networks are scanners (2026-12-19). 3: Microsoft-network image fetches uncertain again (2026-12-19).
 * 4: opens within 120 s of sending are uncertain (2026-12-20).
 */
export const RULES_VERSION = '4';

/**
 * Stored verdicts that rest on evidence the stored row no longer holds are kept as they are:
 * - self: the self-view signals behind it are purged after a day;
 * - link_burst: set on earlier clicks after the fact, when a later click completed the burst;
 * - yahoo_proxy: may rest on the raw IP (Yahoo's published ranges), which is never stored.
 */
function keepStored(row: ReclassifyRow): boolean {
  return row.classification === 'self' || row.reason === 'link_burst' || row.reason === 'yahoo_proxy';
}

/** New verdicts for the given events (ordered by message, time, id). Only changed rows are returned. */
export function reclassifyRows(rows: ReclassifyRow[], selfViews: { message_id: string; ts: number }[], cfg: Config): VerdictUpdate[] {
  const viewsBy = new Map<string, number[]>();
  for (const v of selfViews) (viewsBy.get(v.message_id) ?? viewsBy.set(v.message_id, []).get(v.message_id)!).push(v.ts);
  const updates: VerdictUpdate[] = [];
  let current = '';
  let priorReal: ClassifyContext['priorReal'] = [];
  let clicks: { linkHash: string | null; ts: number }[] = [];
  for (const row of rows) {
    if (row.message_id !== current) {
      current = row.message_id;
      priorReal = [];
      clicks = [];
    }
    const ua = row.user_agent || '';
    const hit = {
      kind: row.kind, ts: row.ts, method: row.method, userAgent: ua, ip: null, ipHash: row.ip_hash,
      country: row.country, asn: row.asn, asOrg: row.as_org, linkHash: row.link_hash,
    };
    let classification: Classification;
    let reason: string;
    if (keepStored(row)) {
      classification = row.classification;
      reason = row.reason;
    } else {
      const views = viewsBy.get(row.message_id) ?? [];
      const verdict = classify(
        hit,
        {
          status: row.m_status, sentAt: row.m_sent_at, scheduledAt: row.m_scheduled_at, senderIpHash: row.m_sender_ip_hash,
          recipientCount: row.m_recipient_count, toSelf: row.m_to_self === 1,
        },
        {
          selfViewNear: views.some((t) => Math.abs(t - row.ts) <= cfg.selfWindowMs),
          recentClicks: row.kind === 'click' ? clicks.filter((c) => row.ts - c.ts <= cfg.burstWindowMs) : [],
          priorReal,
        },
        cfg,
      );
      classification = verdict.classification;
      reason = verdict.reason;
    }
    // "Possibly forwarded" is always recomputed against the earlier real opens as they are now classified.
    const forwarded = classification === 'real' && isForwardedSuspect(hit, priorReal) ? 1 : 0;
    if (classification !== row.classification || reason !== row.reason || forwarded !== row.forwarded_suspect) {
      updates.push({ id: row.id, classification, reason, forwarded });
    }
    if (row.kind === 'click') clicks.push({ linkHash: row.link_hash, ts: row.ts });
    if (row.kind === 'open' && classification === 'real') {
      priorReal = [...priorReal, { country: row.country, asn: row.asn, device: row.device || '' }];
    }
  }
  return updates;
}

/** Reclassifies the events of the given messages (all messages when null). Returns the number changed. */
export async function reclassifyMessages(store: Store, cfg: Config, messageIds: string[] | null, now: number): Promise<number> {
  if (messageIds && messageIds.length === 0) return 0;
  const [rows, views] = await Promise.all([store.eventsForReclassify(messageIds), store.selfViewTimes(messageIds)]);
  const updates = reclassifyRows(rows, views, cfg);
  return updates.length ? store.updateVerdicts(updates, now) : 0;
}

/** Applies the current rules to every stored event once per rules version. */
export async function ensureRulesCurrent(store: Store, cfg: Config, now: number): Promise<void> {
  if ((await store.getMeta('rules_version')) === RULES_VERSION) return;
  const changed = await reclassifyMessages(store, cfg, null, now);
  await store.setMeta('rules_version', RULES_VERSION);
  console.log(`[reclassify] rules version ${RULES_VERSION}: ${changed} stored events changed`);
}
