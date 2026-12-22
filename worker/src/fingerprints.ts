// Known fetchers of email images and links.
// Rules are data so that adding a fingerprint never needs a code change elsewhere.

/** Gmail's image proxy. UA suffix "(via ggpht.com GoogleImageProxy)". Fetches on open, not on delivery. */
export const GOOGLE_IMAGE_PROXY_UA = /GoogleImageProxy/i;

/** Yahoo Mail content-fetch proxy. Official UA "YahooMailProxy; https://senders.yahooinc.com/mail-proxy-servers". */
export const YAHOO_PROXY_UA = /YahooMailProxy/i;

/** Yahoo proxy egress ranges published at https://senders.yahooinc.com/mail-proxy-servers/ (read 2026-12). */
export const YAHOO_PROXY_CIDRS = [
  '27.123.32.0/19', '67.195.0.0/16', '69.147.64.0/18', '87.248.96.0/19', '98.138.0.0/15',
  '106.10.128.0/17', '115.178.0.0/20', '119.161.0.0/19', '200.152.160.0/20', '202.43.192.0/19',
  '209.73.160.0/19', '212.82.96.0/19', '216.115.96.0/20',
  '2001:4998::/32', '2406:2000::/32', '2406:6e00::/32', '2804:1bc::/32', '2a00:1288::/32',
];

/**
 * Apple Mail Privacy Protection fetches send a bare "Mozilla/5.0" User-Agent
 * (SocketLabs, Zeta, Mailgun bot-detection docs). Apple's own network is AS714 / AS6185.
 */
export const APPLE_MPP_BARE_UA = /^Mozilla\/5\.0$/;
export const APPLE_ASNS = new Set([714, 6185]);
export const APPLE_ORG = /\bApple\b|iCloud Private Relay/i;

// ---------- Cloud and hosting networks ----------
// A person reading mail does not fetch from these networks; scanners, link checkers and bots do. The only
// exceptions are genuine mail-client proxy fetches carrying their provider's published signature (see
// genuineProxyFetch in classify.ts). Networks are matched on Cloudflare's request.cf.asn / asOrganization.
// ASN holders confirmed in RIPE and ARIN RDAP registries.

/**
 * Google LLC: AS15169 (GOOGLE), AS396982 (GOOGLE-CLOUD-PLATFORM), AS19527 (GOOGLE-2), AS36040 (YOUTUBE).
 * Gmail's image proxy fetches from here, so a Google-network open counts only with the proxy's user agent.
 * Not included: AS16591 Google Fiber Inc. (home broadband: real people).
 */
export const GOOGLE_ASNS = new Set([15169, 396982, 19527, 36040]);
export const GOOGLE_ORG = /^Google (LLC|Cloud)\b/i;

/**
 * Microsoft Corporation: AS8075, AS8068 (MICROSOFT-CORP-MSN-AS-BLOCK), AS3598 (MICROSOFT-CORP-AS).
 * Outlook / Microsoft 365 Safe Links and Defender scan links and images from here with ordinary browser UAs
 * (mautic/mautic#16263). Outlook.com also has an image proxy, but Microsoft publishes no signature for it
 * (support.microsoft.com "External image protection in Outlook.com"): clicks from here are scanners, image
 * fetches are uncertain, and nothing from here counts as real.
 */
export const MICROSOFT_ASNS = new Set([8075, 8068, 3598]);
export const MICROSOFT_ORG = /^Microsoft\b/i;

/** Amazon: AS16509 (AMAZON-02), AS14618 (AMAZON-AES), AS8987 (GOVCLOUD). Ranges: ip-ranges.amazonaws.com. */
export const AMAZON_ASNS = new Set([16509, 14618, 8987]);
export const AMAZON_ORG = /\bamazon\b|\baws\b/i;

/** Email-security vendors whose networks only scan (they do not carry human browsing). */
export const SECURITY_VENDOR_ORG = /proofpoint|mimecast|barracuda|messagelabs|hornetsecurity|appriver|\bzix\b|trend ?micro.*email/i;

/**
 * Other cloud and hosting providers. Deliberately NOT included: Cloudflare (AS13335) and Akamai (AS36183),
 * which carry Apple's privacy relays and consumer VPN traffic, and VPN-heavy carriers (M247, Datacamp).
 */
export const DATACENTER_ASNS = new Set([
  14061, // DigitalOcean
  16276, // OVH
  24940, // Hetzner
  63949, // Akamai Connected Cloud (Linode)
  31898, // Oracle Cloud
  45102, // Alibaba Cloud
  132203, // Tencent Cloud
  20473, // Vultr / Choopa
]);
export const DATACENTER_ORG = /digitalocean|\bovh\b|hetzner|linode|oracle cloud|alibaba|tencent cloud|vultr|choopa/i;

/**
 * Automated clients by UA. Deliberately NOT included: "ms-office"/"Microsoft Outlook" (real Outlook
 * desktop opens), "GoogleImageProxy" (real Gmail opens), "Thunderbird" (a real mail client).
 */
export const BOT_UA =
  /bot\b|bot\/|crawl|spider|slurp|scanner|scan\b|urldefense|safelinks|proofpoint|mimecast|barracuda|python-requests|python-urllib|aiohttp|\bcurl\/|wget|go-http-client|java\/|okhttp|libwww|httpclient|axios|node-fetch|undici|postmanruntime|headlesschrome|phantomjs|facebookexternalhit|whatsapp|telegrambot|skypeuripreview|slackbot|discordbot|linkedinbot|twitterbot|embedly|bingpreview|google-smtp-sts|microsoft office protocol discovery|microsoft-webdav/i;

// ---------- CIDR helpers (IPv4 + IPv6) ----------

function v4ToBig(ip: string): bigint | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0n;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = (n << 8n) | BigInt(v);
  }
  return n;
}

function v6ToBig(ip: string): bigint | null {
  if (!ip.includes(':')) return null;
  let s = ip.split('%')[0];
  // IPv4-mapped tail
  const v4tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4tail) {
    const v4 = v4ToBig(v4tail[1]);
    if (v4 === null) return null;
    const hi = Number((v4 >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4 & 0xffffn).toString(16);
    s = s.slice(0, -v4tail[1].length) + hi + ':' + lo;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array(fill).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  let n = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    n = (n << 16n) | BigInt(parseInt(g, 16));
  }
  return n;
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const [base, bitsStr] = cidr.split('/');
  const bits = Number(bitsStr);
  const isV6 = base.includes(':');
  const ipN = isV6 ? v6ToBig(ip) : v4ToBig(ip);
  const baseN = isV6 ? v6ToBig(base) : v4ToBig(base);
  if (ipN === null || baseN === null) return false;
  const total = isV6 ? 128 : 32;
  const shift = BigInt(total - bits);
  return ipN >> shift === baseN >> shift;
}

export function ipInAny(ip: string | null | undefined, cidrs: string[]): boolean {
  if (!ip) return false;
  return cidrs.some((c) => ipInCidr(ip, c));
}
