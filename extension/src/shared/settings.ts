// Extension settings, kept in chrome.storage.local on this computer only.
import { hostOf } from './urls';

export interface Settings {
  workerUrl: string;
  password: string;
  /** Base for pixel and click URLs. Defaults to workerUrl; set it to my own domain later. */
  trackingBase: string;
  /** Hosts used before (e.g. the workers.dev address after moving to my own domain), still recognised. */
  pastTrackingHosts: string[];
  trackByDefault: boolean;
  trackClicksByDefault: boolean;
  notifications: boolean;
  /** Notify for uncertain opens too (proxy / Apple prefetch). Off: only real opens and clicks. */
  notifyUncertain: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  workerUrl: '',
  password: '',
  trackingBase: '',
  pastTrackingHosts: [],
  trackByDefault: true,
  trackClicksByDefault: false,
  notifications: true,
  notifyUncertain: false,
};

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function checkBase(value: string): string | null {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return 'Enter a full address starting with https://';
  }
  if (u.protocol === 'http:' && !LOCAL_HOSTS.has(u.hostname)) return 'Use https:// (http is only allowed for a local Worker on this computer).';
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'Use an https:// address.';
  if (u.pathname !== '/' || u.search || u.hash) return 'Enter only the address, without a path (e.g. https://mail-tracker.you.workers.dev).';
  return null;
}

function origin(value: string): string {
  return new URL(value).origin;
}

export function validateSettings(input: Settings): { settings: Settings; errors: Partial<Record<keyof Settings, string>> } {
  const errors: Partial<Record<keyof Settings, string>> = {};
  const s: Settings = { ...DEFAULT_SETTINGS, ...input, pastTrackingHosts: [...(input.pastTrackingHosts || [])] };
  s.workerUrl = s.workerUrl.trim();
  s.trackingBase = (s.trackingBase || '').trim();
  if (s.workerUrl) {
    const e = checkBase(s.workerUrl);
    if (e) errors.workerUrl = e;
    else s.workerUrl = origin(s.workerUrl);
    if (!s.password) errors.password = 'Enter the password you chose when deploying.';
  }
  if (!s.trackingBase && !errors.workerUrl) s.trackingBase = s.workerUrl;
  else if (s.trackingBase) {
    const e = checkBase(s.trackingBase);
    if (e) errors.trackingBase = e;
    else s.trackingBase = origin(s.trackingBase);
  }
  return { settings: s, errors };
}

/** Apply a change; when the tracking address moves, remember the old host so old emails still match. */
export function applySettingsUpdate(current: Settings, update: Partial<Settings>): Settings {
  const next = validateSettings({ ...current, ...update }).settings;
  const oldHosts = [hostOf(current.trackingBase), hostOf(current.workerUrl)].filter((h): h is string => !!h);
  const past = new Set(next.pastTrackingHosts);
  for (const h of oldHosts) past.add(h);
  const active = hostOf(next.trackingBase);
  if (active) past.delete(active);
  next.pastTrackingHosts = [...past];
  return next;
}

export function trackingHosts(s: Settings): string[] {
  const set = new Set<string>();
  for (const v of [s.trackingBase, s.workerUrl]) {
    const h = v ? hostOf(v) : null;
    if (h) set.add(h);
  }
  for (const h of s.pastTrackingHosts) set.add(h.toLowerCase());
  return [...set];
}

export function isConfigured(s: Settings): boolean {
  return !!(s.workerUrl && s.password && s.trackingBase);
}
