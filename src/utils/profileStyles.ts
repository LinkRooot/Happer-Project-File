import type {
  AvatarDecorationStyle,
  BannerDecorationStyle,
  DisplayFontName,
  NameEffectName,
  NamePlateStyle,
} from '../types/mastodon';

export const DISPLAY_FONTS: DisplayFontName[] = [
  'GG SANS',
  'Tempo',
  'Jellybean',
  'Monkey Bars',
  'Sakura',
  'Modern',
  '8Bit',
  'Mainframe',
  'Vampyre',
  'Etna',
];

export const NAME_EFFECTS: NameEffectName[] = [
  'Solid',
  'Gradient',
  'Neon',
  'Toon',
  'Gummy',
  'Prism',
  'Aurora',
  'Chrome',
];

export const NAME_PLATES: NamePlateStyle[] = [
  'None',
  'Liquid Sunset',
  'Solar Flare',
  'Frosted Quartz',
  'Obsidian Ember',
  'Sakura Mist',
  'Cyber Grid',
];

export interface NameColorPreset {
  label: string;
  value: string;
}

export const NAME_COLOR_PRESETS: NameColorPreset[] = [
  { label: 'Default', value: '' },
  { label: 'Happer Gold', value: '#FCCD31' },
  { label: 'Rose Coral', value: '#F43F5E' },
  { label: 'Electric Violet', value: '#8B5CF6' },
  { label: 'Sky Cyan', value: '#06B6D4' },
  { label: 'Emerald Mint', value: '#10B981' },
  { label: 'Amber Gold', value: '#F59E0B' },
  { label: 'Crimson', value: '#DC2626' },
  { label: 'Royal Indigo', value: '#4F46E5' },
  { label: 'Hot Pink', value: '#EC4899' },
  { label: 'Ice Silver', value: '#94A3B8' },
  { label: 'Obsidian Ink', value: '#0F172A' },
];

export function normalizeNameColor(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].toUpperCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const fullMatch = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (fullMatch) {
    return `#${fullMatch[1].toUpperCase()}`;
  }
  return '';
}

export interface AvatarDecorationCatalogItem {
  label: AvatarDecorationStyle;
  imageUrl?: string;
  ringClass?: string;
  isImage: boolean;
}

