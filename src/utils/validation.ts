export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too Short' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  suggestions: string[];
}

export function validateEmailFormat(email: string): boolean {
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  return /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(trimmed);
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsernameFormat(username: string): { valid: boolean; error?: string } {
  const clean = normalizeUsername(username);
  if (clean.length < 3) {
    return { valid: false, error: 'Username must be at least 3 characters.' };
  }
  if (clean.length > 32) {
    return { valid: false, error: 'Username cannot exceed 32 characters.' };
  }
  if (!/^[a-z0-9_.]+$/.test(clean)) {
    return { valid: false, error: 'Only lowercase letters, numbers, underscores, and dots are allowed.' };
  }
  if (clean.startsWith('.') || clean.endsWith('.') || clean.includes('..')) {
    return { valid: false, error: 'Username cannot start, end, or repeat dots.' };
  }
  return { valid: true };
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  if (!password || password.length < 8) {
    return {
      score: 0,
      label: 'Too Short',
      suggestions: ['Use at least 8 characters.'],
    };
  }

  let points = 0;
  const suggestions: string[] = [];

  if (password.length >= 8) points += 1;
  if (password.length >= 12) points += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) {
    points += 1;
  } else {
    suggestions.push('Mix uppercase and lowercase letters.');
  }
  if (/\d/.test(password)) {
    points += 1;
  } else {
    suggestions.push('Add at least one number.');
  }
  if (/[^A-Za-z0-9]/.test(password)) {
    points += 1;
  } else {
    suggestions.push('Include a symbol (!@#$%) for stronger security.');
  }

  const normalizedScore = Math.min(4, Math.max(1, points - 1)) as 1 | 2 | 3 | 4;
  const labels: Record<1 | 2 | 3 | 4, PasswordStrengthResult['label']> = {
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very Strong',
  };

  return {
    score: normalizedScore,
    label: labels[normalizedScore],
    suggestions,
  };
}

export interface SignupFormInput {
  email: string;
  displayName: string;
  username: string;
  password: string;
  confirmPassword: string;
  recaptchaVerified: boolean;
  agreeTerms: boolean;
}

export function validateSignupPayload(input: SignupFormInput): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  if (!validateEmailFormat(input.email)) {
    errors.email = 'Enter a valid email address.';
  }
  const dn = input.displayName.trim();
  if (dn.length < 1 || dn.length > 64) {
    errors.displayName = 'Display name must be between 1 and 64 characters.';
  }
  const unameCheck = validateUsernameFormat(input.username);
  if (!unameCheck.valid) {
    errors.username = unameCheck.error || 'Invalid username.';
  }
  const strength = evaluatePasswordStrength(input.password);
  if (strength.score === 0) {
    errors.password = 'Password must be at least 8 characters long.';
  }
  if (input.password !== input.confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }
  if (!input.recaptchaVerified) {
    errors.recaptcha = 'Please complete the reCAPTCHA verification.';
  }
  if (!input.agreeTerms) {
    errors.agreeTerms = 'You must agree to Mastodon’s Terms and Conditions.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export const SUPPORTED_PROFILE_IMAGE_MIMES = [
  'image/png',
  'image/webp',
  'image/gif',
  'image/jpeg',
  'image/jpg',
  'image/avif',
] as const;

export const SUPPORTED_TAG_EMOJI_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
] as const;

export const SUPPORTED_ROLE_ICON_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
] as const;

export const MAX_PROFILE_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB for avatars, banners, and animated GIFs
export const MAX_EMOJI_BYTES = 4 * 1024 * 1024; // 4 MB for custom emojis & tag emojis
export const MAX_ROLE_ICON_BYTES = 4 * 1024 * 1024; // 4 MB for role badge icons
export const MAX_STICKER_BYTES = 8 * 1024 * 1024; // 8 MB for custom stickers
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB per file

export function inferMimeFromFileName(fileName: string, fallbackMime: string = ''): string {
  const clean = fallbackMime.trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream') return clean;
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return clean || 'application/octet-stream';
}

export function validateProfileImageFile(mimeType: string, sizeBytes: number): { valid: boolean; error?: string } {
  const normalized = mimeType.toLowerCase();
  if (!SUPPORTED_PROFILE_IMAGE_MIMES.includes(normalized as (typeof SUPPORTED_PROFILE_IMAGE_MIMES)[number])) {
    return {
      valid: false,
      error: 'Unsupported format. Please upload JPEG, JPG, PNG, WEBP, AVIF, or animated GIF.',
    };
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_PROFILE_IMAGE_BYTES) {
    return {
      valid: false,
      error: 'Image must be 10 MB or smaller.',
    };
  }
  return { valid: true };
}

