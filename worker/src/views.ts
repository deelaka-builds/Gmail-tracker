// Dashboard HTML. Styled after Gmail / Brave menus: system UI font, neutral surfaces,
// one accent colour (Gmail blue #0b57d0, #a8c7fa in dark mode), 4/8 px spacing grid.
// No external fonts or scripts: nothing loads from a third-party server.

import { CLASS_LABELS, REASON_LABELS } from './classify';

export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const STYLE = `
:root{color-scheme:light dark;--bg:#f8fafd;--surface:#fff;--text:#1f1f1f;--muted:#444746;--line:#e1e3e1;--accent:#0b57d0;--accent-bg:#d3e3fd;--hover:#f2f6fc;--chip:#f1f3f4}
@media (prefers-color-scheme:dark){:root{--bg:#1f1f1f;--surface:#2d2e30;--text:#e3e3e3;--muted:#c4c7c5;--line:#444746;--accent:#a8c7fa;--accent-bg:#0842a0;--hover:#37393b;--chip:#3c4043}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/20px "Google Sans Text","Google Sans",Roboto,"Segoe UI",system-ui,-apple-system,Arial,sans-serif;-webkit-font-smoothing:antialiased}
header{display:flex;align-items:center;gap:12px;padding:12px 24px;background:var(--surface);border-bottom:1px solid var(--line)}
header h1{font-size:18px;line-height:24px;font-weight:500;margin:0}
header .sub{color:var(--muted);font-size:13px}
main{max-width:1120px;margin:0 auto;padding:24px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow-x:auto;margin-bottom:24px}
.card h2{font-size:14px;font-weight:500;margin:0;padding:12px 16px;border-bottom:1px solid var(--line)}
.stats{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:24px}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 16px;min-width:160px}
.stat b{display:block;font-size:22px;line-height:28px;font-weight:500}
.stat span{color:var(--muted);font-size:12px}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px 16px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:500;color:var(--muted);font-size:12px}
tr:last-child td{border-bottom:0}
tbody tr:hover{background:var(--hover)}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
.tick{font-weight:700;letter-spacing:-2px;color:var(--muted);white-space:nowrap}
.tick.real{color:var(--accent)}
.muted{color:var(--muted)}
.chip{display:inline-block;padding:0 8px;border-radius:8px;background:var(--chip);font-size:12px;line-height:20px;white-space:nowrap}
.chip.real{background:var(--accent-bg);color:var(--text)}
.empty{padding:24px 16px;color:var(--muted)}
.meta{display:grid;grid-template-columns:160px 1fr;gap:4px 16px;padding:12px 16px}
.meta dt{color:var(--muted)}
.meta dd{margin:0;word-break:break-word}
.note{padding:12px 16px;color:var(--muted);font-size:13px;border-top:1px solid var(--line)}
.logo{color:var(--accent);font-weight:700;letter-spacing:-3px;font-size:18px;padding-right:3px}
time{white-space:nowrap}
td.ua{max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
td.dev{min-width:150px}
td.subj{min-width:200px}
@media (max-width:1000px){td.ua,th.ua,.hide-md{display:none}}
@media (max-width:720px){.hide-sm{display:none}main{padding:12px}}
`;

export type Tick = 'sent' | 'uncertain' | 'real' | 'untrackable' | 'scheduled';

export function tickState(s: { status: string; real_opens: number; real_clicks: number; uncertain: number }): Tick {
  if (s.status === 'untrackable') return 'untrackable';
  if (s.real_opens > 0 || s.real_clicks > 0) return 'real';
  if (s.uncertain > 0) return 'uncertain';
  if (s.status === 'scheduled') return 'scheduled';
  return 'sent';
}

const TICK_HTML: Record<Tick, string> = {
  sent: '<span class="tick" title="Sent, not opened yet">✓</span>',
  scheduled: '<span class="tick" title="Scheduled">◷</span>',
  uncertain: '<span class="tick" title="Possibly opened (proxy or privacy prefetch, uncertain)">✓✓</span>',
  real: '<span class="tick real" title="Opened">✓✓</span>',
  untrackable: '<span class="tick" title="Plain-text email: cannot be tracked">–</span>',
};

