// Pure event classification. No I/O: everything it needs is passed in, so every rule is unit-testable
// with recorded request headers. Rule order matters; see the numbered steps below.

import type { Config } from './config';
import {
  AMAZON_ASNS, AMAZON_ORG, APPLE_ASNS, APPLE_MPP_BARE_UA, APPLE_ORG, BOT_UA, DATACENTER_ASNS, DATACENTER_ORG,
  GOOGLE_ASNS, GOOGLE_IMAGE_PROXY_UA, GOOGLE_ORG, MICROSOFT_ASNS, MICROSOFT_ORG, SECURITY_VENDOR_ORG,
  YAHOO_PROXY_CIDRS, YAHOO_PROXY_UA, ipInAny,
} from './fingerprints';

export type Classification = 'real' | 'self' | 'bot' | 'proxy' | 'apple_mpp';
export type EventKind = 'open' | 'click';

export interface HitInfo {
  kind: EventKind;
  ts: number;
  method: string;
  userAgent: string;
  ip: string | null;
  ipHash: string | null;
  country: string | null;
  asn: number | null;
  asOrg: string | null;
  linkHash?: string | null;
}

export interface MessageInfo {
  status: string; // draft | sent | scheduled | untrackable
  sentAt: number | null;
  scheduledAt: number | null;
  senderIpHash: string | null;
  recipientCount: number;
  /** sent only to my own address(es): any open or click is mine */
  toSelf?: boolean;
}

export interface ClassifyContext {
  /** a self-view signal from my extension exists within the self window of this hit */
  selfViewNear: boolean;
  /** recent clicks on this message (any IP), newest last */
  recentClicks: { linkHash: string | null; ts: number }[];
  /** earlier REAL opens of this message (never scanner, self or uncertain events): used for "possibly forwarded" */
  priorReal: { country: string | null; asn: number | null; device: string }[];
}

export interface Verdict {
  classification: Classification;
  reason: string;
  forwardedSuspect: boolean;
}

export function deliveryTime(m: MessageInfo): number | null {
  if (m.status === 'scheduled') return m.scheduledAt;
  return m.sentAt;
}

