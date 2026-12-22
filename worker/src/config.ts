// Runtime configuration. Every knob is an environment variable (wrangler.toml [vars] or a secret),
// and PLAN picks the scaling profile: "free" keeps the Worker inside Cloudflare's free plan,
// "paid" lifts the caps. Explicit variables always win over the profile defaults.

export interface Env {
  DB: D1Database;
  DASHBOARD_PASSWORD?: string;
  LINK_KEY?: string; // base64, 32 bytes: AES-GCM key for click tokens
  IP_SALT?: string; // HMAC key for hashing IP addresses
  PLAN?: string;
  RETENTION_DAYS?: string;
  SELF_WINDOW_SECONDS?: string;
  SENDER_IP_WINDOW_MINUTES?: string;
  PREFETCH_WINDOW_SECONDS?: string;
  OPEN_SCAN_WINDOW_SECONDS?: string;
  SCANNER_WINDOW_SECONDS?: string;
  BURST_WINDOW_SECONDS?: string;
  DEDUP_SECONDS?: string;
  SETTLE_SECONDS?: string;
  PIXEL_MODE?: string; // "gif" (valid 1x1 GIF + no-cache headers) | "empty" (zero Content-Length)
  IP_RATE_PER_MINUTE?: string;
  MAX_EVENTS_PER_MESSAGE_PER_HOUR?: string;
  AUTH_FAILS_PER_10_MIN?: string;
  DRAFT_RETENTION_DAYS?: string;
}

/**
 * An open (image fetch) that arrives less than this long after the email's sent time is uncertain: mail
 * servers, security gateways and browsers' prefetchers fetch images within moments of delivery, which no
 * network or user agent rule can reliably tell apart from a person. One named value, used by both profiles.
 */
export const OPEN_SCAN_WINDOW_MS = 120_000;

export type Plan = 'free' | 'paid';
export type PixelMode = 'gif' | 'empty';

export interface Config {
  plan: Plan;
  retentionDays: number;
  draftRetentionDays: number;
  selfWindowMs: number;
  senderIpWindowMs: number;
  prefetchWindowMs: number;
  openScanWindowMs: number;
  scannerWindowMs: number;
  burstWindowMs: number;
  dedupMs: number;
  settleMs: number;
  pixelMode: PixelMode;
  ipRatePerMinute: number;
  maxEventsPerMessagePerHour: number;
  authFailsPer10Min: number;
  pageSize: number;
}

const PROFILES: Record<Plan, Omit<Config, 'plan' | 'pixelMode'>> = {
  free: {
    retentionDays: 365,
    draftRetentionDays: 30,
    selfWindowMs: 20_000,
    senderIpWindowMs: 60 * 60_000,
    prefetchWindowMs: 15_000,
    openScanWindowMs: OPEN_SCAN_WINDOW_MS,
    scannerWindowMs: 10_000,
    burstWindowMs: 5_000,
    dedupMs: 5_000,
    settleMs: 30_000,
    ipRatePerMinute: 60,
    maxEventsPerMessagePerHour: 60,
    authFailsPer10Min: 10,
    pageSize: 100,
  },
  paid: {
    retentionDays: 1825,
    draftRetentionDays: 90,
    selfWindowMs: 20_000,
    senderIpWindowMs: 60 * 60_000,
    prefetchWindowMs: 15_000,
    openScanWindowMs: OPEN_SCAN_WINDOW_MS,
    scannerWindowMs: 10_000,
    burstWindowMs: 5_000,
    dedupMs: 5_000,
    settleMs: 30_000,
    ipRatePerMinute: 600,
    maxEventsPerMessagePerHour: 600,
    authFailsPer10Min: 10,
    pageSize: 500,
  },
};

function num(v: string | undefined, fallback: number): number {
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function loadConfig(env: Env): Config {
  const plan: Plan = env.PLAN === 'paid' ? 'paid' : 'free';
  const p = PROFILES[plan];
  return {
    plan,
    retentionDays: num(env.RETENTION_DAYS, p.retentionDays),
    draftRetentionDays: num(env.DRAFT_RETENTION_DAYS, p.draftRetentionDays),
    selfWindowMs: num(env.SELF_WINDOW_SECONDS, p.selfWindowMs / 1000) * 1000,
    senderIpWindowMs: num(env.SENDER_IP_WINDOW_MINUTES, p.senderIpWindowMs / 60_000) * 60_000,
    prefetchWindowMs: num(env.PREFETCH_WINDOW_SECONDS, p.prefetchWindowMs / 1000) * 1000,
    openScanWindowMs: num(env.OPEN_SCAN_WINDOW_SECONDS, p.openScanWindowMs / 1000) * 1000,
    scannerWindowMs: num(env.SCANNER_WINDOW_SECONDS, p.scannerWindowMs / 1000) * 1000,
    burstWindowMs: num(env.BURST_WINDOW_SECONDS, p.burstWindowMs / 1000) * 1000,
    dedupMs: num(env.DEDUP_SECONDS, p.dedupMs / 1000) * 1000,
    settleMs: num(env.SETTLE_SECONDS, p.settleMs / 1000) * 1000,
    pixelMode: env.PIXEL_MODE === 'empty' ? 'empty' : 'gif',
    ipRatePerMinute: num(env.IP_RATE_PER_MINUTE, p.ipRatePerMinute),
    maxEventsPerMessagePerHour: num(env.MAX_EVENTS_PER_MESSAGE_PER_HOUR, p.maxEventsPerMessagePerHour),
    authFailsPer10Min: num(env.AUTH_FAILS_PER_10_MIN, p.authFailsPer10Min),
    pageSize: p.pageSize,
  };
}
