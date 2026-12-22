import { h, ago, eventLine } from './render';
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings';
import type { Reply, Status, ActivityReply } from '../shared/messages';
import type { Request } from '../shared/messages';

const ask = <T = object>(r: Request) => chrome.runtime.sendMessage(r) as Promise<Reply<T>>;

async function renderWarnings() {
  const box = document.getElementById('warnings')!;
  const st = await ask<Status>({ t: 'status' });
  box.innerHTML = '';
  if (!st.ok) return;
  if (!st.configured) {
    const b = h('div', { class: 'banner warn', role: 'status' }, 'Tracking is not set up yet. ', h('a', { href: '#', id: 'setup' }, 'Open settings'));
    b.querySelector('a')!.addEventListener('click', (e) => {
      e.preventDefault();
      void ask({ t: 'openOptions' });
    });
    box.append(b);
  }
  for (const w of st.warnings.filter((w) => w.key !== 'conn' || st.configured).slice(0, 5)) {
    box.append(h('div', { class: `banner ${w.level}`, role: w.level === 'error' ? 'alert' : 'status' }, w.text));
  }
  document.getElementById('polled')!.textContent = st.lastPollAt ? `Checked ${ago(st.lastPollAt)}` : '';
}

async function renderActivity() {
  const ul = document.getElementById('activity')!;
  const r = (await ask({ t: 'activity' })) as ActivityReply;
  ul.innerHTML = '';
  if (!r.ok) {
    ul.append(h('li', { class: 'empty muted' }, r.error === 'not_configured' ? 'Set up tracking to see activity here.' : 'Could not load activity.'));
    return;
  }
  const shown = r.events.filter((e) => e.classification !== 'bot');
  if (!shown.length) {
    ul.append(h('li', { class: 'empty muted' }, 'No opens yet. Activity on your tracked emails appears here.'));
    return;
  }
  for (const e of shown.slice(0, 20)) {
    const real = e.classification === 'real';
    const n = e.recipient_count ?? e.recipients?.length ?? 1;
    const who = n > 1 ? `${n} recipients` : e.recipients?.[0]?.email || '';
    const li = h(
      'li',
      { tabindex: '0', role: 'button', 'aria-label': `${eventLine(e, n)}: ${e.subject || '(no subject)'}` },
      h('span', { class: `ev-icon ${e.kind === 'click' ? 'click' : ''} ${real ? '' : 'uncertain'}`, 'aria-hidden': 'true' }, e.kind === 'click' ? '↗' : '✓✓'),
      h('div', { class: 'ev-main' }, h('div', { class: 'ev-subject' }, e.subject || '(no subject)'), h('div', { class: 'ev-meta' }, [eventLine(e, n), who, e.device].filter(Boolean).join(' · '))),
      h('span', { class: 'ev-time' }, ago(e.ts)),
    );
    const open = () => void ask({ t: 'openHistory', id: e.message_id });
    li.addEventListener('click', open);
    li.addEventListener('keydown', (k) => k.key === 'Enter' && open());
    ul.append(li);
  }
}

async function main() {
  const got = await chrome.storage.local.get('settings');
  const s: Settings = { ...DEFAULT_SETTINGS, ...(got.settings || {}) };
  const cb = document.getElementById('trackDefault') as HTMLInputElement;
  cb.checked = s.trackByDefault;
  cb.addEventListener('change', async () => {
    const cur = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...(cur.settings || {}), trackByDefault: cb.checked } });
  });
  document.getElementById('settings')!.addEventListener('click', () => void ask({ t: 'openOptions' }));
  document.getElementById('dashboard')!.addEventListener('click', (e) => {
    e.preventDefault();
    void ask({ t: 'openDashboard' });
  });
  document.getElementById('refresh')!.addEventListener('click', async () => {
    await ask({ t: 'pollNow' });
    await Promise.all([renderWarnings(), renderActivity()]);
  });
  void ask({ t: 'seen' });
  await Promise.all([renderWarnings(), renderActivity()]);
}
void main();
