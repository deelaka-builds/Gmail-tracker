import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { findComposes, composeParts, readRecipients, readSubject, readMyAddress, isSelfAddressed } from '../src/gmail/dom';
import { insertPixel, removePixels, findPixelIds, linksToTrack, rewriteLinks, restoreLinks, stripForeignPixels } from '../src/content/pixel';

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compose.html'), 'utf8');
const hosts = ['track.example.org'];
const ID = 'AbCdEfGhIjKlMnOpQrStUv';
const URL1 = `https://track.example.org/p/${ID}.gif`;

beforeEach(() => {
  document.title = 'Inbox (3) - me@example.com - Gmail';
  document.body.innerHTML = `<div role="main"></div>${html}`;
});

describe('compose discovery (selectors module)', () => {
  it('finds one compose and its parts', () => {
    const cs = findComposes(document);
    expect(cs.length).toBe(1);
    const p = composeParts(cs[0]);
    expect(p.body?.getAttribute('aria-label')).toBe('Message Body');
    expect(p.subject?.value).toBe('Quarterly numbers');
    expect(p.sendButton?.textContent).toBe('Send'); // not the "More send options" arrow
    expect(p.toolbarRow).toBeTruthy();
    expect(p.draftId).toBe('#msg-a:r-1234567890');
  });
  it('ignores other Gmail dialogs that only have a text box', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="Chat"><div contenteditable="true" role="textbox">hi</div></div>');
    expect(findComposes(document).length).toBe(1);
  });
  it('finds several open composes separately', () => {
    document.body.insertAdjacentHTML('beforeend', html);
    expect(findComposes(document).length).toBe(2);
  });
  it('reads recipients with their field, lower-cased and de-duplicated', () => {
    const c = findComposes(document)[0];
    expect(readRecipients(c)).toEqual([
      { email: 'alice@example.com', type: 'to' },
      { email: 'bob@example.com', type: 'to' },
      { email: 'carol@example.com', type: 'cc' },
    ]);
  });
  it('also reads an address typed but not yet turned into a chip', () => {
    const c = findComposes(document)[0];
    (c.querySelector('div[name="bcc"] input') as HTMLInputElement).value = 'dave@example.com';
    expect(readRecipients(c).at(-1)).toEqual({ email: 'dave@example.com', type: 'bcc' });
  });
  it('reads the subject and my own address', () => {
    expect(readSubject(findComposes(document)[0])).toBe('Quarterly numbers');
    expect(readMyAddress(document)).toBe('me@example.com');
  });
  it('detects an email addressed only to myself', () => {
    expect(isSelfAddressed([{ email: 'me@example.com', type: 'to' }], ['me@example.com'])).toBe(true);
    expect(isSelfAddressed([{ email: 'me@example.com', type: 'to' }, { email: 'a@example.com', type: 'cc' }], ['me@example.com'])).toBe(false);
    expect(isSelfAddressed([], ['me@example.com'])).toBe(false);
  });
});

describe('pixel insertion leaves nothing visible and nothing identifying', () => {
  it('inserts one 1x1 image with only src, size, empty alt and border style, before the quoted part', () => {
    const body = composeParts(findComposes(document)[0]).body!;
    const img = insertPixel(body, URL1);
    expect(img.getAttribute('src')).toBe(URL1);
    expect([...img.attributes].map((a) => a.name).sort()).toEqual(['alt', 'height', 'src', 'style', 'width']);
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('width')).toBe('1');
    expect(img.nextElementSibling?.classList.contains('gmail_quote')).toBe(true);
    insertPixel(body, URL1);
    expect(findPixelIds(body, hosts)).toEqual([ID]); // idempotent; quoted old pixel not counted (it is inside a quote)
  });
  it('removes our pixel when tracking is switched off', () => {
    const body = composeParts(findComposes(document)[0]).body!;
    insertPixel(body, URL1);
    expect(removePixels(body, hosts)).toBe(1);
    expect(findPixelIds(body, hosts)).toEqual([]);
    expect(body.innerHTML).toContain('OldOldOldOldOldOldOld0'); // quoted content untouched by removePixels
  });
  it('strips an earlier tracking pixel out of quoted text so a forward or reply never re-sends it', () => {
    const body = composeParts(findComposes(document)[0]).body!;
    insertPixel(body, URL1);
    expect(stripForeignPixels(body, hosts, ID)).toBe(1);
    expect(body.innerHTML).not.toContain('OldOldOldOldOldOldOld0');
    expect(findPixelIds(body, hosts)).toEqual([ID]);
  });
});

describe('link rewriting', () => {
  it('lists only http(s) links outside the quoted part', () => {
    const body = composeParts(findComposes(document)[0]).body!;
    expect(linksToTrack(body, hosts)).toEqual(['https://example.com/report?q=1&x=%20y#s2']);
  });
  it('rewrites links that have a token, leaves the rest, and restores them exactly', () => {
    const body = composeParts(findComposes(document)[0]).body!;
    const before = body.innerHTML;
    const rec = rewriteLinks(body, hosts, new Map([['https://example.com/report?q=1&x=%20y#s2', 'https://track.example.org/c/TOKEN1']]));
    expect(rec.rewritten).toBe(1);
    expect(rec.missing).toEqual([]);
    const a = body.querySelector('a') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('https://track.example.org/c/TOKEN1');
    expect([...a.attributes].map((x) => x.name)).toEqual(['href']); // no data attributes added
    expect(a.textContent).toBe('the report');
    restoreLinks(rec);
    expect(body.innerHTML).toBe(before);
  });
  it('reports links that had no token ready (sent untracked, never blocked)', () => {
    const body = composeParts(findComposes(document)[0]).body!;
    const rec = rewriteLinks(body, hosts, new Map());
    expect(rec.rewritten).toBe(0);
    expect(rec.missing).toEqual(['https://example.com/report?q=1&x=%20y#s2']);
  });
});
