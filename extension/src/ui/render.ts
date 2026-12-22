// Shared rendering for the in-Gmail history card, the history page and the popup. Builds DOM nodes
// (never HTML strings from data), so subjects and addresses can't inject markup.
import { CLASS_LABELS, recipientsLabel, tickState, type MessageSummary, type Tick, type TrackEvent } from '../shared/types';

type Child = Node | string | null | undefined | false;
export function h(tag: string, attrs: Record<string, string | boolean | undefined> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

export const TICK_TEXT: Record<Tick, string> = { sent: '✓', scheduled: '◷', uncertain: '✓✓', real: '✓✓', untrackable: '–', skipped: '!' };
export const TICK_TITLE: Record<Tick, string> = {
  sent: 'Sent, not opened yet',
  scheduled: 'Scheduled, not sent yet',
  uncertain: 'Possibly opened (a mail proxy or privacy prefetch, not certain)',
  real: 'Opened',
  untrackable: 'Plain-text email: cannot be tracked',
  skipped: 'Sent without tracking',
};

export function fmtTime(ms: number | null | undefined, withSeconds = false): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: withSeconds ? '2-digit' : undefined });
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtTime(ms);
}

export function tickNode(m: Pick<MessageSummary, 'status' | 'real_opens' | 'real_clicks' | 'uncertain'>): HTMLElement {
  const st = tickState(m);
  const el = h('span', { class: `mt-tick mt-${st}`, title: TICK_TITLE[st], 'aria-label': TICK_TITLE[st], role: 'img' }, TICK_TEXT[st]);
  return el;
}

function who(m: MessageSummary): string {
  if (m.to_self) return 'Yourself';
  return recipientsLabel(m.recipients);
}

export function eventLine(e: TrackEvent, groupSize: number): string {
  const what = e.kind === 'click' ? 'Clicked' : 'Opened';
  if (e.classification !== 'real') return CLASS_LABELS[e.classification] ?? e.classification;
  if (e.forwarded_suspect) return groupSize > 1 ? `${what}: another recipient or forwarded` : `${what}: new place, possibly forwarded`;
  return groupSize > 1 ? `${what} by someone in this group` : what;
}

export function renderHistory(m: MessageSummary, events: TrackEvent[], opts: { dashboardUrl?: string; compact?: boolean } = {}): HTMLElement {
  const st = tickState(m);
  const group = m.recipient_count > 1;
  const head = h(
    'div',
    { class: 'mt-h-head' },
    h('div', { class: 'mt-h-title' }, tickNode(m), h('span', {}, m.subject || '(no subject)')),
    h('div', { class: 'mt-h-sub' }, `To ${who(m)}`, m.sent_at ? ` · sent ${fmtTime(m.sent_at)}` : m.scheduled_at ? ` · scheduled for ${fmtTime(m.scheduled_at)}` : ''),
  );
  const summary = h(
    'div',
    { class: 'mt-h-sum' },
    st === 'untrackable'
      ? 'Sent in plain-text mode, so it cannot be tracked.'
      : `${m.real_opens} open${m.real_opens === 1 ? '' : 's'}` + (m.track_clicks ? ` · ${m.real_clicks} click${m.real_clicks === 1 ? '' : 's'}` : '') + (m.uncertain ? ` · ${m.uncertain} uncertain` : ''),
    group ? h('div', { class: 'mt-h-note' }, `Sent to ${m.recipient_count} people. One email goes to everyone, so an open means someone in this group opened it, not who.`) : null,
  );
  const list = h('ol', { class: 'mt-h-list' });
  const shown = [...events].sort((a, b) => b.ts - a.ts);
  for (const e of shown) {
    const counted = e.classification === 'real';
    list.append(
      h(
        'li',
        { class: counted ? 'real' : 'muted' },
        h('span', { class: 'mt-h-dot', 'aria-hidden': 'true' }, counted ? '●' : '○'),
        h(
          'div',
          {},
          h('div', { class: 'mt-h-what' }, eventLine(e, m.recipient_count)),
          h('div', { class: 'mt-h-meta' }, [fmtTime(e.ts, true), e.device, e.country].filter(Boolean).join(' · ')),
          e.kind === 'click' && e.link_url ? h('div', { class: 'mt-h-link', title: e.link_url }, e.link_url) : null,
        ),
      ),
    );
  }
  const empty = shown.length ? null : h('div', { class: 'mt-h-empty' }, st === 'scheduled' ? 'Not sent yet.' : 'No opens yet.');
  const foot = opts.dashboardUrl ? h('div', { class: 'mt-h-foot' }, h('a', { href: opts.dashboardUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Open in dashboard')) : null;
  return h('div', { class: 'mt-h' }, head, summary, empty, shown.length ? list : null, foot);
}

export const HISTORY_CSS = `
.mt-h{font:14px/1.45 "Google Sans",Roboto,"Segoe UI",Arial,sans-serif;color:var(--fg)}
.mt-h-title{display:flex;gap:8px;align-items:center;font-size:16px;font-weight:500;word-break:break-word}
.mt-h-sub{color:var(--muted);font-size:12px;margin-top:2px;word-break:break-all}
.mt-h-sum{margin:12px 0 8px;font-weight:500}
.mt-h-note{font-weight:400;color:var(--muted);font-size:12px;margin-top:4px}
.mt-h-list{list-style:none;margin:0;padding:0}
.mt-h-list li{display:flex;gap:10px;padding:8px 0;border-top:1px solid var(--line)}
.mt-h-list li.muted .mt-h-what{color:var(--muted)}
.mt-h-dot{color:var(--accent);font-size:10px;line-height:20px}
.mt-h-list li.muted .mt-h-dot{color:var(--muted)}
.mt-h-meta{color:var(--muted);font-size:12px}
.mt-h-link{color:var(--muted);font-size:12px;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mt-h-empty{color:var(--muted);padding:8px 0}
.mt-h-foot{margin-top:8px;padding-top:8px;border-top:1px solid var(--line)}
.mt-h-foot a{color:var(--accent);text-decoration:none;font-weight:500}
.mt-h-foot a:hover{text-decoration:underline}
.mt-tick{font-weight:700;letter-spacing:-2px;font-size:12px;color:var(--muted);white-space:nowrap}
.mt-tick.mt-real{color:var(--accent)}
.mt-tick.mt-uncertain{color:var(--muted)}
`;

export const THEME_CSS = `
:root,:host{--fg:#1f1f1f;--muted:#5e5e5e;--line:#e3e3e3;--bg:#fff;--bg2:#f8fafd;--accent:#0b57d0;--accent-bg:#d3e3fd;--warn:#b3261e;--warn-bg:#fce8e6;--hover:rgba(31,31,31,.06)}
@media (prefers-color-scheme: dark){
:root,:host{--fg:#e3e3e3;--muted:#a8abaf;--line:#444746;--bg:#1f1f1f;--bg2:#282a2c;--accent:#a8c7fa;--accent-bg:#0842a0;--warn:#f2b8b5;--warn-bg:#601410;--hover:rgba(227,227,227,.08)}
}`;
