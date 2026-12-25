import net from 'node:net';
import type { IncomingMessage } from 'node:http';
import geoip from 'geoip-lite';

/**
 * Single master switch for regional IP enforcement.
 * Mastodon is available worldwide across all countries EXCEPT Israel (IL / ISR).
 */
export const REGIONAL_WAITLIST_ENABLED = true;

export const ALLOWED_COUNTRIES_MAP: Record<string, string> = {
  PK: 'Pakistan',
  US: 'U.S.A',
  CA: 'Canada',
  IR: 'Iran',
};

export const BLOCKED_COUNTRIES_MAP: Record<string, string> = {
  IL: 'Israel',
  ISR: 'Israel',
};

export const BLOCKED_COUNTRY_CODES = new Set<string>(Object.keys(BLOCKED_COUNTRIES_MAP));
export const ALLOWED_COUNTRY_LABELS = ['Worldwide (All countries except Israel)'];

export function isBlockedCountryCode(code: string): boolean {
  const upper = (code || '').trim().toUpperCase();
  if (!upper) return false;
  return BLOCKED_COUNTRY_CODES.has(upper) || upper === 'ISRAEL';
}

export interface GeoAccessDecision {
  allowed: boolean;
  waitlistActive: boolean;
  clientIp: string;
  countryCode: string;
  countryName: string;
  allowedCountries: string[];
}

const regionDisplayNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

const externalIpCache = new Map<string, { countryCode: string; expiresAt: number }>();
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;

export function getCountryDisplayName(code: string): string {
  const upper = (code || '').trim().toUpperCase();
  if (!upper || upper === 'UNKNOWN') return 'International Region';
  if (upper === 'LOCAL') return 'Local Environment';
  if (BLOCKED_COUNTRIES_MAP[upper]) return BLOCKED_COUNTRIES_MAP[upper];
  if (ALLOWED_COUNTRIES_MAP[upper]) return ALLOWED_COUNTRIES_MAP[upper];
  if (/^[A-Z]{2}$/.test(upper) && regionDisplayNames) {
    try {
      const resolved = regionDisplayNames.of(upper);
      if (resolved && resolved !== upper) return resolved;
    } catch {
      // Fallback to code
    }
  }
  return upper;
}

export function normalizeIpAddress(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let candidate = raw.trim().replace(/^"+|"+$/g, '');
  if (!candidate) return '';

  if (candidate.startsWith('[') && candidate.includes(']')) {
    candidate = candidate.slice(1, candidate.indexOf(']'));
  }

  if (candidate.toLowerCase().startsWith('::ffff:')) {
    const v4Part = candidate.slice(7);
    if (net.isIP(v4Part) === 4) {
      return v4Part;
    }
  }

  const directVersion = net.isIP(candidate);
  if (directVersion === 4 || directVersion === 6) {
    return candidate;
  }

  const ipv4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(candidate);
  if (ipv4WithPort && net.isIP(ipv4WithPort[1]) === 4) {
    return ipv4WithPort[1];
  }

  return '';
}

export function isPrivateOrLoopbackIp(ip: string): boolean {
  if (!ip) return true;
  const clean = normalizeIpAddress(ip);
  if (!clean) return true;

  if (net.isIP(clean) === 4) {
    const parts = clean.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  const lower = clean.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (/^fe[89ab]/i.test(lower)) return true;
  return false;
}

function readHeaderString(headers: IncomingMessage['headers'], name: string): string {
  const val = headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0] || '';
  return typeof val === 'string' ? val : '';
}

export function extractClientIp(req: Pick<IncomingMessage, 'headers' | 'socket'>): string {
  if (process.env.MASTODON_ALLOW_GEO_TEST_HEADER === '1') {
    const testIp = normalizeIpAddress(readHeaderString(req.headers, 'x-test-client-ip'));
    if (testIp) return testIp;
  }

  for (const headerName of ['cf-connecting-ip', 'true-client-ip']) {
    const ip = normalizeIpAddress(readHeaderString(req.headers, headerName));
    if (ip && !isPrivateOrLoopbackIp(ip)) return ip;
  }

  const xff = readHeaderString(req.headers, 'x-forwarded-for');
  if (xff) {
    const hops = xff.split(',');
    for (const hop of hops) {
      const ip = normalizeIpAddress(hop);
      if (ip && !isPrivateOrLoopbackIp(ip)) {
        return ip;
      }
    }
    const firstValid = hops.map((h) => normalizeIpAddress(h)).find(Boolean);
    if (firstValid) return firstValid;
  }

  const xRealIp = normalizeIpAddress(readHeaderString(req.headers, 'x-real-ip'));
  if (xRealIp) return xRealIp;

  return normalizeIpAddress(req.socket?.remoteAddress || '');
}

