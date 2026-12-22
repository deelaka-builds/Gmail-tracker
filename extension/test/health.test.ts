import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { runHealthCheck } from '../src/gmail/health';

const compose = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compose.html'), 'utf8');
const sentRow = `<table><tbody><tr class="zA yO" role="row"><td class="yX xY"><div class="yW"><span email="alice@example.com" name="Alice">Alice</span></div></td>
<td class="xY a4W"><div class="xS"><span class="bog"><span data-thread-id="#thread-f:1700000000000000001" data-legacy-thread-id="17a0000000000001">Quarterly numbers</span></span></div></td>
<td class="xW xY"><span title="Thu, Dec 18, 2026, 3:04 PM">3:04 PM</span></td></tr></tbody></table>`;

beforeEach(() => { document.body.innerHTML = '<div role="main"></div>'; });

describe('Gmail structure self-check', () => {
  it('passes on the Gmail main view with nothing open', () => {
    const r = runHealthCheck(document);
    expect(r.ok).toBe(true);
  });
  it('passes with a compose open and a Sent list row', () => {
    document.body.insertAdjacentHTML('beforeend', compose + sentRow);
    const r = runHealthCheck(document);
    expect(r.failures).toEqual([]);
    expect(r.checked).toEqual(expect.arrayContaining(['compose.body', 'compose.sendButton', 'compose.subject', 'compose.recipients', 'list.subject', 'list.recipients']));
  });
  it('names the selector that broke when Gmail changes the Send button', () => {
    document.body.insertAdjacentHTML('beforeend', compose.replace(/T-I-atl/g, 'T-I-zzz'));
    const r = runHealthCheck(document);
    expect(r.ok).toBe(false);
    expect(r.failures.map((f) => f.name)).toContain('compose.sendButton');
  });
  it('names the selector that broke when list rows change', () => {
    document.body.insertAdjacentHTML('beforeend', sentRow.replace('class="bog"', 'class="zzz"').replace('class="yW"', 'class="qq"'));
    const names = runHealthCheck(document).failures.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['list.subject', 'list.recipients']));
  });
  it('reports when the Gmail app root itself is missing', () => {
    document.body.innerHTML = '<div>something else</div>';
    expect(runHealthCheck(document).failures.map((f) => f.name)).toContain('app.main');
  });
});
