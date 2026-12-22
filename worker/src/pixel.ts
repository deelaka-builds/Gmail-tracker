// The tracking image. Served before any storage work so it never waits on D1.
//
// Repeat opens (C5): Gmail's image proxy caches images. Two documented ways to make it re-request:
//  - "gif" (default): a valid 1x1 GIF with no-cache headers. Movable Ink found Gmail's cache "is now
//    overridable if you pass a no-cache header" (relayed by Word to the Wise, 2014-03-11; restated by
//    gblock.app, 2026-12-15). Keeps the response a valid image, which the brief requires.
//  - "empty": HTTP 200 with Content-Length: 0 (René Kulka / nad.works, 2014-01-02: "the value of the
//    Content-Length ... must be 0 for caching by Gmail to be prevented"). Not a decodable image, so a
//    strict client could show a 1x1 broken-image box; opt-in only.

// 42-byte transparent 1x1 GIF89a.
export const GIF_1x1 = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  (c) => c.charCodeAt(0),
);

const NO_CACHE: Record<string, string> = {
  'Cache-Control': 'no-cache, no-store, must-revalidate, private, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function pixelResponse(mode: 'gif' | 'empty', method: string): Response {
  if (mode === 'empty') {
    return new Response(null, { status: 200, headers: { ...NO_CACHE, 'Content-Type': 'image/gif', 'Content-Length': '0' } });
  }
  return new Response(method === 'HEAD' ? null : GIF_1x1, {
    status: 200,
    headers: { ...NO_CACHE, 'Content-Type': 'image/gif', 'Content-Length': String(GIF_1x1.length) },
  });
}
