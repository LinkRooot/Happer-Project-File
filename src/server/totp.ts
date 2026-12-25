import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i += 1) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  if (!cleaned) return Buffer.alloc(0);

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 character in TOTP secret.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(crypto.randomBytes(byteLength));
}

export function formatTotpSecretForDisplay(secret: string): string {
  return String(secret || '')
    .replace(/\s+/g, '')
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

export function buildOtpAuthUri(params: {
  secret: string;
  accountName: string;
  issuer?: string;
}): string {
  const issuer = params.issuer || 'Happer';
  const label = `${issuer}:${params.accountName}`;
  const query = new URLSearchParams({
    secret: params.secret.replace(/\s+/g, '').toUpperCase(),
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${query.toString()}`;
}

export function generateTotpCode(
  secret: string,
  timestampMs = Date.now(),
  stepSeconds = 30,
  digits = 6
): string {
  const key = base32Decode(secret);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export function safeCompareStrings(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function verifyTotpCode(
  secret: string,
  rawCode: string,
  options?: {
    timestampMs?: number;
    stepSeconds?: number;
    window?: number;
    lastUsedStep?: number;
  }
): { valid: boolean; matchedStep?: number } {
  const code = String(rawCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code) || !secret) {
    return { valid: false };
  }

  const timestampMs = options?.timestampMs ?? Date.now();
  const stepSeconds = options?.stepSeconds ?? 30;
  const window = options?.window ?? 1;
  const currentStep = Math.floor(timestampMs / 1000 / stepSeconds);

  for (let delta = -window; delta <= window; delta += 1) {
    const candidateStep = currentStep + delta;
    if (options?.lastUsedStep !== undefined && candidateStep <= options.lastUsedStep) {
      continue;
    }
    const candidateCode = generateTotpCode(secret, candidateStep * stepSeconds * 1000, stepSeconds);
    if (safeCompareStrings(candidateCode, code)) {
      return { valid: true, matchedStep: candidateStep };
    }
  }
  return { valid: false };
}

export function hashBackupCode(code: string): string {
  const normalized = String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return crypto.createHash('sha256').update(`happer-backup:${normalized}`).digest('hex');
}

export function generateBackupCodes(count = 8): { plainCodes: string[]; hashedCodes: string[] } {
  const plainCodes: string[] = [];
  const hashedCodes: string[] = [];
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += chars[bytes[j] % chars.length];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plainCodes.push(formatted);
    hashedCodes.push(hashBackupCode(formatted));
  }
  return { plainCodes, hashedCodes };
}

export function consumeBackupCode(
  hashedCodes: string[] | undefined,
  candidateCode: string
): { valid: boolean; remainingHashes: string[] } {
  if (!hashedCodes || hashedCodes.length === 0) {
    return { valid: false, remainingHashes: [] };
  }
  const normalized = String(candidateCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 6) {
    return { valid: false, remainingHashes: hashedCodes };
  }
  const targetHash = hashBackupCode(normalized);
  const idx = hashedCodes.findIndex((h) => safeCompareStrings(h, targetHash));
  if (idx === -1) {
    return { valid: false, remainingHashes: hashedCodes };
  }
  return {
    valid: true,
    remainingHashes: hashedCodes.filter((_, i) => i !== idx),
  };
}

export function shouldShowTwoFactorReminder(params: {
  twoFactorEnabled: boolean;
  dismissedAt?: string | null;
  nowMs?: number;
}): boolean {
  if (params.twoFactorEnabled) return false;
  if (!params.dismissedAt) return true;
  const dismissedMs = Date.parse(params.dismissedAt);
  if (!Number.isFinite(dismissedMs)) return true;
  const nowMs = params.nowMs ?? Date.now();
  return nowMs - dismissedMs >= THREE_DAYS_MS;
}

export { THREE_DAYS_MS };
