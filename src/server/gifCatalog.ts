import type { ExternalGifItem } from '../types/mastodon.ts';

interface CacheBucket {
  expiresAt: number;
  items: ExternalGifItem[];
}

const gifCache = new Map<string, CacheBucket>();
const CACHE_TTL_MS = 5 * 60 * 1000;

function makeAnimatedSceneDataUrl(
  title: string,
  subtitle: string,
  colorA: string,
  colorB: string,
  emojiA: string,
  emojiB: string
): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${colorA}">
          <animate attributeName="stop-color" values="${colorA};${colorB};${colorA}" dur="3.2s" repeatCount="indefinite"/>
        </stop>
        <stop offset="100%" stop-color="${colorB}">
          <animate attributeName="stop-color" values="${colorB};${colorA};${colorB}" dur="3.2s" repeatCount="indefinite"/>
        </stop>
      </linearGradient>
    </defs>
    <rect width="320" height="220" rx="24" fill="url(#bg)"/>
    <circle cx="64" cy="54" r="34" fill="#ffffff" fill-opacity="0.14">
      <animate attributeName="r" values="28;42;28" dur="2.2s" repeatCount="indefinite"/>
    </circle>
    <circle cx="262" cy="160" r="44" fill="#ffffff" fill-opacity="0.12">
      <animate attributeName="r" values="44;28;44" dur="2.6s" repeatCount="indefinite"/>
    </circle>
    <g transform="translate(116,96)">
      <animateTransform attributeName="transform" type="translate" values="112,98;112,80;112,98" dur="1.1s" repeatCount="indefinite"/>
      <text x="0" y="0" text-anchor="middle" font-size="56" font-family="system-ui, sans-serif">${emojiA}</text>
    </g>
    <g transform="translate(208,96)">
      <animateTransform attributeName="transform" type="translate" values="208,82;208,100;208,82" dur="1.1s" repeatCount="indefinite"/>
      <text x="0" y="0" text-anchor="middle" font-size="50" font-family="system-ui, sans-serif">${emojiB}</text>
    </g>
    <rect x="20" y="156" width="280" height="46" rx="14" fill="#090d16" fill-opacity="0.72"/>
    <text x="160" y="178" text-anchor="middle" fill="#ffffff" font-size="16" font-weight="800" font-family="system-ui, sans-serif">${title}</text>
    <text x="160" y="195" text-anchor="middle" fill="#cbd5e1" font-size="11" font-weight="600" font-family="system-ui, sans-serif">${subtitle}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const CURATED_GIFS: Array<ExternalGifItem & { keywords: string[] }> = [
  {
    id: 'cur_hype_fire',
    title: 'Maximum Hype!',
    previewUrl: makeAnimatedSceneDataUrl('MAXIMUM HYPE', 'Let’s gooo!', '#FCCD31', '#EF4444', '🔥', '🚀'),
    url: makeAnimatedSceneDataUrl('MAXIMUM HYPE', 'Let’s gooo!', '#FCCD31', '#EF4444', '🔥', '🚀'),
    width: 320,
    height: 220,
    category: 'Reactions',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['hype', 'fire', 'rocket', 'excited', 'lets go', 'trending'],
  },
  {
    id: 'cur_happy_dance',
    title: 'Happy Celebration Dance',
    previewUrl: makeAnimatedSceneDataUrl('HAPPY VIBES', 'Pure joy!', '#10B981', '#F59E0B', '😄', '🎉'),
    url: makeAnimatedSceneDataUrl('HAPPY VIBES', 'Pure joy!', '#10B981', '#F59E0B', '😄', '🎉'),
    width: 320,
    height: 220,
    category: 'Happy',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['happy', 'smile', 'joy', 'dance', 'yay', 'trending'],
  },
  {
    id: 'cur_gg_victory',
    title: 'GG WP Victory!',
    previewUrl: makeAnimatedSceneDataUrl('GG WELL PLAYED', 'Victory Royale', '#6366F1', '#EC4899', '🏆', '🎮'),
    url: makeAnimatedSceneDataUrl('GG WELL PLAYED', 'Victory Royale', '#6366F1', '#EC4899', '🏆', '🎮'),
    width: 320,
    height: 220,
    category: 'Gaming',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['gg', 'gaming', 'win', 'victory', 'trophy', 'clutch'],
  },
  {
    id: 'cur_applause_clap',
    title: 'Standing Ovation',
    previewUrl: makeAnimatedSceneDataUrl('BRAVO!', 'Standing ovation', '#F59E0B', '#FCCD31', '👏', '✨'),
    url: makeAnimatedSceneDataUrl('BRAVO!', 'Standing ovation', '#F59E0B', '#FCCD31', '👏', '✨'),
    width: 320,
    height: 220,
    category: 'Celebrate',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['clap', 'applause', 'bravo', 'congrats', 'celebrate', 'trending'],
  },
  {
    id: 'cur_mind_blown',
    title: 'Mind Blown!',
    previewUrl: makeAnimatedSceneDataUrl('MIND BLOWN', 'Wait, seriously?!', '#8B5CF6', '#0EA5E9', '🤯', '🌌'),
    url: makeAnimatedSceneDataUrl('MIND BLOWN', 'Wait, seriously?!', '#8B5CF6', '#0EA5E9', '🤯', '🌌'),
    width: 320,
    height: 220,
    category: 'Reactions',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['mind blown', 'shocked', 'wow', 'whoa', 'omg', 'reactions'],
  },
  {
    id: 'cur_laugh_lol',
    title: 'Rolling on the Floor',
    previewUrl: makeAnimatedSceneDataUrl('TOO FUNNY', 'Can’t stop laughing', '#FACC15', '#FCCD31', '😂', '🤣'),
    url: makeAnimatedSceneDataUrl('TOO FUNNY', 'Can’t stop laughing', '#FACC15', '#FCCD31', '😂', '🤣'),
    width: 320,
    height: 220,
    category: 'Reactions',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['lol', 'lmao', 'funny', 'laugh', 'haha', 'rofl', 'trending'],
  },
  {
    id: 'cur_ship_it',
    title: 'Ship It to Production!',
    previewUrl: makeAnimatedSceneDataUrl('SHIP IT!', 'Zero errors, all green', '#0EA5E9', '#10B981', '🚢', '✅'),
    url: makeAnimatedSceneDataUrl('SHIP IT!', 'Zero errors, all green', '#0EA5E9', '#10B981', '🚢', '✅'),
    width: 320,
    height: 220,
    category: 'Coding',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['ship', 'code', 'deploy', 'coding', 'approved', 'lgtm'],
  },
  {
    id: 'cur_wave_hello',
    title: 'Warm Hello Wave',
    previewUrl: makeAnimatedSceneDataUrl('HEY THERE!', 'Welcome to the chat', '#FCCD31', '#FB7185', '👋', '💛'),
    url: makeAnimatedSceneDataUrl('HEY THERE!', 'Welcome to the chat', '#FCCD31', '#FB7185', '👋', '💛'),
    width: 320,
    height: 220,
    category: 'Happy',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['hello', 'hi', 'hey', 'wave', 'welcome', 'greetings'],
  },
  {
    id: 'cur_heart_love',
    title: 'Sending Much Love',
    previewUrl: makeAnimatedSceneDataUrl('MUCH LOVE', 'You are awesome!', '#EC4899', '#F43F5E', '💖', '🥰'),
    url: makeAnimatedSceneDataUrl('MUCH LOVE', 'You are awesome!', '#EC4899', '#F43F5E', '💖', '🥰'),
    width: 320,
    height: 220,
    category: 'Love',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['love', 'heart', 'cute', 'hug', 'wholesome', 'thanks'],
  },
  {
    id: 'cur_popcorn_watch',
    title: 'Grabbing Popcorn',
    previewUrl: makeAnimatedSceneDataUrl('OOOH DRAMA', 'Reading the thread...', '#DC2626', '#F59E0B', '🍿', '👀'),
    url: makeAnimatedSceneDataUrl('OOOH DRAMA', 'Reading the thread...', '#DC2626', '#F59E0B', '🍿', '👀'),
    width: 320,
    height: 220,
    category: 'Reactions',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['popcorn', 'watching', 'eyes', 'tea', 'drama', 'reactions'],
  },
  {
    id: 'cur_chill_vibes',
    title: 'Lo-Fi Chill Vibes',
    previewUrl: makeAnimatedSceneDataUrl('CHILL VIBES', 'Lo-fi beats & synth', '#3B82F6', '#8B5CF6', '🎧', '🌙'),
    url: makeAnimatedSceneDataUrl('CHILL VIBES', 'Lo-fi beats & synth', '#3B82F6', '#8B5CF6', '🎧', '🌙'),
    width: 320,
    height: 220,
    category: 'Vibes',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['chill', 'vibes', 'music', 'lofi', 'cozy', 'night'],
  },
  {
    id: 'cur_party_confetti',
    title: 'Party Time Confetti',
    previewUrl: makeAnimatedSceneDataUrl('PARTY TIME!', 'Pop the confetti!', '#EC4899', '#FACC15', '🥳', '🎊'),
    url: makeAnimatedSceneDataUrl('PARTY TIME!', 'Pop the confetti!', '#EC4899', '#FACC15', '🥳', '🎊'),
    width: 320,
    height: 220,
    category: 'Celebrate',
    provider: 'Happer Curated',
    attribution: 'Happer Animated Studio',
    keywords: ['party', 'confetti', 'birthday', 'woohoo', 'celebrate'],
  },
];

