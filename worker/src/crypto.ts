// Ids, IP hashing and click-token encryption. Web Crypto only (Workers runtime).

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** 128-bit random, URL-safe, opaque. Carries no information about the email. */
export function newId(): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
}

export const ID_RE = /^[A-Za-z0-9_-]{22}$/;

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

const hmacCache = new Map<string, Promise<CryptoKey>>();

/** IPs are stored only as a keyed hash: enough to compare "same IP as me", not to recover the address. */
export async function hashIp(ip: string | null, salt: string | undefined): Promise<string | null> {
  if (!ip) return null;
  const s = salt || 'unsalted-local-dev';
  let k = hmacCache.get(s);
  if (!k) {
    k = hmacKey(s);
    hmacCache.set(s, k);
  }
  const sig = await crypto.subtle.sign('HMAC', await k, enc.encode(ip));
  return b64urlEncode(new Uint8Array(sig).slice(0, 12));
}

export async function sha256Short(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return Array.from(new Uint8Array(d).slice(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
}

const aesCache = new Map<string, Promise<CryptoKey>>();

function aesKey(linkKey: string): Promise<CryptoKey> {
  let k = aesCache.get(linkKey);
  if (!k) {
    const raw = b64urlDecode(linkKey.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    if (!raw || raw.length !== 32) throw new Error('LINK_KEY must be 32 bytes of base64');
    k = crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    aesCache.set(linkKey, k);
  }
  return k;
}

export interface LinkPayload {
  m: string; // message id
  u: string; // destination URL
}

/**
 * A click token is AES-GCM(message id + destination). The URL a recipient sees is opaque, and the
 * Worker can redirect from the token alone, without storage, so a storage failure never blocks a click.
 */
export async function sealLink(linkKey: string, payload: LinkPayload): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(linkKey), enc.encode(JSON.stringify(payload))),
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64urlEncode(out);
}

export async function openLink(linkKey: string, token: string): Promise<LinkPayload | null> {
  const raw = b64urlDecode(token);
  if (!raw || raw.length < 12 + 16 + 2) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await aesKey(linkKey), raw.slice(12));
    const p = JSON.parse(dec.decode(pt));
    if (typeof p?.m !== 'string' || typeof p?.u !== 'string') return null;
    return { m: p.m, u: p.u };
  } catch {
    return null;
  }
}

/** Constant-time string comparison for passwords. */
export function timingSafeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const n = Math.max(ab.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (ab[i % (ab.length || 1)] ?? 0) ^ (bb[i % (bb.length || 1)] ?? 0);
  return diff === 0;
}

export function isSafeDestination(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}
