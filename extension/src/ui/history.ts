import { renderHistory, HISTORY_CSS, h } from './render';
import type { HistoryReply, Request } from '../shared/messages';

const style = document.createElement('style');
style.textContent = HISTORY_CSS;
document.head.append(style);

async function main() {
  const id = new URLSearchParams(location.search).get('id') || '';
  const view = document.getElementById('view')!;
  const r = (await chrome.runtime.sendMessage({ t: 'history', id } as Request)) as HistoryReply;
  view.innerHTML = '';
  if (!r.ok) {
    view.append(h('p', { class: 'banner error' }, `Could not load this email's history: ${r.message}`));
    return;
  }
  document.title = `${r.message.subject || '(no subject)'} · Gmail Tracker`;
  view.append(renderHistory(r.message, r.events, { dashboardUrl: r.dashboardUrl }));
}
void main();
