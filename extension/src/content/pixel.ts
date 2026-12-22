// Pixel and link handling inside a compose body. Adds nothing visible: one 1x1 image with an empty
// alt text and no identifying attributes, and plain href changes on links.
import { SEL } from '../gmail/selectors';
import { isInsideQuote } from '../gmail/dom';
import { extractPixelId, shouldRewriteLink } from '../shared/urls';

function ourPixels(body: HTMLElement, hosts: readonly string[]): HTMLImageElement[] {
  return [...body.querySelectorAll('img')].filter((img) => extractPixelId(img.getAttribute('src') || '', hosts) !== null);
}

/** Ids of our pixels in this element, outside quoted text unless includeQuoted. */
export function findPixelIds(root: HTMLElement, hosts: readonly string[], includeQuoted = false): string[] {
  const ids: string[] = [];
  for (const img of ourPixels(root, hosts)) {
    if (!includeQuoted && isInsideQuote(img, root)) continue;
    const id = extractPixelId(img.getAttribute('src') || '', hosts)!;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function insertPixel(body: HTMLElement, url: string): HTMLImageElement {
  for (const img of body.querySelectorAll('img')) if (img.getAttribute('src') === url && !isInsideQuote(img, body)) return img as HTMLImageElement;
  const img = body.ownerDocument.createElement('img');
  img.setAttribute('src', url);
  img.setAttribute('width', '1');
  img.setAttribute('height', '1');
  img.setAttribute('alt', '');
  img.setAttribute('style', 'border:0;width:1px;height:1px');
  const quote = [...body.children].find((c) => c.matches(SEL.quoted));
  if (quote) body.insertBefore(img, quote);
  else body.appendChild(img);
  return img;
}

/** Remove our pixels outside quoted text (tracking switched off). */
export function removePixels(body: HTMLElement, hosts: readonly string[]): number {
  let n = 0;
  for (const img of ourPixels(body, hosts)) {
    if (isInsideQuote(img, body)) continue;
    img.remove();
    n++;
  }
  return n;
}

/** Remove every pixel of ours except keepId, including inside quotes (forwarding a tracked email). */
export function stripForeignPixels(body: HTMLElement, hosts: readonly string[], keepId: string | null): number {
  let n = 0;
  for (const img of ourPixels(body, hosts)) {
    const id = extractPixelId(img.getAttribute('src') || '', hosts);
    if (keepId && id === keepId && !isInsideQuote(img, body)) continue;
    img.remove();
    n++;
  }
  return n;
}

function trackableAnchors(body: HTMLElement, hosts: readonly string[]): HTMLAnchorElement[] {
  return [...body.querySelectorAll<HTMLAnchorElement>('a[href]')].filter((a) => !isInsideQuote(a, body) && shouldRewriteLink(a.getAttribute('href') || '', hosts));
}

export function linksToTrack(body: HTMLElement, hosts: readonly string[]): string[] {
  const out: string[] = [];
  for (const a of trackableAnchors(body, hosts)) {
    const h = a.getAttribute('href')!;
    if (!out.includes(h)) out.push(h);
  }
  return out;
}

export interface RewriteRecord {
  changes: { a: HTMLAnchorElement; original: string }[];
  rewritten: number;
  missing: string[];
  urls: string[];
}

/** Synchronously point links at their click URL. `tracked` maps original href -> full click URL. */
export function rewriteLinks(body: HTMLElement, hosts: readonly string[], tracked: Map<string, string>): RewriteRecord {
  const rec: RewriteRecord = { changes: [], rewritten: 0, missing: [], urls: [] };
  for (const a of trackableAnchors(body, hosts)) {
    const original = a.getAttribute('href')!;
    const target = tracked.get(original);
    if (!target) {
      if (!rec.missing.includes(original)) rec.missing.push(original);
      continue;
    }
    a.setAttribute('href', target);
    rec.changes.push({ a, original });
    rec.rewritten++;
    if (!rec.urls.includes(original)) rec.urls.push(original);
  }
  return rec;
}

export function restoreLinks(rec: RewriteRecord): void {
  for (const { a, original } of rec.changes) a.setAttribute('href', original);
  rec.changes = [];
  rec.rewritten = 0;
}