export function validateMediaAssetUpload(
  mimeType: string,
  sizeBytes: number,
  assetKind: 'emoji' | 'sticker' | 'server'
): { valid: boolean; error?: string } {
  const normalized = mimeType.toLowerCase();
  if (!SUPPORTED_PROFILE_IMAGE_MIMES.includes(normalized as (typeof SUPPORTED_PROFILE_IMAGE_MIMES)[number])) {
    return {
      valid: false,
      error: 'Unsupported format. Supported formats: JPEG, JPG, PNG, WEBP, AVIF, and animated GIF.',
    };
  }
  const limit =
    assetKind === 'emoji'
      ? MAX_EMOJI_BYTES
      : assetKind === 'sticker'
      ? MAX_STICKER_BYTES
      : MAX_PROFILE_IMAGE_BYTES;
  const labelMb = Math.round(limit / (1024 * 1024));
  if (sizeBytes <= 0 || sizeBytes > limit) {
    return {
      valid: false,
      error: `File size must be ${labelMb} MB or smaller.`,
    };
  }
  return { valid: true };
}

export function validateImageMagicBytes(bytes: Uint8Array, claimedMime: string): boolean {
  if (!bytes || bytes.length < 6) return false;
  const mime = claimedMime.toLowerCase();

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (mime === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }

  // JPEG / JPG: FF D8 FF
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  // GIF87a / GIF89a: 47 49 46 38 (37|39) 61
  if (mime === 'image/gif') {
    return (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) &&
      bytes[5] === 0x61
    );
  }

  // WEBP: RIFF....WEBP
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }

  // AVIF: ....ftyp(avif|avis|mif1)
  if (mime === 'image/avif') {
    if (bytes.length < 12) return false;
    const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    return boxType === 'ftyp' && (brand === 'avif' || brand === 'avis' || brand === 'mif1');
  }

  return false;
}

export function detectAnimatedImageBytes(bytes: Uint8Array, mimeType: string): boolean {
  const mime = (mimeType || '').toLowerCase();
  if (!bytes || bytes.length < 12) return false;

  if (mime === 'image/gif') {
    return (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    );
  }

  // APNG: scan PNG chunks before first IDAT for 'acTL' animation control chunk
  if (mime === 'image/png') {
    const isPng =
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a;
    if (!isPng) return false;
    let offset = 8;
    while (offset + 8 <= bytes.length) {
      const length =
        ((bytes[offset] << 24) >>> 0) +
        (bytes[offset + 1] << 16) +
        (bytes[offset + 2] << 8) +
        bytes[offset + 3];
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      if (type === 'acTL') return true;
      if (type === 'IDAT' || type === 'IEND') return false;
      const nextOffset = offset + 12 + length;
      if (nextOffset <= offset) break;
      offset = nextOffset;
    }
    return false;
  }

  // Animated WEBP: check VP8X animation flag or 'ANIM' chunk
  if (mime === 'image/webp') {
    const isRiffWebp =
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;
    if (!isRiffWebp) return false;
    if (
      bytes.length >= 21 &&
      bytes[12] === 0x56 &&
      bytes[13] === 0x50 &&
      bytes[14] === 0x38 &&
      bytes[15] === 0x58 &&
      (bytes[20] & 0x02) !== 0
    ) {
      return true;
    }
    for (let i = 12; i + 4 <= Math.min(bytes.length, 4096); i++) {
      if (
        bytes[i] === 0x41 &&
        bytes[i + 1] === 0x4e &&
        bytes[i + 2] === 0x49 &&
        bytes[i + 3] === 0x4d
      ) {
        return true;
      }
    }
    return false;
  }

  return false;
}

export function validateTagEmojiName(raw: string): {
  valid: boolean;
  name: string;
  cleanName: string;
  error?: string;
} {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > 32) {
    return {
      valid: false,
      name,
      cleanName: name,
      error: 'Custom emoji name must be between 1 and 32 characters.',
    };
  }
  if (!/^[\p{L}\p{N}_\-.\s!+#&()]{1,32}$/u.test(name)) {
    return {
      valid: false,
      name,
      cleanName: name,
      error: 'Emoji name contains invalid characters. Use letters, numbers, spaces, hyphens, or underscores.',
    };
  }
  return { valid: true, name, cleanName: name };
}