const TIME_SCRIPT = (nonce: string) => `<script nonce="${nonce}">
for (const t of document.querySelectorAll('time[datetime]')) {
  const d = new Date(t.getAttribute('datetime'));
  if (!isNaN(d)) t.textContent = d.toLocaleString(undefined, {month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit', second: t.dataset.s ? '2-digit' : undefined});
}
</script>`;

function time(ms: number | null | undefined, seconds = false): string {
  if (!ms) return '<span class="muted">—</span>';
  const iso = new Date(ms).toISOString();
  return `<time datetime="${iso}"${seconds ? ' data-s="1"' : ''}>${esc(iso.replace('T', ' ').slice(0, seconds ? 19 : 16))} UTC</time>`;
}

interface Summary {
  id: string;
  status: string;
  subject: string;
  recipients: { email: string; type: string }[];
  recipient_count: number;
  to_self: number;
  sent_at: number | null;
  created_at: number;
  real_opens: number;
  real_clicks: number;
  uncertain: number;
  last_real_at: number | null;
  track_clicks: number;
  thread_id: string | null;
  untrackable_reason: string | null;
  links: { hash: string; url: string }[];
}

export function recipientsLabel(s: Pick<Summary, 'recipients' | 'recipient_count' | 'to_self'>): string {
  if (s.to_self) return 'Yourself';
  const list = s.recipients || [];
  if (list.length === 0) return '(no recipients)';
  if (list.length === 1) return list[0].email;
  return `${list[0].email} + ${list.length - 1} more (group)`;
}

function page(title: string, body: string, nonce: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}${TIME_SCRIPT(nonce)}</body></html>`;
}

const HEADER = (sub: string) => `<header><span class="logo" aria-hidden="true">✓✓</span><h1>Gmail Tracker</h1><span class="sub">${sub}</span></header>`;

/** Same wording as the extension: real events say what happened, others say what they were. */
function chipLabel(kind: string, cls: string): string {
  if (cls === 'real') return kind === 'click' ? 'Clicked' : 'Opened';
  return CLASS_LABELS[cls as keyof typeof CLASS_LABELS] || cls;
}

export function renderDashboard(
  rows: Summary[],
  activity: { message_id: string; kind: string; ts: number; classification: string; device: string | null; subject: string; country: string | null }[],
  nonce: string,
): string {
  const opened = rows.filter((r) => r.real_opens + r.real_clicks > 0).length;
  const totalOpens = rows.reduce((s, r) => s + r.real_opens, 0);
  const clicks = rows.reduce((s, r) => s + r.real_clicks, 0);
  const tr = rows
    .map(
      (r) => `<tr>
  <td>${TICK_HTML[tickState(r)]}</td>
  <td class="subj"><a href="/dashboard/m/${esc(r.id)}">${esc(r.subject || '(no subject)')}</a></td>
  <td>${esc(recipientsLabel(r))}</td>
  <td class="hide-sm">${time(r.sent_at)}</td>
  <td>${r.real_opens}${r.uncertain ? ` <span class="muted">(+${r.uncertain} uncertain)</span>` : ''}</td>
  <td class="hide-sm">${r.track_clicks ? r.real_clicks : '<span class="muted">off</span>'}</td>
  <td class="hide-sm hide-md">${time(r.last_real_at)}</td></tr>`,
    )
    .join('');
  const act = activity
    .map(
      (a) => `<tr><td>${time(a.ts, true)}</td><td><span class="chip ${a.classification === 'real' ? 'real' : ''}">${esc(chipLabel(a.kind, a.classification))}</span></td>
  <td><a href="/dashboard/m/${esc(a.message_id)}">${esc(a.subject || '(no subject)')}</a></td><td class="hide-sm">${esc(a.device || '')}${a.country ? ` · ${esc(a.country)}` : ''}</td></tr>`,
    )
    .join('');
  return page(
    'Gmail Tracker',
    `${HEADER('Your tracked emails')}<main>
