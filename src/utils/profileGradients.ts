export type GradientDirection = 'to bottom' | 'to top' | 'to right' | 'to left' | '135deg';

export interface GradientColorStop {
  color: string; // Normalized uppercase #RRGGBB
  position: number; // Integer 0..100
}

export interface GradientPreset {
  id: string;
  label: string;
  defaultDirection: GradientDirection;
  stops: GradientColorStop[];
}

export const GRADIENT_DIRECTIONS: ReadonlyArray<{
  value: GradientDirection;
  label: string;
  shortLabel: string;
}> = [
  { value: 'to bottom', label: 'Top to Bottom', shortLabel: 'Top → Bottom' },
  { value: 'to top', label: 'Bottom to Top', shortLabel: 'Bottom → Top' },
  { value: 'to right', label: 'Left to Right', shortLabel: 'Left → Right' },
  { value: 'to left', label: 'Right to Left', shortLabel: 'Right → Left' },
  { value: '135deg', label: 'Diagonal', shortLabel: 'Diagonal ↘' },
];

export const DEFAULT_GRADIENT_PRESET_ID = 'happer-solar';
export const DEFAULT_GRADIENT_DIRECTION: GradientDirection = '135deg';

export const PROFILE_GRADIENT_PRESETS: ReadonlyArray<GradientPreset> = [
  {
    id: 'happer-solar',
    label: 'Happer Yellow',
    defaultDirection: '135deg',
    stops: [
      { color: '#FCCD31', position: 0 },
      { color: '#FFE066', position: 52 },
      { color: '#EBB915', position: 100 },
    ],
  },
  {
    id: 'blue-white',
    label: 'Blue → White',
    defaultDirection: 'to bottom',
    stops: [
      { color: '#1D4ED8', position: 0 },
      { color: '#60A5FA', position: 48 },
      { color: '#DBEAFE', position: 80 },
      { color: '#FFFFFF', position: 100 },
    ],
  },
  {
    id: 'purple-pink',
    label: 'Purple → Pink',
    defaultDirection: '135deg',
    stops: [
      { color: '#6D28D9', position: 0 },
      { color: '#A855F7', position: 50 },
      { color: '#F472B6', position: 100 },
    ],
  },
  {
    id: 'gold-yellow',
    label: 'Gold → Yellow',
    defaultDirection: '135deg',
    stops: [
      { color: '#CA8A04', position: 0 },
      { color: '#EBB915', position: 48 },
      { color: '#FCCD31', position: 100 },
    ],
  },
  {
    id: 'black-dark-grey',
    label: 'Black → Dark Grey',
    defaultDirection: 'to bottom',
    stops: [
      { color: '#09090B', position: 0 },
      { color: '#18181B', position: 50 },
      { color: '#3F3F46', position: 100 },
    ],
  },
  {
    id: 'red-orange',
    label: 'Red → Orange',
    defaultDirection: '135deg',
    stops: [
      { color: '#B91C1C', position: 0 },
      { color: '#EF4444', position: 48 },
      { color: '#FB923C', position: 100 },
    ],
  },
  {
    id: 'cyan-blue',
    label: 'Cyan → Blue',
    defaultDirection: '135deg',
    stops: [
      { color: '#06B6D4', position: 0 },
      { color: '#0284C7', position: 50 },
      { color: '#1D4ED8', position: 100 },
    ],
  },
  {
    id: 'pink-purple',
    label: 'Pink → Purple',
    defaultDirection: '135deg',
    stops: [
      { color: '#EC4899', position: 0 },
      { color: '#A855F7', position: 52 },
      { color: '#4F46E5', position: 100 },
    ],
  },
  {
    id: 'green-turquoise',
    label: 'Green → Turquoise',
    defaultDirection: '135deg',
    stops: [
      { color: '#059669', position: 0 },
      { color: '#10B981', position: 48 },
      { color: '#2DD4BF', position: 100 },
    ],
  },
  {
    id: 'sunset',
    label: 'Sunset Gradient',
    defaultDirection: '135deg',
    stops: [
      { color: '#BE123C', position: 0 },
      { color: '#F43F5E', position: 34 },
      { color: '#F97316', position: 68 },
      { color: '#FBBF24', position: 100 },
    ],
  },
  {
    id: 'ocean',
    label: 'Ocean Gradient',
    defaultDirection: 'to bottom',
    stops: [
      { color: '#082F49', position: 0 },
      { color: '#0369A1', position: 42 },
      { color: '#06B6D4', position: 76 },
      { color: '#A5F3FC', position: 100 },
    ],
  },
  {
    id: 'midnight',
    label: 'Midnight Gradient',
    defaultDirection: 'to bottom',
    stops: [
      { color: '#020617', position: 0 },
      { color: '#0F172A', position: 38 },
      { color: '#1E1B4B', position: 72 },
      { color: '#312E81', position: 100 },
    ],
  },
  {
    id: 'aurora',
    label: 'Aurora Gradient',
    defaultDirection: '135deg',
    stops: [
      { color: '#064E3B', position: 0 },
      { color: '#0D9488', position: 36 },
      { color: '#0284C7', position: 70 },
      { color: '#6366F1', position: 100 },
    ],
  },
  {
    id: 'pastel',
    label: 'Pastel Gradient',
    defaultDirection: '135deg',
    stops: [
      { color: '#FCE7F3', position: 0 },
      { color: '#F3E8FF', position: 36 },
      { color: '#E0F2FE', position: 70 },
      { color: '#CCFBF1', position: 100 },
    ],
  },
  {
    id: 'royal',
    label: 'Royal Gradient',
    defaultDirection: '135deg',
    stops: [
      { color: '#1E1B4B', position: 0 },
      { color: '#581C87', position: 44 },
      { color: '#9333EA', position: 76 },
      { color: '#D97706', position: 100 },
    ],
  },
  {
    id: 'crimson-velvet',
    label: 'Crimson Velvet',
    defaultDirection: '135deg',
    stops: [
      { color: '#450A0A', position: 0 },
      { color: '#991B1B', position: 52 },
      { color: '#F43F5E', position: 100 },
    ],
  },
];