export const AVATAR_DECORATION_CATALOG: AvatarDecorationCatalogItem[] = [
  { label: 'None', ringClass: '', isImage: false },
  // 43 Uploaded Animated & Custom PNG/APNG Avatar Decorations
  { label: '28 Years Later', imageUrl: '/assets/aistudio/28_years_later_cdb29e69.png', isImage: true },
  { label: 'A Hint of Clove', imageUrl: '/assets/aistudio/a_hint_of_clove_0fe9f273.png', isImage: true },
  { label: 'Angry', imageUrl: '/assets/aistudio/angry_efca9610.png', isImage: true },
  { label: "Atsu's Mask", imageUrl: '/assets/aistudio/atsus_mask_93dae498.png', isImage: true },
  { label: 'Beach Hat', imageUrl: '/assets/aistudio/beach_hat_ce5c9c8d.png', isImage: true },
  { label: 'Beamchop', imageUrl: '/assets/aistudio/beamchop_39e396cf.png', isImage: true },
  { label: 'BF Soldier Helmet', imageUrl: '/assets/aistudio/bf_soldier_helmet_14172e42.png', isImage: true },
  { label: 'Blade Storm', imageUrl: '/assets/aistudio/blade_storm_c1a96150.png', isImage: true },
  { label: 'Bloodthirsty', imageUrl: '/assets/aistudio/bloodthirsty_080c1ef0.png', isImage: true },
  { label: 'Blue Shine Helmet', imageUrl: '/assets/aistudio/blue_shine_helmet_240fee6e.png', isImage: true },
  { label: 'Blueberry Jam', imageUrl: '/assets/aistudio/blueberry_jam_03dd6cb4.png', isImage: true },
  { label: 'Box Blue Yellow', imageUrl: '/assets/aistudio/box_blue_yellow_f7b9a5cb.png', isImage: true },
  { label: 'Brass Beats', imageUrl: '/assets/aistudio/brass_beats_27ea6a37.png', isImage: true },
  { label: 'Cammy', imageUrl: '/assets/aistudio/cammy_c76846a0.png', isImage: true },
  { label: 'Cat Onesie', imageUrl: '/assets/aistudio/cat_onesie_9bf4652b.png', isImage: true },
  { label: 'Cattiva', imageUrl: '/assets/aistudio/cattiva_b36f70af.png', isImage: true },
  { label: 'Chewbert', imageUrl: '/assets/aistudio/chewbert_7781ecb9.png', isImage: true },
  { label: 'Chillet', imageUrl: '/assets/aistudio/chillet_d4a96623.png', isImage: true },
  { label: 'Chomp Chomp', imageUrl: '/assets/aistudio/chomp_chomp_ae54b980.png', isImage: true },
  { label: 'Chun-Li', imageUrl: '/assets/aistudio/chun_li_ec54efbb.png', isImage: true },
  { label: 'City Walls', imageUrl: '/assets/aistudio/city_walls_2f3f51b2.png', isImage: true },
  { label: 'Cosy Deer', imageUrl: '/assets/aistudio/cosy_deer_3a777985.png', isImage: true },
  { label: "Death's Edge", imageUrl: '/assets/aistudio/deaths_edge_930208af.png', isImage: true },
  { label: "Dragon's Smile", imageUrl: '/assets/aistudio/dragons_smile_a87e6afa.png', isImage: true },
  { label: 'Fuchsia Agent', imageUrl: '/assets/aistudio/fuchsia_agent_ec6483ef.png', isImage: true },
  { label: 'G-Toilet', imageUrl: '/assets/aistudio/g_toilet_32341d22.png', isImage: true },
  { label: 'Glorio', imageUrl: '/assets/aistudio/glorio_04ddb477.png', isImage: true },
  { label: 'Glowing Runes', imageUrl: '/assets/aistudio/glowing_runes_448e2ea5.png', isImage: true },
  { label: 'Hood Crimson', imageUrl: '/assets/aistudio/hood_crimson_2913aecf.png', isImage: true },
  { label: 'Hood Dark', imageUrl: '/assets/aistudio/hood_dark_bf4f61a9.png', isImage: true },
  { label: 'How To Train Your Dragon', imageUrl: '/assets/aistudio/how_to_train_your_dragon_50a6ac1a.png', isImage: true },
  { label: "Jack-o'-Lantern", imageUrl: '/assets/aistudio/jack_o_lantern_623d2117.png', isImage: true },
  { label: 'Kabuto', imageUrl: '/assets/aistudio/kabuto_bd0b1c7a.png', isImage: true },
  { label: 'Katsuki Bakugo', imageUrl: '/assets/aistudio/katsuki_bakugo_550bdde3.png', isImage: true },
  { label: 'Ken', imageUrl: '/assets/aistudio/ken_0852d02a.png', isImage: true },
  { label: 'Nibbles', imageUrl: '/assets/aistudio/nibbles_ac1f13c7.png', isImage: true },
  { label: 'Nom Kitty', imageUrl: '/assets/aistudio/nom_kitty_cd63a6db.png', isImage: true },
  { label: 'Oni Mask', imageUrl: '/assets/aistudio/oni_mask_d17d1e58.png', isImage: true },
  { label: 'Red Mana', imageUrl: '/assets/aistudio/red_mana_7565232f.png', isImage: true },
  { label: "Reyna's Leer", imageUrl: '/assets/aistudio/reynas_leer_6b46f9a1.png', isImage: true },
  { label: 'Rift Butterfly', imageUrl: '/assets/aistudio/rift_butterfly_cb46bc76.png', isImage: true },
  { label: 'Wingman Boba', imageUrl: '/assets/aistudio/wingman_boba_c72cc962.png', isImage: true },
  { label: 'Yunara', imageUrl: '/assets/aistudio/yunara_4084040b.png', isImage: true },
  // Classic Ring Styles
  {
    label: 'Liquid Halo',
    ringClass: 'ring-2 ring-[#FCCD31] ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    isImage: false,
  },
  {
    label: 'Amber Orbit',
    ringClass: 'ring-2 ring-amber-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    isImage: false,
  },
  {
    label: 'Crystal Ring',
    ringClass: 'ring-2 ring-sky-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    isImage: false,
  },
  {
    label: 'Prism Spark',
    ringClass: 'ring-2 ring-pink-500 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    isImage: false,
  },
  {
    label: 'Sakura Petals',
    ringClass: 'ring-2 ring-rose-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    isImage: false,
  },
  {
    label: 'Pixel Frame',
    ringClass: 'rounded-lg ring-2 ring-[#FCCD31]',
    isImage: false,
  },
];