<div class="stats"><div class="stat"><b>${rows.length}</b><span>Tracked emails</span></div><div class="stat"><b>${opened}</b><span>Opened</span></div><div class="stat"><b>${totalOpens}</b><span>Real opens</span></div><div class="stat"><b>${clicks}</b><span>Real clicks</span></div></div>
<section class="card"><h2>Recent activity</h2>${act ? `<table><tbody>${act}</tbody></table>` : '<div class="empty">No activity yet.</div>'}</section>
<section class="card"><h2>Emails</h2>${
      tr
        ? `<table><thead><tr><th></th><th>Subject</th><th>To</th><th class="hide-sm">Sent</th><th>Opens</th><th class="hide-sm">Clicks</th><th class="hide-sm hide-md">Last opened</th></tr></thead><tbody>${tr}</tbody></table>`
        : '<div class="empty">No tracked emails yet. Send one from Gmail with tracking on.</div>'
    }<div class="note"><span class="tick">✓</span> sent · <span class="tick">✓✓</span> possibly opened (proxy or privacy prefetch, uncertain) · <span class="tick real">✓✓</span> opened. Your own views are never counted.</div></section>
</main>`,
    nonce,
  );
}

export function renderDetail(
  s: Summary,
  events: { kind: string; ts: number; classification: string; reason: string; device: string | null; country: string | null; as_org: string | null; user_agent: string | null; link_url: string | null; forwarded_suspect: number; ip_hash_short: string | null }[],
  nonce: string,
): string {
  const group = s.recipient_count > 1;
  const rows = events
    .map(
      (e) => `<tr><td>${time(e.ts, true)}</td>
<td><span class="chip ${e.classification === 'real' ? 'real' : ''}">${esc(chipLabel(e.kind, e.classification))}</span>${
        e.forwarded_suspect ? ` <span class="chip">${group ? 'New place: another recipient or forwarded' : 'New place: possibly forwarded'}</span>` : ''
      }</td>
<td>${esc(REASON_LABELS[e.reason] || e.reason)}${e.link_url ? `<br><span class="muted">${esc(e.link_url)}</span>` : ''}</td>
<td class="hide-sm dev">${esc(e.device || '')}<br><span class="muted">${esc([e.country, e.as_org].filter(Boolean).join(' · '))}</span></td>
<td class="hide-sm muted ua" title="${esc(e.user_agent || '')}">${esc(e.user_agent || '')}</td></tr>`,
    )
    .join('');
  return page(
    `${s.subject || '(no subject)'} · Gmail Tracker`,
    `${HEADER('<a href="/dashboard">All emails</a>')}<main>
<section class="card"><h2>${TICK_HTML[tickState(s)]} ${esc(s.subject || '(no subject)')}</h2>
<dl class="meta"><dt>To</dt><dd>${esc((s.recipients || []).map((r) => `${r.type === 'to' ? '' : r.type + ': '}${r.email}`).join(', ') || '—')}</dd>
<dt>Status</dt><dd>${esc(s.status === 'untrackable' ? 'Not trackable (plain-text mode)' : s.status)}</dd>
<dt>Sent</dt><dd>${time(s.sent_at, true)}</dd>
<dt>Real opens</dt><dd>${s.real_opens}${group ? ' <span class="muted">(someone in this group opened it: one email body is shared by all recipients)</span>' : ''}</dd>
<dt>Uncertain</dt><dd>${s.uncertain}</dd>
<dt>Clicks</dt><dd>${s.track_clicks ? s.real_clicks : 'Click tracking was off'}</dd></dl></section>
<section class="card"><h2>History</h2>${
      rows
        ? `<table><thead><tr><th>Time</th><th>Event</th><th>Why</th><th class="hide-sm">Device</th><th class="hide-sm ua">User agent</th></tr></thead><tbody>${rows}</tbody></table>`
        : '<div class="empty">No opens or clicks yet.</div>'
    }<div class="note">Gmail opens arrive through Google's image proxy, so device and place are Google's, not the reader's. Later opens in Gmail are seen only when Gmail re-fetches the image.</div></section>
</main>`,
    nonce,
  );
}

export function renderLinkError(): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Link unavailable</title><style>${STYLE}</style><main><section class="card"><h2>This link could not be opened</h2><div class="empty">The link is damaged or expired.</div></section></main>`,
    { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}