export function isValidGradientDirection(dir: unknown): dir is GradientDirection {
  return (
    dir === 'to bottom' ||
    dir === 'to top' ||
    dir === 'to right' ||
    dir === 'to left' ||
    dir === '135deg'
  );
}

/**
 * Validates and normalizes #RGB or #RRGGBB (with or without leading '#') into uppercase #RRGGBB.
 * Returns null if invalid.
 */
export function normalizeHexColor(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[0];
    const g = trimmed[1];
    const b = trimmed[2];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toUpperCase()}`;
  }
  return null;
}

export function clampStopPosition(pos: number): number {
  if (!Number.isFinite(pos)) return 0;
  return Math.max(0, Math.min(100, Math.round(pos)));
}

function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHexColor(hex) || '#FCCD31';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  return [r, g, b];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

/**
 * Perceptually uniform OKLab color interpolation to prevent muddy gray midpoints or visible banding.
 */
export function interpolateOklabHex(hexA: string, hexB: string, t: number): string {
  const ratio = Math.max(0, Math.min(1, t));
  const [sr1, sg1, sb1] = hexToRgb(hexA);
  const [sr2, sg2, sb2] = hexToRgb(hexB);

  const toOklab = (sr: number, sg: number, sb: number): [number, number, number] => {
    const r = srgbToLinear(sr);
    const g = srgbToLinear(sg);
    const b = srgbToLinear(sb);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };

  const [L1, a1, b1] = toOklab(sr1, sg1, sb1);
  const [L2, a2, b2] = toOklab(sr2, sg2, sb2);
  const L = L1 + (L2 - L1) * ratio;
  const a = a1 + (a2 - a1) * ratio;
  const b = b1 + (b2 - b1) * ratio;

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  const lr = +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const lg = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const lb = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;

  return rgbToHex(linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb));
}

export function sanitizeGradientStops(stops: ReadonlyArray<{ color: string; position: number }>): GradientColorStop[] {
  const valid: GradientColorStop[] = [];
  for (const s of stops) {
    if (!s) continue;
    const norm = normalizeHexColor(s.color);
    if (!norm) continue;
    valid.push({ color: norm, position: clampStopPosition(s.position) });
    if (valid.length >= 6) break;
  }
  if (valid.length < 2) {
    return [...PROFILE_GRADIENT_PRESETS[0].stops];
  }
  return valid.sort((a, b) => a.position - b.position);
}

/**
 * Generates a smooth, anti-banded CSS linear-gradient string with OKLab midpoint interpolation.
 */
export function buildSmoothCssGradient(
  direction: GradientDirection,
  rawStops: ReadonlyArray<{ color: string; position: number }>
): string {
  const safeDir: GradientDirection = isValidGradientDirection(direction) ? direction : DEFAULT_GRADIENT_DIRECTION;
  const stops = sanitizeGradientStops(rawStops);

  const expanded: GradientColorStop[] = [];
  for (let i = 0; i < stops.length; i++) {
    const curr = stops[i];
    expanded.push(curr);
    if (i < stops.length - 1) {
      const next = stops[i + 1];
      const gap = next.position - curr.position;
      if (gap >= 28 && curr.color !== next.color) {
        const midPos = Math.round(curr.position + gap * 0.5);
        const midColor = interpolateOklabHex(curr.color, next.color, 0.5);
        expanded.push({ color: midColor, position: midPos });
      }
    }
  }

  const stopParts = expanded.map((s) => `${s.color} ${s.position}%`).join(', ');
  return `linear-gradient(${safeDir}, ${stopParts})`;
}

export function getPresetById(presetId: string | undefined | null): GradientPreset | undefined {
  if (!presetId) return undefined;
  return PROFILE_GRADIENT_PRESETS.find((p) => p.id === presetId);
}

export function getDefaultProfileGradientState(): {
  presetId: string;
  isCustom: boolean;
  direction: GradientDirection;
  stops: GradientColorStop[];
  css: string;
} {
  const preset = PROFILE_GRADIENT_PRESETS[0];
  const stops = preset.stops.map((s) => ({ ...s }));
  return {
    presetId: preset.id,
    isCustom: false,
    direction: preset.defaultDirection,
    stops,
    css: buildSmoothCssGradient(preset.defaultDirection, stops),
  };
}

/**
 * Encodes user color stops as a compact non-JSON token string for Firestore (`#RRGGBB@pos|#RRGGBB@pos`).
 */
