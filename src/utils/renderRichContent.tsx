import React, { useState } from 'react';
import type { CommunitySpace, CustomEmojiItem } from '../types/mastodon';

export interface ResolvedEmojiVisual {
  shortcode: string;
  name: string;
  imageUrl?: string;
  symbol?: string;
  animated?: boolean;
  uploaderUsername?: string;
}

export function buildEmojiLookup(
  globalEmojis: CustomEmojiItem[] = [],
  community?: CommunitySpace | null
): Map<string, ResolvedEmojiVisual> {
  const map = new Map<string, ResolvedEmojiVisual>();

  for (const item of globalEmojis) {
    if (item.status === 'rejected') continue;
    if (item.scope === 'server' && item.communityId && item.communityId !== community?.id) {
      continue;
    }
    const key = item.shortcode.toLowerCase();
    map.set(key, {
      shortcode: item.shortcode,
      name: item.name,
      imageUrl: item.imageUrl,
      animated: item.animated,
      uploaderUsername: item.uploaderUsername,
    });
  }

  if (community?.customEmojis) {
    for (const ce of community.customEmojis) {
      const normalized = ce.shortcode.startsWith(':')
        ? ce.shortcode.toLowerCase()
        : `:${ce.shortcode.toLowerCase()}:`;
      if (!map.has(normalized)) {
        map.set(normalized, {
          shortcode: normalized,
          name: normalized.replace(/^:+|:+$/g, ''),
          imageUrl: ce.imageUrl,
          symbol: ce.symbol,
          animated: ce.animated,
        });
      }
    }
  }

  return map;
}

const InlineEmojiImage: React.FC<{
  visual: ResolvedEmojiVisual;
  jumbo?: boolean;
}> = ({ visual, jumbo }) => {
  const [failed, setFailed] = useState(false);

  if (!visual.imageUrl || failed) {
    if (visual.symbol) {
      return (
        <span
          title={visual.shortcode}
          className={jumbo ? 'text-3xl leading-none inline-block align-middle mx-0.5' : 'inline-block align-middle mx-0.5'}
        >
          {visual.symbol}
        </span>
      );
    }
    return (
      <span className="px-1 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-[11px] font-mono">
        {visual.shortcode}
      </span>
    );
  }

  return (
    <img
      src={visual.imageUrl}
      alt={visual.shortcode}
      title={
        visual.uploaderUsername
          ? `${visual.shortcode} · uploaded by @${visual.uploaderUsername}`
          : visual.shortcode
      }
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={
        jumbo
          ? 'inline-block w-10 h-10 object-contain align-middle mx-0.5 select-none'
          : 'inline-block w-5 h-5 object-contain align-text-bottom mx-0.5 select-none'
      }
    />
  );
};

export const RichMessageText: React.FC<{
  content: string;
  globalEmojis?: CustomEmojiItem[];
  community?: CommunitySpace | null;
  isOwnMessage?: boolean;
}> = ({ content, globalEmojis = [], community, isOwnMessage = false }) => {
  if (!content) return null;

  const lookup = buildEmojiLookup(globalEmojis, community);

  // Determine if message consists strictly of 1–5 custom emojis / whitespace (jumbo presentation)
  const strippedTokens = content.trim().split(/\s+/).filter(Boolean);
  const isJumboEmojiOnly =
    strippedTokens.length >= 1 &&
    strippedTokens.length <= 5 &&
    strippedTokens.every((tok) => /^:[a-zA-Z0-9_-]{2,32}:$/.test(tok) && lookup.has(tok.toLowerCase()));

  if (isJumboEmojiOnly) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1 py-0.5">
        {strippedTokens.map((tok, i) => {
          const found = lookup.get(tok.toLowerCase());
          return found ? <InlineEmojiImage key={`${tok}-${i}`} visual={found} jumbo /> : <span key={i}>{tok}</span>;
        })}
      </span>
    );
  }

  // Tokenize both @mentions and :shortcodes:
  const pattern = /(@[a-zA-Z0-9_.]{2,32}|:[a-zA-Z0-9_-]{2,32}:)/g;
  const parts = content.split(pattern);

  return (
    <>
      {parts.map((part, idx) => {
        if (!part) return null;
        if (part.startsWith('@') && /^@[a-zA-Z0-9_.]{2,32}$/.test(part)) {
          return (
            <span
              key={idx}
              className={
                isOwnMessage
                  ? 'font-semibold underline decoration-white/70 underline-offset-2'
                  : 'font-semibold text-[#8F6300] dark:text-[#FCCD31]'
              }
            >
              {part}
            </span>
          );
        }
        if (part.startsWith(':') && part.endsWith(':') && part.length >= 4) {
          const found = lookup.get(part.toLowerCase());
          if (found) {
            return <InlineEmojiImage key={idx} visual={found} />;
          }
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
};

export const ReactionEmojiBadge: React.FC<{
  emoji: string;
  globalEmojis?: CustomEmojiItem[];
  community?: CommunitySpace | null;
}> = ({ emoji, globalEmojis = [], community }) => {
  const [failed, setFailed] = useState(false);

  if (emoji.startsWith(':') && emoji.endsWith(':')) {
    const lookup = buildEmojiLookup(globalEmojis, community);
    const found = lookup.get(emoji.toLowerCase());
    if (found?.imageUrl && !failed) {
      return (
        <img
          src={found.imageUrl}
          alt={found.shortcode}
          title={found.shortcode}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-4 h-4 object-contain inline-block select-none"
        />
      );
    }
    if (found?.symbol) {
      return <span>{found.symbol}</span>;
    }
  }

  return <span>{emoji}</span>;
};
