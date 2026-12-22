import { describe, it, expect } from 'vitest';
import { pixelUrl, clickUrl, extractPixelId, shouldRewriteLink, hostOf } from '../src/shared/urls';

const ID = 'AbCdEfGhIjKlMnOpQrStUv'; // 22 chars
const hosts = ['mail-tracker.someone.workers.dev', 'track.example.org'];

describe('tracking URLs carry only the opaque id', () => {
  it('builds the pixel URL from the tracking base, with or without a trailing slash', () => {
    expect(pixelUrl('https://mail-tracker.someone.workers.dev', ID)).toBe(`https://mail-tracker.someone.workers.dev/p/${ID}.gif`);
    expect(pixelUrl('https://track.example.org/', ID)).toBe(`https://track.example.org/p/${ID}.gif`);
  });
  it('builds the click URL from a token', () => {
    expect(clickUrl('https://track.example.org/', 'tok_EN-1')).toBe('https://track.example.org/c/tok_EN-1');
  });
  it('rejects a malformed id instead of building a URL', () => {
    expect(() => pixelUrl('https://track.example.org', 'me@example.com')).toThrow();
  });
});

describe('extractPixelId', () => {
  it('reads a direct pixel URL on a known host', () => {
    expect(extractPixelId(`https://track.example.org/p/${ID}.gif`, hosts)).toBe(ID);
  });
  it('reads the original URL Gmail keeps after # in its image proxy URL', () => {
    const proxied = `https://ci3.googleusercontent.com/meips/ADKq_NbXyz123=s0-d-e1-ft#https://mail-tracker.someone.workers.dev/p/${ID}.gif`;
    expect(extractPixelId(proxied, hosts)).toBe(ID);
    const old = `https://ci5.googleusercontent.com/proxy/abc=s0-d-e1-ft#https://track.example.org/p/${ID}.gif`;
    expect(extractPixelId(old, hosts)).toBe(ID);
  });
  it('ignores unknown hosts, other paths and malformed ids', () => {
    expect(extractPixelId(`https://evil.example.com/p/${ID}.gif`, hosts)).toBeNull();
    expect(extractPixelId(`https://track.example.org/x/${ID}.gif`, hosts)).toBeNull();
    expect(extractPixelId('https://track.example.org/p/short.gif', hosts)).toBeNull();
    expect(extractPixelId('not a url', hosts)).toBeNull();
    expect(extractPixelId('', hosts)).toBeNull();
  });
  it('ignores a Gmail proxy URL whose fragment points elsewhere', () => {
    expect(extractPixelId('https://ci3.googleusercontent.com/meips/x#https://cdn.example.com/logo.png', hosts)).toBeNull();
  });
});

describe('shouldRewriteLink', () => {
  it('rewrites ordinary http and https links', () => {
    expect(shouldRewriteLink('https://example.com/pricing?plan=pro#compare', hosts)).toBe(true);
    expect(shouldRewriteLink('http://example.com/a b', hosts)).toBe(true);
  });
  it('never rewrites mailto, tel, javascript, anchors or relative links', () => {
    for (const h of ['mailto:a@example.com', 'tel:+15551234', 'javascript:alert(1)', '#top', '/relative', '']) {
      expect(shouldRewriteLink(h, hosts)).toBe(false);
    }
  });
  it('never rewrites a link that already points at a tracking host', () => {
    expect(shouldRewriteLink('https://track.example.org/c/abc', hosts)).toBe(false);
  });
  it('skips very long URLs the Worker would refuse', () => {
    expect(shouldRewriteLink('https://example.com/' + 'a'.repeat(5000), hosts)).toBe(false);
  });
});

describe('hostOf', () => {
  it('returns the lower-case host or null', () => {
    expect(hostOf('https://Track.Example.org/')).toBe('track.example.org');
    expect(hostOf('nope')).toBeNull();
  });
});
