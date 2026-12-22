// Smoke run against a running Worker (wrangler dev or a deployed one).
// Usage: node tests/smoke/request-log.mjs <baseUrl> <password> [outFile]
// Prints and saves a request log: pixel hit, click redirect, unauthenticated API call (rejected),
// authenticated API call (accepted), and the recorded history.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:8787', password = '', out] = process.argv.slice(2);
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };

async function req(label, url, init = {}) {
  const res = await fetch(url, { redirect: 'manual', ...init });
  const hdr = ['content-type', 'content-length', 'cache-control', 'location', 'www-authenticate']
    .map((h) => (res.headers.get(h) !== null ? `${h}: ${res.headers.get(h)}` : null)).filter(Boolean).join(' | ');
  log(`${new Date().toISOString()}  ${label.padEnd(34)} ${init.method || 'GET'} ${url.replace(base, '')} -> ${res.status}  [${hdr}]`);
  return res;
}

const auth = { Authorization: 'Bearer ' + password };
const json = { 'Content-Type': 'application/json' };
const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };

log(`Request log against ${base}`);
await req('health (public)', `${base}/health`);
await req('API without password (rejected)', `${base}/api/messages`);
await req('API with wrong password (rejected)', `${base}/api/messages`, { headers: { Authorization: 'Bearer wrong' } });
await req('API with password (accepted)', `${base}/api/ping`, { headers: auth });
const created = await (await req('register message (accepted)', `${base}/api/messages`, { method: 'POST', headers: auth })).json();
await req('mark sent (accepted)', `${base}/api/messages/${created.id}/sent`, {
  method: 'POST', headers: { ...auth, ...json },
  body: JSON.stringify({ subject: 'Smoke test', recipients: [{ email: 'client@example.com', type: 'to' }], sentAt: Date.now() - 3_600_000, trackClicks: true }),
});
await req('pixel hit (Gmail proxy UA)', `${base}/p/${created.id}.gif`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)' } });
const sealed = await (await req('seal link (accepted)', `${base}/api/links`, {
  method: 'POST', headers: { ...auth, ...json }, body: JSON.stringify({ messageId: created.id, urls: ['https://example.com/pricing?plan=pro#compare'] }),
})).json();
await req('click redirect', `${base}/c/${sealed.links[0].token}`, { headers: ua });
await new Promise((r) => setTimeout(r, 500));
const hist = await (await req('history (accepted)', `${base}/api/messages/${created.id}`, { headers: auth })).json();
for (const e of hist.events) log(`    recorded: ${e.kind} ${e.classification} (${e.reason}) ua="${(e.user_agent || '').slice(0, 60)}" country=${e.country} at ${new Date(e.ts).toISOString()}`);
await req('dashboard without password (rejected)', `${base}/dashboard`);
await req('dashboard with password (accepted)', `${base}/dashboard`, { headers: auth });

if (out) {
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, lines.join('\n') + '\n');
}