export function serializeGradientStopsSpec(stops: ReadonlyArray<{ color: string; position: number }>): string {
  const clean = sanitizeGradientStops(stops);
  return clean
    .slice(0, 6)
    .map((s) => `${s.color}@${s.position}`)
    .join('|')
    .slice(0, 256);
}

export function deserializeGradientStopsSpec(spec: string | undefined | null): GradientColorStop[] | null {
  if (!spec || typeof spec !== 'string') return null;
  const parts = spec.split('|').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 8) return null;
  const parsed: GradientColorStop[] = [];
  for (const part of parts) {
    const [hexPart, posPart] = part.split('@');
    const norm = normalizeHexColor(hexPart || '');
    const pos = Number(posPart);
    if (!norm || !Number.isFinite(pos)) return null;
    parsed.push({ color: norm, position: clampStopPosition(pos) });
  }
  return parsed.length >= 2 ? parsed : null;
}

/**
 * Parses an existing CSS linear-gradient string (including legacy presets) into direction + stops.
 */
export function parseCssLinearGradient(css: string | undefined | null): {
  direction: GradientDirection;
  stops: GradientColorStop[];
} {
  if (!css || typeof css !== 'string') {
    const def = getDefaultProfileGradientState();
    return { direction: def.direction, stops: def.stops };
  }

  let direction: GradientDirection = DEFAULT_GRADIENT_DIRECTION;
  const dirMatch = css.match(/linear-gradient\(\s*(to bottom|to top|to right|to left|135deg)/i);
  if (dirMatch) {
    const lower = dirMatch[1].toLowerCase();
    if (isValidGradientDirection(lower)) {
      direction = lower;
    }
  }

  const stopRegex = /(#[0-9a-fA-F]{3,6})\s*(\d{1,3})?%?/g;
  const rawMatches: Array<{ color: string; pos?: number }> = [];
  let match: RegExpExecArray | null = stopRegex.exec(css);
  while (match !== null) {
    const norm = normalizeHexColor(match[1]);
    if (norm) {
      rawMatches.push({
        color: norm,
        pos: match[2] !== undefined ? clampStopPosition(Number(match[2])) : undefined,
      });
    }
    match = stopRegex.exec(css);
  }

  if (rawMatches.length < 2) {
    const def = getDefaultProfileGradientState();
    return { direction, stops: def.stops };
  }

  const stops: GradientColorStop[] = rawMatches.slice(0, 6).map((m, idx, arr) => ({
    color: m.color,
    position: m.pos !== undefined ? m.pos : Math.round((idx / (arr.length - 1)) * 100),
  }));

  return { direction, stops: sanitizeGradientStops(stops) };
}

/**
 * Resolves full editor state from a UserProfileData record, preserving custom stops or matching preset.
 */
export function resolveUserGradientState(user: {
  profileGradient?: string;
  gradientPresetId?: string;
  gradientDirection?: GradientDirection;
  gradientIsCustom?: boolean;
  gradientStops?: ReadonlyArray<{ color: string; position: number }>;
}): {
  presetId: string | null;
  isCustom: boolean;
  direction: GradientDirection;
  stops: GradientColorStop[];
  css: string;
} {
  if (user.gradientIsCustom && user.gradientStops && user.gradientStops.length >= 2) {
    const dir = isValidGradientDirection(user.gradientDirection) ? user.gradientDirection : DEFAULT_GRADIENT_DIRECTION;
    const stops = sanitizeGradientStops(user.gradientStops);
    return {
      presetId: null,
      isCustom: true,
      direction: dir,
      stops,
      css: user.profileGradient || buildSmoothCssGradient(dir, stops),
    };
  }

  const normalizedPresetId =
    user.gradientPresetId === 'mastodon-solar'
      ? 'happer-solar'
      : user.gradientPresetId === 'orange-yellow'
      ? 'gold-yellow'
      : user.gradientPresetId;
  const knownPreset = getPresetById(normalizedPresetId);
  if (knownPreset) {
    const dir = isValidGradientDirection(user.gradientDirection)
      ? user.gradientDirection
      : knownPreset.defaultDirection;
    const stops = knownPreset.stops.map((s) => ({ ...s }));
    const usesLegacySolar =
      user.gradientPresetId === 'mastodon-solar' ||
      (typeof user.profileGradient === 'string' && user.profileGradient.includes('#FF6900'));
    return {
      presetId: knownPreset.id,
      isCustom: false,
      direction: dir,
      stops,
      css: !usesLegacySolar && user.profileGradient ? user.profileGradient : buildSmoothCssGradient(dir, stops),
    };
  }

  // Fallback for legacy saved CSS strings
  const parsed = parseCssLinearGradient(user.profileGradient);
  const matchedPreset = PROFILE_GRADIENT_PRESETS.find(
    (p) =>
      p.stops[0].color === parsed.stops[0]?.color &&
      p.stops[p.stops.length - 1].color === parsed.stops[parsed.stops.length - 1]?.color
  );

  return {
    presetId: matchedPreset ? matchedPreset.id : null,
    isCustom: !matchedPreset,
    direction: parsed.direction,
    stops: matchedPreset ? matchedPreset.stops.map((s) => ({ ...s })) : parsed.stops,
    css: user.profileGradient || buildSmoothCssGradient(parsed.direction, parsed.stops),
  };
}

export function getRelativeLuminance(hex: string): number {
  const [sr, sg, sb] = hexToRgb(hex);
  const r = srgbToLinear(sr);
  const g = srgbToLinear(sg);
  const b = srgbToLinear(sb);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function sampleGradientColorAt(stops: ReadonlyArray<GradientColorStop>, posPct: number): string {
  if (stops.length === 0) return '#FCCD31';
  if (posPct <= stops[0].position) return stops[0].color;
  const last = stops[stops.length - 1];
  if (posPct >= last.position) return last.color;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (posPct >= a.position && posPct <= b.position) {
      const span = b.position - a.position;
      if (span <= 0) return a.color;
      return interpolateOklabHex(a.color, b.color, (posPct - a.position) / span);
    }
  }
  return last.color;
}

export interface ProfileGradientContrastTokens {
  isLight: boolean;
  averageLuminance: number;
  luminanceSpread: number;
  primaryTextColor: string;
  secondaryTextColor: string;
  mutedTextColor: string;
  infoSurfaceBackground: string;
  infoSurfaceBorder: string;
  avatarHaloBackground: string;
  avatarHaloRing: string;
  badgeSurfaceBackground: string;
  badgeSurfaceBorder: string;
}

/**
 * Computes WCAG-aware adaptive text & surface tokens for a profile card backed by any gradient.
 * Samples the lower/content region where display name, @username, bio, and badges sit.
 */
export function resolveProfileGradientContrast(
  cssOrStops: string | ReadonlyArray<{ color: string; position: number }>,
  explicitDirection?: GradientDirection
): ProfileGradientContrastTokens {
  let direction: GradientDirection = explicitDirection || DEFAULT_GRADIENT_DIRECTION;
  let stops: GradientColorStop[];

  if (typeof cssOrStops === 'string') {
    const parsed = parseCssLinearGradient(cssOrStops);
    if (!explicitDirection) direction = parsed.direction;
    stops = parsed.stops;
  } else {
    stops = sanitizeGradientStops(cssOrStops);
  }

  // Sample positions corresponding to the lower 62% of the card where profile text & bio live
  let samplePositions: number[];
  if (direction === 'to bottom') {
    samplePositions = [42, 62, 82, 96];
  } else if (direction === 'to top') {
    samplePositions = [58, 38, 18, 4];
  } else if (direction === '135deg') {
    samplePositions = [35, 55, 75, 92];
  } else {
    // Horizontal ('to right' / 'to left') spans 0..100 across the text width
    samplePositions = [12, 38, 62, 88];
  }

  const luminances = samplePositions.map((p) => getRelativeLuminance(sampleGradientColorAt(stops, p)));
  const avgLum = luminances.reduce((sum, v) => sum + v, 0) / luminances.length;
  const minLum = Math.min(...luminances);
  const maxLum = Math.max(...luminances);
  const spread = maxLum - minLum;

  // Choose dark ink on luminous/light gradients (e.g. Blue -> White, Pastel, Yellow) and crisp white on dark/vivid gradients
  const isLight = avgLum >= 0.42;

  // Increase frosted scrim opacity automatically when gradient has high contrast spread (e.g. left-to-right black->white) or mid-tone luminance
  const highSpreadOrMid = spread > 0.32 || (avgLum > 0.24 && avgLum < 0.62);

  if (isLight) {
    const alpha = highSpreadOrMid ? 0.72 : 0.48;
    return {
      isLight: true,
      averageLuminance: avgLum,
      luminanceSpread: spread,
      primaryTextColor: '#0F172A',
      secondaryTextColor: 'rgba(15, 23, 42, 0.82)',
      mutedTextColor: 'rgba(15, 23, 42, 0.68)',
      infoSurfaceBackground: `rgba(255, 255, 255, ${alpha})`,
      infoSurfaceBorder: 'rgba(15, 23, 42, 0.10)',
      avatarHaloBackground: 'rgba(255, 255, 255, 0.94)',
      avatarHaloRing: '0 4px 16px rgba(15, 23, 42, 0.14), 0 0 0 2px rgba(255, 255, 255, 0.95)',
      badgeSurfaceBackground: 'rgba(255, 255, 255, 0.86)',
      badgeSurfaceBorder: 'rgba(15, 23, 42, 0.14)',
    };
  }

  const alpha = highSpreadOrMid ? 0.56 : 0.34;
  return {
    isLight: false,
    averageLuminance: avgLum,
    luminanceSpread: spread,
    primaryTextColor: '#FFFFFF',
    secondaryTextColor: 'rgba(255, 255, 255, 0.90)',
    mutedTextColor: 'rgba(255, 255, 255, 0.74)',
    infoSurfaceBackground: `rgba(9, 9, 11, ${alpha})`,
    infoSurfaceBorder: 'rgba(255, 255, 255, 0.16)',
    avatarHaloBackground: 'rgba(15, 23, 42, 0.88)',
    avatarHaloRing: '0 6px 20px rgba(0, 0, 0, 0.38), 0 0 0 2px rgba(255, 255, 255, 0.26)',
    badgeSurfaceBackground: 'rgba(9, 9, 11, 0.62)',
    badgeSurfaceBorder: 'rgba(255, 255, 255, 0.22)',
  };
}
