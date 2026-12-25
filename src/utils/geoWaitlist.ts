export const REGIONAL_WAITLIST_ENABLED = true;

export const BLOCKED_COUNTRY_CODES = ['IL'] as const;
export type BlockedCountryCode = (typeof BLOCKED_COUNTRY_CODES)[number];

export interface AllowedCountryMeta {
  code: string;
  name: string;
}

export const ALLOWED_COUNTRIES: ReadonlyArray<AllowedCountryMeta> = [
  { code: 'GLOBAL', name: 'Worldwide (All countries except Israel)' },
];

const COUNTRY_NAME_BY_CODE: Record<string, string> = {
  IL: 'Israel',
  PK: 'Pakistan',
  US: 'U.S.A.',
  CA: 'Canada',
  IR: 'Iran',
  GB: 'United Kingdom',
  UK: 'United Kingdom',
  DE: 'Germany',
  FR: 'France',
  ES: 'Spain',
  IT: 'Italy',
  NL: 'Netherlands',
  SE: 'Sweden',
  NO: 'Norway',
  PL: 'Poland',
  TR: 'Turkey',
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
  QA: 'Qatar',
  IN: 'India',
  BD: 'Bangladesh',
  AU: 'Australia',
  NZ: 'New Zealand',
  JP: 'Japan',
  KR: 'South Korea',
  SG: 'Singapore',
  MY: 'Malaysia',
  ID: 'Indonesia',
  PH: 'Philippines',
  CN: 'China',
  HK: 'Hong Kong',
  TW: 'Taiwan',
  BR: 'Brazil',
  MX: 'Mexico',
  AR: 'Argentina',
  ZA: 'South Africa',
  NG: 'Nigeria',
  EG: 'Egypt',
};

const COUNTRY_ALIAS_TO_CODE: Record<string, string> = {
  israel: 'IL',
  il: 'IL',
  isr: 'IL',
  pakistan: 'PK',
  pk: 'PK',
  pak: 'PK',
  usa: 'US',
  'u.s.a': 'US',
  'u.s.a.': 'US',
  us: 'US',
  'united states': 'US',
  'united states of america': 'US',
  canada: 'CA',
  ca: 'CA',
  can: 'CA',
  iran: 'IR',
  'iran, islamic republic of': 'IR',
  'islamic republic of iran': 'IR',
  ir: 'IR',
  irn: 'IR',
  uk: 'GB',
  'united kingdom': 'GB',
  'great britain': 'GB',
};

export interface GeoStatusPayload {
  waitlistEnabled: boolean;
  allowed: boolean;
  countryCode: string;
  countryName: string;
  source: 'header' | 'geoip' | 'loopback' | 'private_ip' | 'sim' | 'admin_bypass' | 'unknown';
  allowedCountries: ReadonlyArray<AllowedCountryMeta>;
}

export function normalizeCountryCode(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (COUNTRY_ALIAS_TO_CODE[lower]) {
    return COUNTRY_ALIAS_TO_CODE[lower];
  }
  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) {
    if (upper === 'ZZ' || upper === 'XX' || upper === 'T1' || upper === 'AA') {
      return '';
    }
    return upper === 'UK' ? 'GB' : upper;
  }
  return '';
}

export function resolveCountryDisplayName(code?: string | null, rawName?: string | null): string {
  const norm = normalizeCountryCode(code);
  if (rawName && typeof rawName === 'string' && rawName.trim().length >= 2) {
    if (norm === 'IL') return 'Israel';
    if (norm === 'US') return 'U.S.A.';
    if (norm === 'PK') return 'Pakistan';
    if (norm === 'CA') return 'Canada';
    if (norm === 'IR') return 'Iran';
    return rawName.trim().slice(0, 64);
  }
  if (norm && COUNTRY_NAME_BY_CODE[norm]) {
    return COUNTRY_NAME_BY_CODE[norm];
  }
  return norm ? `Region ${norm}` : 'Restricted Region';
}

export function isAllowedCountryCode(rawCode?: string | null): boolean {
  if (!REGIONAL_WAITLIST_ENABLED) return true;
  const norm = normalizeCountryCode(rawCode);
  return norm !== 'IL';
}

export function stripIpZoneAndMappedPrefix(rawIp?: string | null): string {
  if (!rawIp || typeof rawIp !== 'string') return '';
  let ip = rawIp.trim();
  if (!ip) return '';
  // Remove bracketed IPv6 with port: [::1]:12345
  const bracketMatch = ip.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketMatch) {
    ip = bracketMatch[1];
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  if (ip.toLowerCase().startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) {
    ip = ip.slice(0, zoneIdx);
  }
  return ip.trim();
}

export function isLoopbackIp(rawIp?: string | null): boolean {
  const ip = stripIpZoneAndMappedPrefix(rawIp).toLowerCase();
  if (!ip) return false;
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost' || ip.startsWith('127.');
}

export function isPrivateOrLoopbackIp(rawIp?: string | null): boolean {
  const ip = stripIpZoneAndMappedPrefix(rawIp).toLowerCase();
  if (!ip) return true;
  if (isLoopbackIp(ip)) return true;
  if (ip === '0.0.0.0' || ip === '::') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) {
    return true;
  }
  const octets = ip.split('.');
  if (octets.length === 4) {
    const first = Number(octets[0]);
    const second = Number(octets[1]);
    if (first === 172 && second >= 16 && second <= 31) return true;
    if (first === 100 && second >= 64 && second <= 127) return true; // CGNAT / Cloud Run internal
  }
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) {
    return true;
  }
  return false;
}

export function validateWaitlistSubmission(input: {
  email?: string;
  displayName?: string;
  countryCode?: string;
  countryName?: string;
  note?: string;
}): {
  valid: boolean;
  error?: string;
  cleanEmail: string;
  cleanDisplayName: string;
  cleanCountryCode: string;
  cleanCountryName: string;
  cleanNote: string;
} {
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanDisplayName = String(input.displayName || '').trim().slice(0, 64);
  const cleanCountryCode = normalizeCountryCode(input.countryCode) || 'OTHER';
  const cleanCountryName = resolveCountryDisplayName(input.countryCode, input.countryName);
  const cleanNote = String(input.note || '').trim().slice(0, 280);

  if (!cleanEmail || cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return {
      valid: false,
      error: 'Please enter a valid email address to join the waitlist.',
      cleanEmail,
      cleanDisplayName,
      cleanCountryCode,
      cleanCountryName,
      cleanNote,
    };
  }

  if (cleanDisplayName.length < 2) {
    return {
      valid: false,
      error: 'Please enter your name or preferred @username (at least 2 characters).',
      cleanEmail,
      cleanDisplayName,
      cleanCountryCode,
      cleanCountryName,
      cleanNote,
    };
  }

  return {
    valid: true,
    cleanEmail,
    cleanDisplayName,
    cleanCountryCode,
    cleanCountryName,
    cleanNote,
  };
}
