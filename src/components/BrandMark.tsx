import React, { useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Crown,
  Flame,
  Gem,
  Heart,
  Rocket,
  Shield,
  Sparkles,
  Star,
  Swords,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  AvatarDecorationStyle,
  DisplayFontName,
  NameEffectName,
  NamePlateStyle,
  UserProfileData,
  UserStatus,
} from '../types/mastodon';
import type { ResolvedRoleBadge } from '../utils/permissions';
import {
  getAvatarDecorationAsset,
  getDisplayFontClass,
  getNameEffectClass,
  getNamePlateClass,
  normalizeNameColor,
} from '../utils/profileStyles';
import { useResilientMediaUrl } from '../lib/mediaVault';

export const MASTODON_LOGO_SRC = '/assets/aistudio/IMG_6302_60b138a2.png';
export const VERIFIED_SERVER_BADGE_SRC = '/assets/verified_official_badge.svg';

export const VerifiedServerBadge: React.FC<{ className?: string }> = ({ className = '' }) => (
  <img
    src={VERIFIED_SERVER_BADGE_SRC}
    alt="Verified Official Community"
    title="Verified Official Community"
    className={`inline-block w-[1em] h-[1em] align-[-0.14em] ml-[0.26em] shrink-0 select-none object-contain ${className}`}
  />
);