export const AVATAR_DECORATIONS: AvatarDecorationStyle[] = AVATAR_DECORATION_CATALOG.map((d) => d.label);

const DECORATION_MAP = new Map<string, AvatarDecorationCatalogItem>(
  AVATAR_DECORATION_CATALOG.map((item) => [item.label.toLowerCase(), item])
);

export function getAvatarDecorationAsset(style?: string): AvatarDecorationCatalogItem | undefined {
  if (!style) return undefined;
  return DECORATION_MAP.get(style.trim().toLowerCase());
}

export const BANNER_DECORATIONS: BannerDecorationStyle[] = [
  'None',
  'Glass Waves',
  'Solar Rays',
  'Starlight',
  'Scanlines',
  'Blossom Drift',
];

export function getDisplayFontClass(font: DisplayFontName): string {
  switch (font) {
    case 'GG SANS':
      return 'font-display-gg';
    case 'Tempo':
      return 'font-display-tempo';
    case 'Jellybean':
      return 'font-display-jellybean';
    case 'Monkey Bars':
      return 'font-display-monkey';
    case 'Sakura':
      return 'font-display-sakura';
    case 'Modern':
      return 'font-display-modern';
    case '8Bit':
      return 'font-display-8bit';
    case 'Mainframe':
      return 'font-display-mainframe';
    case 'Vampyre':
      return 'font-display-vampyre';
    case 'Etna':
      return 'font-display-etna';
    default:
      return 'font-display-gg';
  }
}

export function getNameEffectClass(effect: NameEffectName): string {
  switch (effect) {
    case 'Solid':
      return 'name-effect-solid';
    case 'Gradient':
      return 'name-effect-gradient';
    case 'Neon':
      return 'name-effect-neon';
    case 'Toon':
      return 'name-effect-toon';
    case 'Gummy':
      return 'name-effect-gummy';
    case 'Prism':
      return 'name-effect-prism';
    case 'Aurora':
      return 'name-effect-aurora';
    case 'Chrome':
      return 'name-effect-chrome';
    default:
      return 'name-effect-solid';
  }
}

export function getNamePlateClass(plate: NamePlateStyle): string {
  switch (plate) {
    case 'Liquid Sunset':
      return 'bg-gradient-to-r from-[#FCCD31]/20 via-amber-400/20 to-rose-400/20 border border-[#FCCD31]/30';
    case 'Solar Flare':
      return 'bg-gradient-to-r from-[#FCCD31]/35 to-[#FFE066]/25 border border-[#FCCD31]/55';
    case 'Frosted Quartz':
      return 'bg-white/60 dark:bg-white/10 backdrop-blur-md border border-neutral-200/80 dark:border-white/20';
    case 'Obsidian Ember':
      return 'bg-neutral-900/90 text-white border border-[#FCCD31]/50';
    case 'Sakura Mist':
      return 'bg-gradient-to-r from-pink-400/20 via-rose-300/20 to-[#FFE066]/25 border border-pink-400/30';
    case 'Cyber Grid':
      return 'bg-gradient-to-r from-cyan-500/15 via-indigo-500/15 to-[#FCCD31]/15 border border-cyan-400/30';
    default:
      return '';
  }
}