export const GIF_CATEGORIES = [
  'Trending',
  'Reactions',
  'Happy',
  'Celebrate',
  'Gaming',
  'Love',
  'Coding',
  'Vibes',
];

async function queryTenorV2(query: string, limit: number, apiKey: string): Promise<ExternalGifItem[]> {
  const endpoint = query
    ? `https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}&limit=${limit}&media_filter=gif,tinygif`
    : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(apiKey)}&limit=${limit}&media_filter=gif,tinygif`;
  const res = await fetch(endpoint, { signal: AbortSignal.timeout(3500) });
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
  if (!Array.isArray(data.results)) return [];
  const out: ExternalGifItem[] = [];
  for (const item of data.results) {
    const mediaFormats = (item.media_formats || {}) as Record<string, { url?: string; dims?: number[] }>;
    const full = mediaFormats.gif || mediaFormats.tinygif;
    const tiny = mediaFormats.tinygif || full;
    if (!full?.url) continue;
    out.push({
      id: `tenor_${String(item.id || out.length)}`,
      title: String(item.content_description || query || 'Tenor GIF'),
      previewUrl: String(tiny?.url || full.url),
      url: String(full.url),
      width: Number(full.dims?.[0] || 320),
      height: Number(full.dims?.[1] || 220),
      category: query || 'Trending',
      provider: 'Tenor',
      attribution: 'Powered by Tenor',
    });
  }
  return out;
}

async function queryGiphyV1(query: string, limit: number, apiKey: string): Promise<ExternalGifItem[]> {
  const endpoint = query
    ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&limit=${limit}&rating=pg-13`
    : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(apiKey)}&limit=${limit}&rating=pg-13`;
  const res = await fetch(endpoint, { signal: AbortSignal.timeout(3500) });
  if (!res.ok) return [];
  const data = (await res.json()) as { data?: Array<Record<string, unknown>> };
  if (!Array.isArray(data.data)) return [];
  const out: ExternalGifItem[] = [];
  for (const item of data.data) {
    const images = (item.images || {}) as Record<string, { url?: string; width?: string; height?: string }>;
    const full = images.downsized_medium || images.original;
    const preview = images.fixed_width || full;
    if (!full?.url) continue;
    out.push({
      id: `giphy_${String(item.id || out.length)}`,
      title: String(item.title || query || 'GIPHY GIF'),
      previewUrl: String(preview?.url || full.url),
      url: String(full.url),
      width: Number(full.width || 320),
      height: Number(full.height || 220),
      category: query || 'Trending',
      provider: 'GIPHY',
      attribution: 'Powered by GIPHY',
    });
  }
  return out;
}

async function queryTenorPublicV1(query: string, limit: number): Promise<ExternalGifItem[]> {
  // Official Tenor v1 public developer key documented for lightweight embeds
  const publicKey = 'LIVDSRZULELA';
  const endpoint = query
    ? `https://g.tenor.com/v1/search?q=${encodeURIComponent(query)}&key=${publicKey}&limit=${limit}&contentfilter=medium`
    : `https://g.tenor.com/v1/trending?key=${publicKey}&limit=${limit}&contentfilter=medium`;
  const res = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
  if (!Array.isArray(data.results)) return [];
  const out: ExternalGifItem[] = [];
  for (const item of data.results) {
    const mediaArr = Array.isArray(item.media) ? (item.media[0] as Record<string, { url?: string; dims?: number[] }>) : undefined;
    const full = mediaArr?.gif || mediaArr?.tinygif;
    const tiny = mediaArr?.tinygif || full;
    if (!full?.url) continue;
    out.push({
      id: `tenor1_${String(item.id || out.length)}`,
      title: String(item.title || item.content_description || query || 'Trending GIF'),
      previewUrl: String(tiny?.url || full.url),
      url: String(full.url),
      width: Number(full.dims?.[0] || 320),
      height: Number(full.dims?.[1] || 220),
      category: query || 'Trending',
      provider: 'Tenor',
      attribution: 'Via Tenor API',
    });
  }
  return out;
}