interface RoleBadgeIconProps {
  badge: Pick<ResolvedRoleBadge, 'roleName' | 'color' | 'icon' | 'iconUrl'>;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

export const RoleBadgeIcon: React.FC<RoleBadgeIconProps> = ({
  badge,
  size = 'sm',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const dims: Record<'xs' | 'sm' | 'md', string> = {
    xs: 'w-3.5 h-3.5',
    sm: 'w-4 h-4',
    md: 'w-5 h-5',
  };

  const renderBuiltIn = () => {
    const cls = `${dims[size]} shrink-0`;
    switch (badge.icon) {
      case 'crown':
        return <Crown className={cls} />;
      case 'check-circle':
        return <CheckCircle2 className={cls} />;
      case 'sparkles':
        return <Sparkles className={cls} />;
      case 'star':
        return <Star className={cls} />;
      case 'zap':
        return <Zap className={cls} />;
      case 'flame':
        return <Flame className={cls} />;
      case 'gem':
        return <Gem className={cls} />;
      case 'award':
        return <Award className={cls} />;
      case 'sword':
        return <Swords className={cls} />;
      case 'wrench':
        return <Wrench className={cls} />;
      case 'heart':
        return <Heart className={cls} />;
      case 'rocket':
        return <Rocket className={cls} />;
      case 'shield':
      default:
        return <Shield className={cls} />;
    }
  };

  return (
    <span
      title={`${badge.roleName} Role`}
      aria-label={`${badge.roleName} Role`}
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{ color: badge.color || '#FCCD31' }}
    >
      {badge.iconUrl && !imgFailed ? (
        <img
          src={badge.iconUrl}
          alt={`${badge.roleName} role icon`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${dims[size]} object-contain shrink-0`}
        />
      ) : (
        renderBuiltIn()
      )}
    </span>
  );
};

interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showWordmark?: boolean;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  size = 'md',
  showWordmark = true,
  className = '',
}) => {
  const iconSizes: Record<string, string> = {
    sm: 'w-8 h-8 rounded-lg',
    md: 'w-10 h-10 rounded-xl',
    lg: 'w-14 h-14 rounded-2xl',
    xl: 'w-16 h-16 rounded-2xl',
  };

  const textSizes: Record<string, string> = {
    sm: 'text-lg',
    md: 'text-xl',
    lg: 'text-3xl',
    xl: 'text-4xl',
  };

  return (
    <div className={`inline-flex items-center gap-2.5 select-none shrink-0 ${className}`}>
      <div
        className={`${iconSizes[size]} bg-white flex items-center justify-center overflow-hidden shadow-xs border border-[#141413]/15 shrink-0 transition-transform duration-200 hover:scale-105`}
      >
        <img
          src={MASTODON_LOGO_SRC}
          alt="Happer logo"
          referrerPolicy="no-referrer"
          className="w-[90%] h-[90%] object-contain"
        />
      </div>
      {showWordmark && (
        <span className={`font-mastodon-brand ${textSizes[size]} text-[#141413] dark:text-[#FCCD31] leading-none whitespace-nowrap`}>
          Happer
        </span>
      )}
    </div>
  );
};

interface StyledDisplayNameProps {
  name: string;
  font?: DisplayFontName;
  effect?: NameEffectName;
  nameColor?: string;
  namePlate?: NamePlateStyle;
  tagText?: string;
  tagColor?: string;
  tagEmojiUrl?: string;
  tagEmojiName?: string;
  roleBadge?: ResolvedRoleBadge;
  isBot?: boolean;
  highContrastSurface?: boolean;
  className?: string;
}

export const StyledDisplayName: React.FC<StyledDisplayNameProps> = ({
  name,
  font = 'GG SANS',
  effect = 'Solid',
  nameColor,
  namePlate = 'None',
  tagText,
  tagColor = '#B58400',
  tagEmojiUrl,
  tagEmojiName,
  roleBadge,
  isBot = false,
  highContrastSurface = false,
  className = '',
}) => {
  const resilientTagEmoji = useResilientMediaUrl(tagEmojiUrl);
  const fontCls = getDisplayFontClass(font);
  const effectCls = getNameEffectClass(effect);
  const plateCls = getNamePlateClass(namePlate);
  const cleanNameColor = normalizeNameColor(nameColor);
  const nameSpanStyle = cleanNameColor
    ? ({
        '--name-color': cleanNameColor,
        ...(effect === 'Solid' ? { color: cleanNameColor } : {}),
      } as React.CSSProperties)
    : undefined;
  const showTagEmoji = Boolean(resilientTagEmoji.src) && !resilientTagEmoji.failed;
  const hasTagContent = Boolean(tagText) || showTagEmoji;

  return (
    <span className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}>
      <span
        className={`${fontCls} ${effectCls} ${
          plateCls ? `${plateCls} px-2 py-0.5 rounded-md` : ''
        } leading-snug`}
        style={nameSpanStyle}
      >
        {name}
      </span>
      {roleBadge && !isBot && (
        <span
          className={
            highContrastSurface
              ? 'inline-flex items-center justify-center p-0.5 rounded-md bg-white/90 dark:bg-neutral-950/80 shadow-2xs'
              : 'inline-flex items-center'
          }
        >
          <RoleBadgeIcon badge={roleBadge} size="xs" />
        </span>
      )}
      {isBot && (
        <span className="text-[10px] font-bold tracking-wide text-[#141413] bg-[#FCCD31] border border-[#141413]/20 px-1.5 py-0.2 rounded">
          BOT
        </span>
      )}
      {hasTagContent && !isBot && (
        <span
          className={`inline-flex items-center gap-1 text-[11px] font-semibold tracking-tight px-1.5 py-0.5 rounded-md border whitespace-nowrap ${
            highContrastSurface ? 'backdrop-blur-xs shadow-2xs' : ''
          }`}
          style={{
            color: tagColor,
            borderColor: highContrastSurface ? `${tagColor}66` : `${tagColor}44`,
            backgroundColor: highContrastSurface ? 'rgba(255, 255, 255, 0.90)' : `${tagColor}12`,
          }}
        >
          {showTagEmoji && (
            <img
              src={resilientTagEmoji.src}
              alt={tagEmojiName || 'Server tag emoji'}
              referrerPolicy="no-referrer"
              onError={resilientTagEmoji.onError}
              className="w-3.5 h-3.5 object-contain shrink-0"
            />
          )}
          {tagText && <span>{tagText}</span>}
        </span>
      )}
    </span>
  );
};

interface UserAvatarProps {
  user?: Pick<
    UserProfileData,
    'displayName' | 'username' | 'avatarUrl' | 'status' | 'accentColor' | 'avatarDecoration'
  >;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showStatus?: boolean;
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  user,
  size = 'md',
  showStatus = true,
}) => {
  const dims: Record<string, string> = {
    xs: 'w-6 h-6 text-[10px]',
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-14 h-14 text-lg',
    xl: 'w-20 h-20 text-2xl',
  };

  const statusColors: Record<UserStatus, string> = {
    online: 'bg-emerald-500',
    idle: 'bg-amber-400',
    dnd: 'bg-rose-500',
    offline: 'bg-neutral-400 dark:bg-neutral-600',
  };

  const decorationRing: Record<AvatarDecorationStyle, string> = {
    None: '',
    'Liquid Halo': 'ring-2 ring-[#FCCD31] ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    'Amber Orbit': 'ring-2 ring-amber-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    'Crystal Ring': 'ring-2 ring-sky-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    'Prism Spark': 'ring-2 ring-pink-500 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    'Sakura Petals': 'ring-2 ring-rose-400 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900',
    'Pixel Frame': 'rounded-lg ring-2 ring-[#FCCD31]',
  };

  const initials = (user?.displayName || user?.username || 'H')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const dec = user?.avatarDecoration || 'None';
  const decAsset = getAvatarDecorationAsset(dec);
  const isPixel = dec === 'Pixel Frame';
  const [decImgFailed, setDecImgFailed] = useState(false);
  const resilientAvatar = useResilientMediaUrl(user?.avatarUrl);
  const showAvatarImage = Boolean(resilientAvatar.src) && !resilientAvatar.failed;

  useEffect(() => {
    setDecImgFailed(false);
  }, [dec]);

  return (
    <div className="relative inline-flex items-center justify-center shrink-0 overflow-visible">
      <div
        className={`${dims[size]} ${isPixel ? 'rounded-lg' : 'rounded-full'} ${
          decAsset?.ringClass || decorationRing[dec] || ''
        } overflow-hidden flex items-center justify-center font-bold text-[#141413] select-none`}
        style={{
          background: showAvatarImage
            ? undefined
            : `linear-gradient(135deg, ${user?.accentColor || '#FCCD31'} 0%, #FFE066 100%)`,
        }}
      >
        {showAvatarImage ? (
          <img
            src={resilientAvatar.src}
            alt={`${user?.displayName || 'User'} avatar`}
            referrerPolicy="no-referrer"
            onError={resilientAvatar.onError}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{initials}</span>
        )}
      </div>
      {decAsset?.imageUrl && !decImgFailed && (
        <img
          src={decAsset.imageUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setDecImgFailed(true)}
          className="pointer-events-none select-none absolute -inset-[17%] w-[134%] h-[134%] max-w-none object-contain z-10"
        />
      )}
      {showStatus && user && (
        <span
          title={`Status: ${user.status}`}
          aria-label={`Status: ${user.status}`}
          className={`absolute -bottom-0.5 -right-0.5 z-20 ${
            size === 'xl' || size === 'lg' ? 'w-4 h-4 border-[3px]' : 'w-3 h-3 border-2'
          } rounded-full border-white dark:border-neutral-900 ${statusColors[user.status] || statusColors.offline}`}
        />
      )}
    </div>
  );
};
