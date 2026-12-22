// Tracking URLs. They carry only the opaque random id or sealed click token (constraint 4).

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const PIXEL_PATH_RE = /^\/p\/([A-Za-z0-9_-]{22})\.gif$/;
const MAX_LINK_LENGTH = 4096;

function trimBase(base: string): string {
  return base.replace(/\/+$/, '');
}

export function pixelUrl(base: string, id: string): string {
  if (!ID_RE.test(id)) throw new Error('invalid message id');
  return `${trimBase(base)}/p/${id}.gif`;
}

export function clickUrl(base: string, token: string): string {
  return `${trimBase(base)}/c/${token}`;
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** The message id in one of our pixel URLs, direct or behind Gmail's image proxy (original URL after '#'). */
export function extractPixelId(src: string, hosts: readonly string[]): string | null {
  if (!src) return null;
  let u = parse(src);
  if (!u) return null;
  if (/(^|\.)googleusercontent\.com$/i.test(u.hostname) && u.hash.length > 1) {
    u = parse(decodeURIComponent(u.hash.slice(1)));
    if (!u) return null;
  }
  if (!hosts.includes(u.host.toLowerCase())) return null;
  const m = u.pathname.match(PIXEL_PATH_RE);
  return m ? m[1] : null;
}

export function shouldRewriteLink(href: string, hosts: readonly string[]): boolean {
  if (!href || href.length > MAX_LINK_LENGTH) return false;
  const u = parse(href);
  if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:')) return false;
  if (!/^https?:\/\//i.test(href.trim())) return false; // relative links resolve against the page: skip
  return !hosts.includes(u.host.toLowerCase());
}
