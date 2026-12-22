// Shapes shared by the background worker, content script and pages. They mirror the Worker API.

export type RecipientType = 'to' | 'cc' | 'bcc';
export interface Recipient {
  email: string;
  type: RecipientType;
}

export type Classification = 'real' | 'self' | 'bot' | 'proxy' | 'apple_mpp';

export interface MessageSummary {
  id: string;
  status: 'draft' | 'sent' | 'scheduled' | 'untrackable' | string;
  created_at: number;
  sent_at: number | null;
  scheduled_at: number | null;
  subject: string;
  recipients: Recipient[];
  recipient_count: number;
  to_self: number;
  track_clicks: number;
  links: { hash: string; url: string }[];
  thread_id: string | null;
  untrackable_reason: string | null;
  real_opens: number;
  real_clicks: number;
  uncertain: number;
  last_real_at: number | null;
  first_real_at: number | null;
}

export interface TrackEvent {
  id: number;
  message_id: string;
  kind: 'open' | 'click';
  ts: number;
  link_url: string | null;
  country: string | null;
  as_org: string | null;
  device: string | null;
  user_agent: string | null;
  classification: Classification;
  reason: string;
  forwarded_suspect: number;
  subject?: string;
  recipients?: Recipient[];
  recipient_count?: number;
}

export interface SentInfo {
  subject: string;
  recipients: Recipient[];
  sentAt: number;
  scheduled: boolean;
  scheduledAt: number | null;
  plainText: boolean;
  trackClicks: boolean;
  links: string[];
  threadId: string | null;
  toSelf: boolean;
}

export type Tick = 'sent' | 'scheduled' | 'uncertain' | 'real' | 'untrackable' | 'skipped';

export function tickState(s: Pick<MessageSummary, 'status' | 'real_opens' | 'real_clicks' | 'uncertain'>): Tick {
  if (s.status === 'untrackable') return 'untrackable';
  if (s.real_opens > 0 || s.real_clicks > 0) return 'real';
  if (s.uncertain > 0) return 'uncertain';
  if (s.status === 'scheduled') return 'scheduled';
  return 'sent';
}

export const CLASS_LABELS: Record<Classification, string> = {
  real: 'Opened',
  self: 'You (not counted)',
  bot: 'Scanner or bot (not counted)',
  proxy: 'Mail proxy (uncertain)',
  apple_mpp: 'Apple Mail privacy prefetch (uncertain)',
};

export function recipientsLabel(recipients: Recipient[]): string {
  if (recipients.length === 0) return '(no recipients)';
  if (recipients.length === 1) return recipients[0].email;
  return `${recipients[0].email} +${recipients.length - 1}`;
}