export function validateTagEmojiUpload(mimeType: string, sizeBytes: number): { valid: boolean; error?: string } {
  const normalized = mimeType.toLowerCase();
  if (!SUPPORTED_TAG_EMOJI_MIMES.includes(normalized as (typeof SUPPORTED_TAG_EMOJI_MIMES)[number])) {
    return {
      valid: false,
      error: 'Unsupported emoji format. Supported formats: PNG, JPG/JPEG, WEBP, GIF (including animated GIFs), and AVIF.',
    };
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_EMOJI_BYTES) {
    return {
      valid: false,
      error: 'Custom Server Tag emoji must be 4 MB or smaller.',
    };
  }
  return { valid: true };
}

export function validateRoleIconUpload(mimeType: string, sizeBytes: number): { valid: boolean; error?: string } {
  const normalized = mimeType.toLowerCase();
  if (!SUPPORTED_ROLE_ICON_MIMES.includes(normalized as (typeof SUPPORTED_ROLE_ICON_MIMES)[number])) {
    return {
      valid: false,
      error: 'Unsupported role icon format. Supported formats: PNG, JPG/JPEG, WEBP, SVG, and GIF (including animated GIFs).',
    };
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_ROLE_ICON_BYTES) {
    return {
      valid: false,
      error: 'Role badge icon must be 4 MB or smaller.',
    };
  }
  return { valid: true };
}

export function validateSafeSvgBytes(bytes: Uint8Array): { valid: boolean; error?: string } {
  if (!bytes || bytes.length < 12 || bytes.length > MAX_ROLE_ICON_BYTES) {
    return { valid: false, error: 'Invalid or empty SVG payload.' };
  }
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { valid: false, error: 'SVG must be valid UTF-8 XML.' };
  }
  const lower = text.toLowerCase();
  if (!lower.includes('<svg') || !lower.includes('</svg>')) {
    return { valid: false, error: 'Uploaded file does not contain a valid <svg> root element.' };
  }
  const forbiddenPatterns: RegExp[] = [
    /<\s*script\b/i,
    /javascript\s*:/i,
    /vbscript\s*:/i,
    /data\s*:\s*text\/html/i,
    /\bon[a-z]+\s*=/i,
    /<\s*foreignobject\b/i,
    /<\s*iframe\b/i,
    /<\s*embed\b/i,
    /<\s*object\b/i,
  ];
  for (const pattern of forbiddenPatterns) {
    if (pattern.test(text)) {
      return { valid: false, error: 'SVG rejected: scripts, event handlers, and embedded active content are forbidden.' };
    }
  }
  return { valid: true };
}

export function normalizeShortcode(raw: string): string {
  const stripped = raw.trim().toLowerCase().replace(/^:+|:+$/g, '').replace(/[^a-z0-9_-]/g, '_');
  return stripped ? `:${stripped}:` : '';
}

export function validateShortcode(raw: string): { valid: boolean; shortcode: string; name: string; error?: string } {
  const name = raw.trim().toLowerCase().replace(/^:+|:+$/g, '');
  if (name.length < 2 || name.length > 32) {
    return { valid: false, shortcode: '', name, error: 'Emoji shortcode must be 2 to 32 characters.' };
  }
  if (!/^[a-z0-9_-]+$/.test(name)) {
    return {
      valid: false,
      shortcode: '',
      name,
      error: 'Shortcode can only contain lowercase letters, numbers, underscores, and hyphens.',
    };
  }
  return { valid: true, shortcode: `:${name}:`, name };
}

export function validateMessageAttachment(
  fileName: string,
  mimeType: string,
  sizeBytes: number
): { valid: boolean; kind: 'image' | 'video' | 'document' | 'gif' | 'sticker' | 'voice'; error?: string } {
  if (!fileName || fileName.trim().length === 0 || fileName.length > 255) {
    return { valid: false, kind: 'document', error: 'Invalid attachment filename.' };
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_ATTACHMENT_BYTES) {
    return { valid: false, kind: 'document', error: 'Attachment exceeds the 25 MB upload limit.' };
  }
  const lower = inferMimeFromFileName(fileName, mimeType);
  if (lower === 'image/gif') return { valid: true, kind: 'gif' };
  if (lower.startsWith('image/')) return { valid: true, kind: 'image' };
  if (lower.startsWith('video/')) return { valid: true, kind: 'video' };
  if (lower.startsWith('audio/')) return { valid: true, kind: 'voice' };
  return { valid: true, kind: 'document' };
}

export function extractMentions(content: string): string[] {
  const matches = content.match(/@([a-zA-Z0-9_.]{3,32})/g);
  if (!matches) return [];
  const unique = new Set<string>();
  for (const m of matches) {
    unique.add(m.slice(1).toLowerCase());
  }
  return Array.from(unique);
}