async function lookupCountryViaRemoteFallback(ip: string): Promise<string> {
  const now = Date.now();
  const cached = externalIpCache.get(ip);
  if (cached && cached.expiresAt > now) {
    return cached.countryCode;
  }

  let resolved = '';

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    try {
      const res = await fetch(`https://api.country.is/${encodeURIComponent(ip)}`, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const json = (await res.json()) as { country?: string };
        if (typeof json.country === 'string' && /^[A-Za-z]{2}$/.test(json.country.trim())) {
          resolved = json.country.trim().toUpperCase();
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fallback to secondary provider
  }

  if (!resolved) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1800);
      try {
        const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
          signal: ctrl.signal,
          headers: { Accept: 'application/json' },
        });
        if (res.ok) {
          const json = (await res.json()) as { success?: boolean; country_code?: string };
          if (json.success !== false && typeof json.country_code === 'string' && /^[A-Za-z]{2}$/.test(json.country_code.trim())) {
            resolved = json.country_code.trim().toUpperCase();
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Ignore network fallback failure
    }
  }

  if (resolved) {
    if (externalIpCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = externalIpCache.keys().next().value;
      if (oldestKey) externalIpCache.delete(oldestKey);
    }
    externalIpCache.set(ip, { countryCode: resolved, expiresAt: now + CACHE_TTL_MS });
  }

  return resolved;
}

export async function evaluateRequestGeoAccess(
  req: Pick<IncomingMessage, 'headers' | 'socket'>
): Promise<GeoAccessDecision> {
  if (!REGIONAL_WAITLIST_ENABLED) {
    return {
      allowed: true,
      waitlistActive: false,
      clientIp: extractClientIp(req),
      countryCode: 'GLOBAL',
      countryName: 'Global Access',
      allowedCountries: ALLOWED_COUNTRY_LABELS,
    };
  }

  if (process.env.MASTODON_ALLOW_GEO_TEST_HEADER === '1') {
    const forcedCountry = readHeaderString(req.headers, 'x-test-geo-country').trim().toUpperCase();
    if (/^[A-Z]{2,3}$/.test(forcedCountry)) {
      const normalizedForced = forcedCountry === 'ISR' ? 'IL' : forcedCountry;
      return {
        allowed: !isBlockedCountryCode(normalizedForced),
        waitlistActive: true,
        clientIp: extractClientIp(req) || '0.0.0.0',
        countryCode: normalizedForced,
        countryName: getCountryDisplayName(normalizedForced),
        allowedCountries: ALLOWED_COUNTRY_LABELS,
      };
    }
  }

  const clientIp = extractClientIp(req);

  // Local loopback / internal container probes pass cleanly
  if (isPrivateOrLoopbackIp(clientIp)) {
    return {
      allowed: true,
      waitlistActive: true,
      clientIp: clientIp || '127.0.0.1',
      countryCode: 'LOCAL',
      countryName: 'Local Environment',
      allowedCountries: ALLOWED_COUNTRY_LABELS,
    };
  }

  let countryCode = '';

  // 1. Primary fast in-memory MaxMind GeoLite2 lookup
  const localGeo = geoip.lookup(clientIp);
  if (localGeo?.country && /^[A-Za-z]{2}$/.test(localGeo.country)) {
    countryCode = localGeo.country.toUpperCase();
  }

  // 2. Secondary remote GeoIP fallback for newly allocated IP blocks
  if (!countryCode) {
    countryCode = await lookupCountryViaRemoteFallback(clientIp);
  }

  // 3. Last-resort edge geo header if neither IP database resolved the block
  if (!countryCode) {
    for (const edgeHeader of ['x-appengine-country', 'cf-ipcountry', 'x-vercel-ip-country']) {
      const code = readHeaderString(req.headers, edgeHeader).trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(code) && code !== 'ZZ' && code !== 'XX' && code !== 'T1') {
        countryCode = code;
        break;
      }
    }
  }

  const normalizedCode = countryCode === 'ISR' ? 'IL' : countryCode || 'UNKNOWN';
  const allowed = !isBlockedCountryCode(normalizedCode);

  return {
    allowed,
    waitlistActive: true,
    clientIp,
    countryCode: normalizedCode,
    countryName: getCountryDisplayName(normalizedCode),
    allowedCountries: ALLOWED_COUNTRY_LABELS,
  };
}
