// Messages between the content script / pages and the background service worker.
import type { MessageSummary, SentInfo, TrackEvent } from './types';
import type { HealthResult } from '../gmail/health';

export type Request =
  | { t: 'create' }
  | { t: 'deleteDraft'; id: string }
  | { t: 'seal'; id: string; urls: string[] }
  | { t: 'sent'; id: string; info: SentInfo }
  | { t: 'cancel'; id: string }
  | { t: 'thread'; id: string; threadId: string }
  | { t: 'self'; ids: string[] }
  | { t: 'messages'; ids?: string[]; fresh?: boolean }
  | { t: 'history'; id: string }
  | { t: 'activity' }
  | { t: 'health'; result: HealthResult; url: string }
  | { t: 'note'; kind: 'skipped' | 'links_skipped' | 'untrackable'; subject: string; detail: string }
  | { t: 'openHistory'; id: string }
  | { t: 'openDashboard' }
  | { t: 'openOptions' }
  | { t: 'pollNow' }
  | { t: 'testConnection' }
  | { t: 'status' }
  | { t: 'seen' };

export type Failure = { ok: false; error: string; message: string };
export type Ok<T> = { ok: true } & T;
export type Reply<T = object> = Ok<T> | Failure;

export interface Warning {
  key: string;
  level: 'error' | 'warn' | 'info';
  text: string;
  at: number;
}

export interface Status {
  configured: boolean;
  warnings: Warning[];
  lastPollAt: number | null;
  unseen: number;
}

export type MessagesReply = Reply<{ messages: MessageSummary[] }>;
export type HistoryReply = Reply<{ message: MessageSummary; events: TrackEvent[]; dashboardUrl: string }>;
export type ActivityReply = Reply<{ events: TrackEvent[] }>;