/** A short, human label for the client that made the request. */
export function deviceLabel(ua: string, asOrg?: string | null): string {
  const u = ua || '';
  if (!u) return 'Unknown client';
  if (GOOGLE_IMAGE_PROXY_UA.test(u)) return 'Gmail (Google image proxy)';
  if (YAHOO_PROXY_UA.test(u)) return 'Yahoo Mail (proxy)';
  if (APPLE_MPP_BARE_UA.test(u.trim())) return 'Apple Mail (privacy proxy)';
  if (/ms-office|Microsoft Outlook|Outlook-/i.test(u)) return /iPhone|iOS/i.test(u) ? 'Outlook (iOS)' : /Android/i.test(u) ? 'Outlook (Android)' : 'Outlook (desktop)';
  if (/Thunderbird/i.test(u)) return 'Thunderbird';
  let os = '';
  if (/iPhone/i.test(u)) os = 'iPhone';
  else if (/iPad/i.test(u)) os = 'iPad';
  else if (/Android/i.test(u)) os = 'Android';
  else if (/Windows/i.test(u)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(u)) os = 'Mac';
  else if (/Linux|X11/i.test(u)) os = 'Linux';
  let app = '';
  if (/Edg\//.test(u)) app = 'Edge';
  else if (/OPR\//.test(u)) app = 'Opera';
  else if (/Firefox\//.test(u)) app = 'Firefox';
  else if (/Chrome\//.test(u)) app = 'Chrome';
  else if (/Safari\//.test(u)) app = 'Safari';
  else if (/AppleWebKit/.test(u) && (os === 'Mac' || os === 'iPhone' || os === 'iPad')) app = 'Apple Mail';
  const label = [app, os].filter(Boolean).join(' on ');
  if (label) return label;
  if (BOT_UA.test(u)) return 'Automated client';
  return asOrg ? `Other (${asOrg})` : 'Other client';
}

export function classify(hit: HitInfo, msg: MessageInfo, ctx: ClassifyContext, cfg: Config): Verdict {
  const ua = (hit.userAgent || '').trim();
  const org = hit.asOrg || '';
  const asn = hit.asn ?? -1;
  const v = (classification: Classification, reason: string): Verdict => ({ classification, reason, forwardedSuspect: false });

  // 1. Requests that are never a person reading.
  if (hit.method === 'HEAD') return v('bot', 'head_request');
  if (!ua) return v('bot', 'no_user_agent');
  if (BOT_UA.test(ua)) return v('bot', 'bot_user_agent');

  // 2. Me. Draft previews, my own thread views (extension signal), my own IP shortly after sending.
  if (msg.status === 'draft') return v('self', 'before_send');
  // My own view in Gmail (web or app) always reaches the Worker through Google's image proxy, so the
  // signal only covers proxy fetches: a recipient opening in another client at that moment still counts.
  if (ctx.selfViewNear && GOOGLE_IMAGE_PROXY_UA.test(ua)) return v('self', 'self_view');
  if (msg.toSelf) return v('self', 'to_self');
  const sent = deliveryTime(msg);
  if (hit.ipHash && msg.senderIpHash && hit.ipHash === msg.senderIpHash) {
    if (sent === null || hit.ts - sent <= cfg.senderIpWindowMs) return v('self', 'sender_ip_window');
  }
  if (sent !== null && hit.ts < sent) return v('self', 'before_send');

  // 2b. Opens (image fetches) that arrive within moments of sending: mail servers, gateways and prefetchers
  //     fetch images then, and network or user agent cannot reliably tell them from a person. Uncertain,
  //     whatever the network, user agent or proxy signature. Never real, so never "possibly forwarded".
  //     Clicks, bots and self are decided before or after, as always.
  if (hit.kind === 'open' && sent !== null && hit.ts - sent < cfg.openScanWindowMs) return v('proxy', 'arrived_within_moments');

  // 3. Security scanners, and cloud or hosting networks unless the request is a genuine mail-client proxy
  //    fetch. Not based on time since sending: a scanner can come back at any time.
  if (SECURITY_VENDOR_ORG.test(org)) return v('bot', 'security_vendor_network');
  const net = cloudNetwork(asn, org);
  // Outlook.com loads images through Microsoft's own proxy, which has no published signature: an image fetch
  // from Microsoft's network may be a reader or a Safe Links / Defender scan, so it is uncertain, never real.
  if (net === 'microsoft' && hit.kind === 'open') return v('proxy', 'microsoft_network_fetch');
  if (net && !genuineProxyFetch(hit.kind, ua, net)) return v('bot', NETWORK_REASON[net]);

  // 4. Link scanners: several different links within seconds, or a click within seconds of delivery.
  if (hit.kind === 'click') {
    const burst = ctx.recentClicks.filter((c) => hit.ts - c.ts <= cfg.burstWindowMs && c.linkHash !== hit.linkHash);
    if (burst.length > 0) return v('bot', 'link_burst');
    if (sent !== null && hit.ts - sent <= cfg.scannerWindowMs) return v('bot', 'clicked_within_seconds_of_delivery');
  }

  // 5. Apple Mail Privacy Protection: bare "Mozilla/5.0", or Apple's network with a non-browser UA.
  if (APPLE_MPP_BARE_UA.test(ua)) return v('apple_mpp', 'bare_mozilla_user_agent');
  if ((APPLE_ASNS.has(asn) || APPLE_ORG.test(org)) && !/Mozilla\/5\.0 \(/.test(ua)) return v('apple_mpp', 'apple_network');

  // 6. Mailbox-provider image proxies.
  if (hit.kind === 'open' && GOOGLE_IMAGE_PROXY_UA.test(ua)) {
    if (sent !== null && hit.ts - sent <= cfg.prefetchWindowMs) return v('proxy', 'gmail_proxy_at_delivery');
    return withForwarding(v('real', 'gmail_proxy_open'), hit, ctx, msg);
  }
  if (hit.kind === 'open' && (YAHOO_PROXY_UA.test(ua) || (ipInAny(hit.ip, YAHOO_PROXY_CIDRS) && !/Mozilla\/5\.0 \(/.test(ua)))) {
    return v('proxy', 'yahoo_proxy');
  }

  // 7. Anything left is a person's mail client or browser.
  return withForwarding(v('real', hit.kind === 'click' ? 'click' : 'direct_open'), hit, ctx, msg);
}

export type CloudNetwork = 'google' | 'microsoft' | 'amazon' | 'hosting';

const NETWORK_REASON: Record<CloudNetwork, string> = {
  google: 'google_network_scan',
  microsoft: 'microsoft_network_scan',
  amazon: 'amazon_network_scan',
  hosting: 'datacenter_network',
};

/** The cloud or hosting provider whose network the request came from, if any. */
export function cloudNetwork(asn: number | null, org: string | null): CloudNetwork | null {
  const a = asn ?? -1;
  const o = org || '';
  if (GOOGLE_ASNS.has(a) || GOOGLE_ORG.test(o)) return 'google';
  if (MICROSOFT_ASNS.has(a) || MICROSOFT_ORG.test(o)) return 'microsoft';
  if (AMAZON_ASNS.has(a) || AMAZON_ORG.test(o)) return 'amazon';
  if (DATACENTER_ASNS.has(a) || DATACENTER_ORG.test(o)) return 'hosting';
  return null;
}

/**
 * A mail client's image proxy fetching on a person's behalf, recognised by the signature its provider
 * publishes, and only from that provider's own network. Google documents its image proxy's user agent
 * (developers.google.com "Google user-triggered fetchers"). Microsoft publishes none for Outlook.com's proxy
 * (its image fetches are handled as uncertain in classify), and Amazon and hosting providers run no mail
 * image proxy, so nothing from those networks qualifies.
 */
export function genuineProxyFetch(kind: EventKind, ua: string, net: CloudNetwork): boolean {
  return kind === 'open' && net === 'google' && GOOGLE_IMAGE_PROXY_UA.test(ua);
}

/** True when a real event comes from a place (country + network + device) not seen in the earlier real opens. */
export function isForwardedSuspect(
  hit: { country: string | null; asn: number | null; userAgent: string; asOrg: string | null },
  priorReal: ClassifyContext['priorReal'],
): boolean {
  if (priorReal.length === 0) return false;
  const device = deviceLabel(hit.userAgent, hit.asOrg);
  return !priorReal.some((p) => p.country === hit.country && p.asn === hit.asn && p.device === device);
}

function withForwarding(verdict: Verdict, hit: HitInfo, ctx: ClassifyContext, _msg: MessageInfo): Verdict {
  return isForwardedSuspect(hit, ctx.priorReal) ? { ...verdict, forwardedSuspect: true } : verdict;
}

export const CLASS_LABELS: Record<Classification, string> = {
  real: 'Opened',
  // Same wording as the extension (extension/src/shared/types.ts).
  self: 'You (not counted)',
  bot: 'Scanner or bot (not counted)',
  proxy: 'Mail proxy (uncertain)',
  apple_mpp: 'Apple Mail privacy prefetch (uncertain)',
};

export const REASON_LABELS: Record<string, string> = {
  arrived_within_moments: 'Arrived within moments of sending, likely an automated scan',
  head_request: 'HEAD request (no image download)',
  no_user_agent: 'No user agent',
  bot_user_agent: 'Automated client user agent',
  before_send: 'Before the email was sent (draft preview)',
  self_view: 'You viewed it in Gmail',
  to_self: 'Email to yourself',
  sender_ip_window: 'From your own IP shortly after sending',
  security_vendor_network: 'Email security scanner network',
  // Kept for events stored before 2026-12-19 (reclassified on the first API call after deploying).
  microsoft_link_scan: 'Microsoft Safe Links scan',
  microsoft_network_fetch: 'Microsoft network (Outlook.com image proxy or Safe Links scan)',
  google_network_scan: 'Google network, not Gmail\'s image proxy (scanner)',
  microsoft_network_scan: 'Microsoft network click (Safe Links or Defender scanner)',
  amazon_network_scan: 'Amazon network (scanner)',
  datacenter_network: 'Cloud or hosting network (scanner)',
  link_burst: 'Several links hit within seconds (link scanner)',
  clicked_within_seconds_of_delivery: 'Clicked seconds after delivery (link scanner)',
  bare_mozilla_user_agent: 'Bare "Mozilla/5.0" user agent (Apple privacy prefetch)',
  apple_network: 'Apple network prefetch',
  gmail_proxy_at_delivery: 'Google image proxy fetch at delivery time',
  gmail_proxy_open: 'Opened in Gmail (via Google image proxy)',
  yahoo_proxy: 'Yahoo Mail proxy fetch',
  direct_open: 'Opened in a mail client',
  click: 'Clicked',
};