function filterCuratedGifs(query: string, category: string): ExternalGifItem[] {
  const q = query.trim().toLowerCase();
  const cat = category.trim().toLowerCase();
  return CURATED_GIFS.filter((item) => {
    if (cat && cat !== 'trending' && cat !== 'all' && item.category.toLowerCase() !== cat) {
      if (!q) return false;
    }
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.keywords.some((k) => k.includes(q) || q.includes(k))
    );
  }).map(({ keywords: _kw, ...rest }) => rest);
}

export async function searchGlobalGifs(params: {
  query?: string;
  category?: string;
  limit?: number;
}): Promise<{ gifs: ExternalGifItem[]; categories: string[]; source: string }> {
  const query = (params.query || '').trim();
  const category = (params.category || 'Trending').trim();
  const effectiveQuery = query || (category && category !== 'Trending' ? category : '');
  const limit = Math.min(36, Math.max(8, params.limit || 24));
  const cacheKey = `${effectiveQuery.toLowerCase()}::${category.toLowerCase()}::${limit}`;

  const cached = gifCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      gifs: cached.items,
      categories: GIF_CATEGORIES,
      source: cached.items[0]?.provider || 'Happer Curated',
    };
  }

  let externalItems: ExternalGifItem[] = [];
  try {
    if (process.env.TENOR_API_KEY) {
      externalItems = await queryTenorV2(effectiveQuery, limit, process.env.TENOR_API_KEY);
    } else if (process.env.GIPHY_API_KEY) {
      externalItems = await queryGiphyV1(effectiveQuery, limit, process.env.GIPHY_API_KEY);
    } else {
      externalItems = await queryTenorPublicV1(effectiveQuery, limit);
    }
  } catch {
    // Gracefully fall back to curated animated library if external network is unreachable or rate-limited
    externalItems = [];
  }

  const curatedMatches = filterCuratedGifs(query, category);
  const combined =
    externalItems.length > 0
      ? [...externalItems, ...curatedMatches].slice(0, limit)
      : (curatedMatches.length > 0 ? curatedMatches : CURATED_GIFS.map(({ keywords: _k, ...r }) => r)).slice(0, limit);

  gifCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    items: combined,
  });

  return {
    gifs: combined,
    categories: GIF_CATEGORIES,
    source: externalItems.length > 0 ? externalItems[0].provider : 'Happer Curated',
  };
}
