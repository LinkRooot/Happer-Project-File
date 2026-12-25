import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Flag,
  Film,
  FolderPlus,
  Globe,
  ImageOff,
  Loader2,
  Plus,
  Search,
  Server,
  Smile,
  Sparkles,
  Star,
  Sticker,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, uploadMediaDataUrl } from '../lib/api';
import {
  inferMimeFromFileName,
  normalizeShortcode,
  validateMediaAssetUpload,
  validateShortcode,
} from '../utils/validation';
import { ImageCropModal, type CroppedMediaResult } from './ImageCropModal';
import type {
  CommunitySpace,
  CustomEmojiItem,
  CustomStickerItem,
  ExternalGifItem,
  StickerPackItem,
  UserMediaPrefs,
  UserProfileData,
} from '../types/mastodon';

export type PickerTab = 'standard' | 'custom_emoji' | 'stickers' | 'gifs';

interface UniversalPickerProps {
  initialTab: PickerTab;
  currentUser: UserProfileData;
  activeCommunity?: CommunitySpace | null;
  globalEmojis: CustomEmojiItem[];
  stickerPacks: StickerPackItem[];
  globalStickers: CustomStickerItem[];
  canUseCustomEmojis?: boolean;
  canUseStickers?: boolean;
  canSendGifs?: boolean;
  onClose: () => void;
  onSelectStandardEmoji: (symbol: string) => void;
  onSelectCustomEmoji: (emoji: CustomEmojiItem) => void;
  onSelectSticker: (sticker: CustomStickerItem) => void;
  onSelectGif: (gif: ExternalGifItem) => void;
  onUpdateUserPrefs: (user: UserProfileData) => void;
  onRefreshMedia: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const STANDARD_CATEGORIES: Record<string, { icon: string; items: { s: string; k: string }[] }> = {
  Smileys: {
    icon: '😀',
    items: [
      { s: '😀', k: 'grin happy smile' },
      { s: '😂', k: 'joy laugh lol' },
      { s: '🥹', k: 'grateful tear' },
      { s: '😍', k: 'love heart eyes' },
      { s: '🤩', k: 'star struck hype' },
      { s: '😎', k: 'cool sunglasses' },
      { s: '🥳', k: 'party celebrate' },
      { s: '🤔', k: 'thinking hmm' },
      { s: '🫡', k: 'salute respect' },
      { s: '😭', k: 'cry sob' },
      { s: '🤯', k: 'mind blown' },
      { s: '😴', k: 'sleep tired' },
    ],
  },
  Gestures: {
    icon: '🙌',
    items: [
      { s: '👍', k: 'thumbs up yes' },
      { s: '👏', k: 'clap applause' },
      { s: '🙌', k: 'hands celebration' },
      { s: '🤝', k: 'handshake deal' },
      { s: '🙏', k: 'thanks please' },
      { s: '💪', k: 'strong flex' },
      { s: '👀', k: 'eyes look' },
      { s: '🫶', k: 'heart hands love' },
    ],
  },
  Energy: {
    icon: '🔥',
    items: [
      { s: '🔥', k: 'fire lit hot' },
      { s: '💛', k: 'yellow heart happer' },
      { s: '❤️', k: 'red heart love' },
      { s: '✨', k: 'sparkles magic' },
      { s: '⚡', k: 'lightning bolt fast' },
      { s: '🚀', k: 'rocket launch ship' },
      { s: '🎉', k: 'party tada confetti' },
      { s: '💯', k: 'hundred perfect' },
      { s: '💎', k: 'gem diamond' },
      { s: '🏆', k: 'trophy winner' },
      { s: '🌟', k: 'glowing star' },
      { s: '✅', k: 'check verified done' },
    ],
  },
  Activities: {
    icon: '🎮',
    items: [
      { s: '🎮', k: 'gaming controller' },
      { s: '🎧', k: 'headphones music audio' },
      { s: '🎨', k: 'art palette design' },
      { s: '💻', k: 'laptop code dev' },
      { s: '📸', k: 'camera photo' },
      { s: '🍕', k: 'pizza food' },
      { s: '☕', k: 'coffee tea' },
      { s: '🌍', k: 'world globe earth' },
    ],
  },
};

const EMOJI_CATEGORIES: Array<'All' | CustomEmojiItem['category'] | 'Favourites' | 'Recents' | 'My Uploads'> = [
  'All',
  'Favourites',
  'Recents',
  'Reactions',
  'Characters',
  'Memes',
  'Gaming',
  'Design',
  'Community',
  'Celebration',
  'My Uploads',
];

const STICKER_CATEGORIES: Array<'All' | CustomStickerItem['category'] | 'Favourites' | 'Recents' | 'My Uploads'> = [
  'All',
  'Favourites',
  'Recents',
  'Expressive',
  'Characters',
  'Greetings',
  'Gaming',
  'Vibes',
  'Community',
  'My Uploads',
];

const GIF_CATEGORIES = ['Trending', 'Favourites', 'Recents', 'Reactions', 'Celebrate', 'Gaming', 'Anime', 'Vibes', 'Funny'];

const DEFAULT_PREFS: UserMediaPrefs = {
  favouriteEmojis: [],
  recentEmojis: [],
  favouriteStickers: [],
  recentStickers: [],
  favouriteGifs: [],
  recentGifs: [],
};

export const UniversalPicker: React.FC<UniversalPickerProps> = ({
  initialTab,
  currentUser,
  activeCommunity,
  globalEmojis,
  stickerPacks,
  globalStickers,
  canUseCustomEmojis = true,
  canUseStickers = true,
  canSendGifs = true,
  onClose,
  onSelectStandardEmoji,
  onSelectCustomEmoji,
  onSelectSticker,
  onSelectGif,
  onUpdateUserPrefs,
  onRefreshMedia,
  onToast,
}) => {
  const [tab, setTab] = useState<PickerTab>(initialTab);
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'server'>('all');
  const [emojiCategory, setEmojiCategory] = useState<(typeof EMOJI_CATEGORIES)[number]>('All');
  const [stickerCategory, setStickerCategory] = useState<(typeof STICKER_CATEGORIES)[number]>('All');
  const [selectedPackId, setSelectedPackId] = useState<string>('all');
  const [gifCategory, setGifCategory] = useState<string>('Trending');

  // External GIF state
  const [gifs, setGifs] = useState<ExternalGifItem[]>([]);
  const [gifSourceLabel, setGifSourceLabel] = useState<string>('Tenor / Curated');
  const [loadingGifs, setLoadingGifs] = useState(false);
  const [brokenGifIds, setBrokenGifIds] = useState<Record<string, boolean>>({});
  const [previewGif, setPreviewGif] = useState<ExternalGifItem | null>(null);

  // Hover/inspection footer state
  const [hoveredEmoji, setHoveredEmoji] = useState<CustomEmojiItem | null>(null);
  const [hoveredSticker, setHoveredSticker] = useState<CustomStickerItem | null>(null);

  // Upload & Pack Creation sub-modal state
  const [uploadMode, setUploadMode] = useState<'none' | 'emoji' | 'sticker' | 'pack'>('none');
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [croppedAsset, setCroppedAsset] = useState<CroppedMediaResult | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploadScope, setUploadScope] = useState<'global' | 'server'>('global');
  const [uploadEmojiCat, setUploadEmojiCat] = useState<CustomEmojiItem['category']>('Reactions');
  const [uploadStickerCat, setUploadStickerCat] = useState<CustomStickerItem['category']>('Expressive');
  const [uploadPackId, setUploadPackId] = useState<string>('');
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploading, setUploading] = useState(false);

  // Report inline dialog
  const [reportingItem, setReportingItem] = useState<{ type: 'emoji' | 'sticker'; id: string; label: string } | null>(null);
  const [reportReason, setReportReason] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const prefs: UserMediaPrefs = useMemo(
    () => ({
      ...DEFAULT_PREFS,
      ...(currentUser.mediaPrefs || {}),
    }),
    [currentUser.mediaPrefs]
  );

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !cropFile) {
        if (uploadMode !== 'none') setUploadMode('none');
        else if (reportingItem) setReportingItem(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cropFile, uploadMode, reportingItem, onClose]);

  const persistMediaPrefs = useCallback(
    async (next: UserMediaPrefs) => {
      try {
        const res = await apiRequest<{ user: UserProfileData }>('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ mediaPrefs: next }),
        });
        onUpdateUserPrefs({
          ...currentUser,
          mediaPrefs: res.user?.mediaPrefs || next,
        });
      } catch {
        // Non-blocking preference sync
      }
    },
    [currentUser, onUpdateUserPrefs]
  );

  const toggleFavourite = (kind: 'emoji' | 'sticker' | 'gif', key: string) => {
    const field =
      kind === 'emoji' ? 'favouriteEmojis' : kind === 'sticker' ? 'favouriteStickers' : 'favouriteGifs';
    const currentList = prefs[field] || [];
    const exists = currentList.includes(key);
    const updated = exists ? currentList.filter((x) => x !== key) : [key, ...currentList].slice(0, 50);
    void persistMediaPrefs({ ...prefs, [field]: updated });
  };

  const recordRecent = (kind: 'emoji' | 'sticker' | 'gif', key: string) => {
    const field = kind === 'emoji' ? 'recentEmojis' : kind === 'sticker' ? 'recentStickers' : 'recentGifs';
    const currentList = prefs[field] || [];
    const updated = [key, ...currentList.filter((x) => x !== key)].slice(0, 30);
    void persistMediaPrefs({ ...prefs, [field]: updated });
  };

  // Load GIFs when GIF tab is open or search/category changes
  useEffect(() => {
    if (tab !== 'gifs') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingGifs(true);
      try {
        const q = search.trim();
        const catParam =
          gifCategory !== 'Trending' && gifCategory !== 'Favourites' && gifCategory !== 'Recents'
            ? gifCategory
            : '';
        const endpoint = q
          ? `/api/gifs/search?q=${encodeURIComponent(q)}&category=${encodeURIComponent(catParam)}&limit=24`
          : `/api/gifs/trending?category=${encodeURIComponent(catParam)}&limit=24`;
        const res = await apiRequest<{ gifs: ExternalGifItem[]; source: string }>(endpoint);
        if (!cancelled) {
          setGifs(res.gifs || []);
          setGifSourceLabel(res.source || 'Happer GIF Proxy');
        }
      } catch {
        if (!cancelled) setGifs([]);
      } finally {
        if (!cancelled) setLoadingGifs(false);
      }
    }, search.trim() ? 220 : 20);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, search, gifCategory]);

  // Filtered Custom Emojis (Global + Active Server)
  const visibleCustomEmojis = useMemo(() => {
    const q = search.trim().toLowerCase();
    return globalEmojis
      .filter((item) => {
        if (emojiCategory === 'My Uploads') {
          return item.uploaderId === currentUser.uid;
        }
        if (item.status !== 'approved' && item.uploaderId !== currentUser.uid) return false;
        if (item.scope === 'server' && item.communityId !== activeCommunity?.id) return false;
        if (scopeFilter === 'global' && item.scope !== 'global') return false;
        if (scopeFilter === 'server' && item.scope !== 'server') return false;
        if (emojiCategory === 'Favourites' && !prefs.favouriteEmojis.includes(item.shortcode)) return false;
        if (emojiCategory === 'Recents' && !prefs.recentEmojis.includes(item.shortcode)) return false;
        if (
          emojiCategory !== 'All' &&
          emojiCategory !== 'Favourites' &&
          emojiCategory !== 'Recents' &&
          item.category !== emojiCategory
        ) {
          return false;
        }
        if (
          q &&
          !item.shortcode.toLowerCase().includes(q) &&
          !item.name.toLowerCase().includes(q) &&
          !item.uploaderUsername.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || b.usageCount - a.usageCount);
  }, [globalEmojis, emojiCategory, currentUser.uid, activeCommunity?.id, scopeFilter, prefs, search]);

  // Filtered Custom Stickers
  const visibleStickers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return globalStickers
      .filter((item) => {
        if (stickerCategory === 'My Uploads') {
          return item.uploaderId === currentUser.uid;
        }
        if (item.status !== 'approved' && item.uploaderId !== currentUser.uid) return false;
        if (item.scope === 'server' && item.communityId !== activeCommunity?.id) return false;
        if (scopeFilter === 'global' && item.scope !== 'global') return false;
        if (scopeFilter === 'server' && item.scope !== 'server') return false;
        if (selectedPackId !== 'all' && item.packId !== selectedPackId) return false;
        if (stickerCategory === 'Favourites' && !prefs.favouriteStickers.includes(item.id)) return false;
        if (stickerCategory === 'Recents' && !prefs.recentStickers.includes(item.id)) return false;
        if (
          stickerCategory !== 'All' &&
          stickerCategory !== 'Favourites' &&
          stickerCategory !== 'Recents' &&
          item.category !== stickerCategory
        ) {
          return false;
        }
        if (
          q &&
          !item.name.toLowerCase().includes(q) &&
          !item.description.toLowerCase().includes(q) &&
          !(item.packName || '').toLowerCase().includes(q) &&
          !item.uploaderUsername.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || b.usageCount - a.usageCount);
  }, [globalStickers, stickerCategory, currentUser.uid, activeCommunity?.id, scopeFilter, selectedPackId, prefs, search]);

  const visibleGifs = useMemo(() => {
    if (gifCategory === 'Favourites') {
      return gifs.filter((g) => prefs.favouriteGifs.includes(g.url));
    }
    if (gifCategory === 'Recents') {
      return gifs.filter((g) => prefs.recentGifs.includes(g.url));
    }
    return gifs;
  }, [gifs, gifCategory, prefs]);

  const handleFileChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const mime = inferMimeFromFileName(f.name, f.type);
    const kind = uploadMode === 'sticker' ? 'sticker' : 'emoji';
    const check = validateMediaAssetUpload(mime, f.size, kind);
    if (!check.valid) {
      onToast(check.error || 'Unsupported file format.', 'error');
      return;
    }
    if (!uploadName.trim()) {
      const base = f.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
      setUploadName(base);
    }
    setCropFile(f);
  };

  const handlePublishAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadMode === 'pack') {
      if (!uploadName.trim()) {
        onToast('Enter a Sticker Pack name.', 'error');
        return;
      }
      setUploading(true);
      try {
        const res = await apiRequest<{ pack: StickerPackItem }>('/api/sticker-packs', {
          method: 'POST',
          body: JSON.stringify({
            name: uploadName.trim(),
            description: uploadDesc.trim(),
            scope: uploadScope,
            communityId: uploadScope === 'server' ? activeCommunity?.id : undefined,
          }),
        });
        onToast(`Sticker pack "${res.pack.name}" published!`, 'success');
        setSelectedPackId(res.pack.id);
        setUploadMode('none');
        setUploadName('');
        setUploadDesc('');
        onRefreshMedia();
      } catch (err: unknown) {
        onToast(err instanceof Error ? err.message : 'Failed to create sticker pack.', 'error');
      } finally {
        setUploading(false);
      }
      return;
    }

    if (!croppedAsset) {
      onToast('Please choose and preview an image file first.', 'error');
      return;
    }

    if (uploadMode === 'emoji') {
      const sc = validateShortcode(uploadName);
      if (!sc.valid) {
        onToast(sc.error || 'Invalid shortcode.', 'error');
        return;
      }
    } else if (uploadName.trim().length < 2) {
      onToast('Sticker name must be at least 2 characters.', 'error');
      return;
    }

    setUploading(true);
    setUploadProgress(10);
    try {
      const uploaded = await uploadMediaDataUrl(
        {
          fileName: croppedAsset.fileName,
          mimeType: croppedAsset.mimeType,
          dataUrl: croppedAsset.dataUrl,
          purpose: uploadMode === 'emoji' ? 'emoji' : 'sticker',
          scope: uploadScope,
          communityId: uploadScope === 'server' ? activeCommunity?.id : undefined,
        },
        (pct) => setUploadProgress(pct)
      );

      if (uploadMode === 'emoji') {
        const res = await apiRequest<{ emoji: CustomEmojiItem }>('/api/emojis', {
          method: 'POST',
          body: JSON.stringify({
            shortcode: normalizeShortcode(uploadName),
            imageUrl: uploaded.url,
            mimeType: uploaded.mimeType,
            animated: uploaded.animated,
            category: uploadEmojiCat,
            scope: uploadScope,
            communityId: uploadScope === 'server' ? activeCommunity?.id : undefined,
          }),
        });
        onToast(
          res.emoji.status === 'pending'
            ? `${res.emoji.shortcode} uploaded and queued for review.`
            : `${res.emoji.shortcode} is now live across Happer!`,
          'success'
        );
      } else {
        const res = await apiRequest<{ sticker: CustomStickerItem }>('/api/stickers', {
          method: 'POST',
          body: JSON.stringify({
            name: uploadName.trim(),
            description: uploadDesc.trim(),
            packId: uploadPackId || undefined,
            imageUrl: uploaded.url,
            mimeType: uploaded.mimeType,
            animated: uploaded.animated,
            category: uploadStickerCat,
            scope: uploadScope,
            communityId: uploadScope === 'server' ? activeCommunity?.id : undefined,
          }),
        });
        onToast(
          res.sticker.status === 'pending'
            ? `Sticker "${res.sticker.name}" uploaded and queued for review.`
            : `Sticker "${res.sticker.name}" is now live across Happer!`,
          'success'
        );
      }

      setCroppedAsset(null);
      setUploadName('');
      setUploadDesc('');
      setUploadProgress(0);
      setUploadMode('none');
      onRefreshMedia();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to publish media.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteOwnItem = async (kind: 'emoji' | 'sticker', id: string) => {
    try {
      await apiRequest(`/api/${kind === 'emoji' ? 'emojis' : 'stickers'}/${id}`, { method: 'DELETE' });
      onToast(`Deleted ${kind}.`, 'info');
      onRefreshMedia();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingItem || !reportReason.trim()) return;
    try {
      await apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType: reportingItem.type,
          targetId: reportingItem.id,
          communityId: activeCommunity?.id,
          reason: reportReason.trim(),
        }),
      });
      onToast(`Reported ${reportingItem.label} to platform moderators.`, 'success');
      setReportingItem(null);
      setReportReason('');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to submit report.', 'error');
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Universal Emoji, Sticker, and GIF Picker"
      className="w-[min(94vw,440px)] rounded-3xl bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xl border border-neutral-200 dark:border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[510px]"
    >
      {/* Top 4-Tab Switcher */}
      <div className="px-3 pt-3 pb-2 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800/90 p-1 rounded-xl flex-1">
          <button
            type="button"
            onClick={() => setTab('standard')}
            className={`flex-1 h-8 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'standard'
                ? 'bg-white dark:bg-neutral-900 text-[#FCCD31] shadow-xs'
                : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <Smile className="w-3.5 h-3.5" />
            <span>Emoji</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('custom_emoji')}
            className={`flex-1 h-8 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'custom_emoji'
                ? 'bg-white dark:bg-neutral-900 text-[#FCCD31] shadow-xs'
                : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Custom</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('stickers')}
            className={`flex-1 h-8 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'stickers'
                ? 'bg-white dark:bg-neutral-900 text-[#FCCD31] shadow-xs'
                : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <Sticker className="w-3.5 h-3.5" />
            <span>Stickers</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('gifs')}
            className={`flex-1 h-8 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'gifs'
                ? 'bg-white dark:bg-neutral-900 text-[#FCCD31] shadow-xs'
                : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>GIFs</span>
          </button>
        </div>
        <button
          type="button"
          aria-label="Close media picker"
          onClick={onClose}
          className="h-8 w-8 rounded-xl text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Upload / Create Pack Subview */}
      {uploadMode !== 'none' ? (
        <form onSubmit={handlePublishAsset} className="p-4 space-y-3 overflow-y-auto flex-1">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
              {uploadMode === 'emoji'
                ? 'Upload Custom Emoji (Global or Server)'
                : uploadMode === 'sticker'
                ? 'Upload Custom Sticker'
                : 'Create Sticker Pack'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setUploadMode('none');
                setCroppedAsset(null);
              }}
              className="text-xs font-semibold text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
            >
              Back
            </button>
          </div>

          {uploadMode !== 'pack' && (
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-white/10">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/webp,image/gif,image/jpeg,image/avif,.avif"
                className="hidden"
                onChange={handleFileChosen}
              />
              {croppedAsset ? (
                <img
                  src={croppedAsset.dataUrl}
                  alt="Preview"
                  className="w-14 h-14 rounded-xl object-contain bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/10 p-1 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-xl border border-dashed border-neutral-300 dark:border-white/20 flex items-center justify-center text-neutral-400 shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-3 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{croppedAsset ? 'Replace Image' : 'Choose Image / GIF'}</span>
                </button>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  PNG, WEBP, AVIF, JPG, or animated GIF · Max {uploadMode === 'emoji' ? '4 MB' : '8 MB'}
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                {uploadMode === 'emoji' ? 'Shortcode (e.g. ali)' : uploadMode === 'sticker' ? 'Sticker Name' : 'Pack Name'}
              </label>
              <input
                type="text"
                required
                value={uploadName}
                onChange={(e) => setUploadName(e.target.value)}
                placeholder={uploadMode === 'emoji' ? 'ali' : uploadMode === 'sticker' ? 'Hype Rabbit' : 'Liquid Reactions'}
                className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Availability Scope
              </label>
              <select
                value={uploadScope}
                onChange={(e) => setUploadScope(e.target.value as 'global' | 'server')}
                className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              >
                <option value="global">Global Library (All Happer Users)</option>
                {activeCommunity && <option value="server">This Server Only ({activeCommunity.name})</option>}
              </select>
            </div>
          </div>

          {uploadMode === 'emoji' && (
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Category
              </label>
              <select
                value={uploadEmojiCat}
                onChange={(e) => setUploadEmojiCat(e.target.value as CustomEmojiItem['category'])}
                className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              >
                {(['Reactions', 'Characters', 'Memes', 'Gaming', 'Design', 'Community', 'Celebration'] as const).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}

          {uploadMode === 'sticker' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Category
                </label>
                <select
                  value={uploadStickerCat}
                  onChange={(e) => setUploadStickerCat(e.target.value as CustomStickerItem['category'])}
                  className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                >
                  {(['Expressive', 'Characters', 'Greetings', 'Gaming', 'Vibes', 'Community'] as const).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Sticker Pack (Optional)
                </label>
                <select
                  value={uploadPackId}
                  onChange={(e) => setUploadPackId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                >
                  <option value="">Standalone Sticker</option>
                  {stickerPacks
                    .filter((p) => p.scope === 'global' || p.communityId === activeCommunity?.id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          )}

          {(uploadMode === 'sticker' || uploadMode === 'pack') && (
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Description
              </label>
              <input
                type="text"
                value={uploadDesc}
                onChange={(e) => setUploadDesc(e.target.value)}
                placeholder="Optional short description..."
                className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>
          )}

          {uploading && uploadProgress > 0 && (
            <div className="space-y-1">
              <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                <div
                  className="h-full bg-[#FCCD31] transition-all"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
              <p className="text-[11px] text-neutral-500 tabular-nums text-right">{uploadProgress}%</p>
            </div>
          )}

          <div className="pt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setUploadMode('none');
                setCroppedAsset(null);
              }}
              className="h-9 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-600 dark:text-neutral-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading}
              className="h-9 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{uploading ? 'Publishing...' : 'Publish'}</span>
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* Search & Scope Toolbar */}
          <div className="px-3 py-2 border-b border-neutral-200/70 dark:border-white/10 space-y-2">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label={`Search ${tab}`}
                  placeholder={
                    tab === 'custom_emoji'
                      ? 'Search :shortcode: or @uploader...'
                      : tab === 'stickers'
                      ? 'Search stickers or packs...'
                      : tab === 'gifs'
                      ? 'Search internet GIFs...'
                      : 'Search emojis...'
                  }
                  className="w-full h-8 pl-8 pr-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-neutral-50 dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                />
              </div>

              {(tab === 'custom_emoji' || tab === 'stickers') && !currentUser.uploadSuspended && (
                <button
                  type="button"
                  onClick={() => {
                    setCroppedAsset(null);
                    setUploadName('');
                    setUploadDesc('');
                    setUploadMode(tab === 'custom_emoji' ? 'emoji' : 'sticker');
                  }}
                  className="h-8 px-2.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Upload</span>
                </button>
              )}

              {tab === 'stickers' && !currentUser.uploadSuspended && (
                <button
                  type="button"
                  onClick={() => {
                    setUploadName('');
                    setUploadDesc('');
                    setUploadMode('pack');
                  }}
                  aria-label="Create sticker pack"
                  title="Create Sticker Pack"
                  className="h-8 w-8 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31] text-neutral-700 dark:text-neutral-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {(tab === 'custom_emoji' || tab === 'stickers') && (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setScopeFilter('all')}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium cursor-pointer ${
                      scopeFilter === 'all'
                        ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeFilter('global')}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                      scopeFilter === 'global'
                        ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    <span>Global</span>
                  </button>
                  {activeCommunity && (
                    <button
                      type="button"
                      onClick={() => setScopeFilter('server')}
                      className={`h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                        scopeFilter === 'server'
                          ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                          : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                      }`}
                    >
                      <Server className="w-3 h-3" />
                      <span className="truncate max-w-[90px]">{activeCommunity.name}</span>
                    </button>
                  )}
                </div>

                {tab === 'stickers' && stickerPacks.length > 0 && (
                  <select
                    aria-label="Filter by sticker pack"
                    value={selectedPackId}
                    onChange={(e) => setSelectedPackId(e.target.value)}
                    className="h-6 px-2 rounded-md border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-[11px] text-neutral-700 dark:text-neutral-200 max-w-[140px]"
                  >
                    <option value="all">All Packs</option>
                    {stickerPacks
                      .filter((p) => p.scope === 'global' || p.communityId === activeCommunity?.id)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                )}
              </div>
            )}

            {/* Category Strip */}
            {tab === 'custom_emoji' && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                {EMOJI_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setEmojiCategory(cat)}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      emojiCategory === cat
                        ? 'bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {tab === 'stickers' && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                {STICKER_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setStickerCategory(cat)}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      stickerCategory === cat
                        ? 'bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {tab === 'gifs' && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                {GIF_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setGifCategory(cat);
                      setPreviewGif(null);
                    }}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      gifCategory === cat
                        ? 'bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Main Picker Body */}
          <div className="p-3 overflow-y-auto flex-1 space-y-3 min-h-[230px]">
            {/* 1. STANDARD EMOJIS */}
            {tab === 'standard' && (
              <div className="space-y-3">
                {prefs.recentEmojis.filter((e) => !e.startsWith(':')).length > 0 && !search.trim() && (
                  <div>
                    <p className="text-[11px] font-semibold text-neutral-500 mb-1.5 inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Recently Used</span>
                    </p>
                    <div className="grid grid-cols-8 gap-1">
                      {prefs.recentEmojis
                        .filter((e) => !e.startsWith(':'))
                        .slice(0, 8)
                        .map((em) => (
                          <button
                            key={`rec-${em}`}
                            type="button"
                            onClick={() => {
                              recordRecent('emoji', em);
                              onSelectStandardEmoji(em);
                            }}
                            className="h-9 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 text-lg flex items-center justify-center cursor-pointer"
                          >
                            {em}
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {Object.entries(STANDARD_CATEGORIES).map(([catName, group]) => {
                  const q = search.trim().toLowerCase();
                  const items = q
                    ? group.items.filter((x) => x.k.includes(q) || x.s.includes(q))
                    : group.items;
                  if (items.length === 0) return null;
                  return (
                    <div key={catName}>
                      <p className="text-[11px] font-semibold text-neutral-500 mb-1.5">{catName}</p>
                      <div className="grid grid-cols-8 gap-1">
                        {items.map((item) => (
                          <button
                            key={item.s}
                            type="button"
                            aria-label={`Emoji ${item.s}`}
                            onClick={() => {
                              recordRecent('emoji', item.s);
                              onSelectStandardEmoji(item.s);
                            }}
                            className="h-9 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 text-lg flex items-center justify-center cursor-pointer transition-transform hover:scale-110"
                          >
                            {item.s}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 2. GLOBAL & SERVER CUSTOM EMOJIS */}
            {tab === 'custom_emoji' && (
              !canUseCustomEmojis ? (
                <p className="text-xs text-neutral-500 py-8 text-center">
                  Your role in this channel does not permit sending custom emojis.
                </p>
              ) : visibleCustomEmojis.length === 0 ? (
                <div className="py-8 text-center space-y-2">
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    No custom emojis match your filter.
                  </p>
                  {!currentUser.uploadSuspended && (
                    <button
                      type="button"
                      onClick={() => setUploadMode('emoji')}
                      className="h-8 px-3 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Upload First Custom Emoji</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-6 gap-1.5">
                  {visibleCustomEmojis.map((item) => {
                    const isFav = prefs.favouriteEmojis.includes(item.shortcode);
                    return (
                      <div
                        key={item.id}
                        onMouseEnter={() => setHoveredEmoji(item)}
                        className="group relative rounded-xl border border-neutral-200/60 dark:border-white/10 hover:border-[#FCCD31] bg-neutral-50/70 dark:bg-neutral-950/60 p-1.5 flex flex-col items-center justify-center"
                      >
                        <button
                          type="button"
                          disabled={item.status !== 'approved'}
                          aria-label={`Send custom emoji ${item.shortcode}`}
                          onClick={() => {
                            recordRecent('emoji', item.shortcode);
                            onSelectCustomEmoji(item);
                          }}
                          className="w-full flex flex-col items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <img
                            src={item.imageUrl}
                            alt={item.shortcode}
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 object-contain"
                          />
                          <span className="text-[10px] text-neutral-600 dark:text-neutral-300 truncate max-w-full font-mono">
                            {item.shortcode}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Favourite ${item.shortcode}`}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            toggleFavourite('emoji', item.shortcode);
                          }}
                          className={`absolute top-1 right-1 p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer ${
                            isFav ? 'opacity-100 text-amber-500' : 'text-neutral-400 hover:text-amber-500'
                          }`}
                        >
                          <Star className="w-3 h-3 fill-current" />
                        </button>
                        {item.status !== 'approved' && (
                          <span className="text-[9px] text-amber-600 dark:text-amber-400 font-semibold">
                            {item.status}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            )}

            {/* 3. GLOBAL & SERVER CUSTOM STICKERS */}
            {tab === 'stickers' && (
              !canUseStickers ? (
                <p className="text-xs text-neutral-500 py-8 text-center">
                  Your role in this channel does not permit sending stickers.
                </p>
              ) : visibleStickers.length === 0 ? (
                <div className="py-8 text-center space-y-2">
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    No stickers match your filter.
                  </p>
                  {!currentUser.uploadSuspended && (
                    <button
                      type="button"
                      onClick={() => setUploadMode('sticker')}
                      className="h-8 px-3 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Upload Custom Sticker</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {visibleStickers.map((stk) => {
                    const isFav = prefs.favouriteStickers.includes(stk.id);
                    return (
                      <div
                        key={stk.id}
                        onMouseEnter={() => setHoveredSticker(stk)}
                        className="group relative rounded-2xl border border-neutral-200/70 dark:border-white/10 hover:border-[#FCCD31] bg-neutral-50/80 dark:bg-neutral-950/60 p-2 flex flex-col items-center"
                      >
                        <button
                          type="button"
                          disabled={stk.status !== 'approved'}
                          aria-label={`Send sticker ${stk.name}`}
                          onClick={() => {
                            recordRecent('sticker', stk.id);
                            onSelectSticker(stk);
                          }}
                          className="w-full flex flex-col items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <img
                            src={stk.imageUrl}
                            alt={stk.name}
                            referrerPolicy="no-referrer"
                            className="w-16 h-16 object-contain transition-transform group-hover:scale-105"
                          />
                          <span className="text-[11px] font-medium text-neutral-700 dark:text-neutral-200 truncate max-w-full">
                            {stk.name}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Favourite sticker ${stk.name}`}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            toggleFavourite('sticker', stk.id);
                          }}
                          className={`absolute top-1.5 right-1.5 p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer ${
                            isFav ? 'opacity-100 text-amber-500' : 'text-neutral-400 hover:text-amber-500'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5 fill-current" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )
            )}

            {/* 4. INTERNET GIF LIBRARY */}
            {tab === 'gifs' && (
              !canSendGifs ? (
                <p className="text-xs text-neutral-500 py-8 text-center">
                  Your role in this channel does not permit sending GIFs.
                </p>
              ) : loadingGifs ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-neutral-400">
                  <Loader2 className="w-5 h-5 animate-spin text-[#FCCD31]" />
                  <span className="text-xs">Loading animated GIFs...</span>
                </div>
              ) : previewGif ? (
                <div className="space-y-2.5 p-2 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-white/10">
                  <div className="relative rounded-xl overflow-hidden bg-neutral-900 flex items-center justify-center max-h-48">
                    <img
                      src={previewGif.url}
                      alt={previewGif.title}
                      referrerPolicy="no-referrer"
                      className="max-h-48 w-auto object-contain"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {previewGif.title}
                      </p>
                      <p className="text-[11px] text-neutral-500 truncate">{previewGif.attribution}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewGif(null)}
                        className="h-8 px-3 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-medium text-neutral-600 dark:text-neutral-300 cursor-pointer"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          recordRecent('gif', previewGif.url);
                          onSelectGif(previewGif);
                          setPreviewGif(null);
                        }}
                        className="h-8 px-3.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
                      >
                        Send GIF
                      </button>
                    </div>
                  </div>
                </div>
              ) : visibleGifs.length === 0 ? (
                <p className="text-xs text-neutral-500 py-8 text-center">No GIFs found for this query.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {visibleGifs.map((gif) => {
                    const isBroken = brokenGifIds[gif.id];
                    const isFav = prefs.favouriteGifs.includes(gif.url);
                    return (
                      <div
                        key={gif.id}
                        className="group relative rounded-xl overflow-hidden border border-neutral-200/70 dark:border-white/10 hover:border-[#FCCD31] bg-neutral-900 h-28"
                      >
                        {isBroken ? (
                          <div className="w-full h-full flex flex-col items-center justify-center text-neutral-400 text-[11px] p-2 text-center">
                            <ImageOff className="w-4 h-4 mb-1" />
                            <span>GIF unavailable</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Send GIF ${gif.title}`}
                            onClick={() => {
                              recordRecent('gif', gif.url);
                              onSelectGif(gif);
                            }}
                            className="w-full h-full block cursor-pointer"
                          >
                            <img
                              src={gif.previewUrl || gif.url}
                              alt={gif.title}
                              referrerPolicy="no-referrer"
                              onError={() => setBrokenGifIds((prev) => ({ ...prev, [gif.id]: true }))}
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2 py-1 text-left">
                              <p className="text-[10px] font-medium text-white truncate">{gif.title}</p>
                            </div>
                          </button>
                        )}
                        {!isBroken && (
                          <div className="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setPreviewGif(gif);
                              }}
                              className="h-6 px-1.5 rounded bg-black/65 text-[10px] font-semibold text-white cursor-pointer"
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              aria-label={`Favourite GIF ${gif.title}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                toggleFavourite('gif', gif.url);
                              }}
                              className={`h-6 w-6 rounded bg-black/65 inline-flex items-center justify-center cursor-pointer ${
                                isFav ? 'text-amber-400' : 'text-white'
                              }`}
                            >
                              <Star className="w-3 h-3 fill-current" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </div>

          {/* Attribution / Report / Owner Actions Footer */}
          {reportingItem ? (
            <form
              onSubmit={handleSubmitReport}
              className="px-3 py-2 border-t border-neutral-200/80 dark:border-white/10 bg-neutral-50 dark:bg-neutral-950 flex items-center gap-2"
            >
              <input
                type="text"
                required
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                placeholder={`Reason for reporting ${reportingItem.label}...`}
                className="flex-1 h-7 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-neutral-100"
              />
              <button
                type="submit"
                className="h-7 px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
              >
                Report
              </button>
              <button
                type="button"
                onClick={() => setReportingItem(null)}
                className="h-7 px-2 rounded-lg text-[11px] text-neutral-500 cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="px-3 py-2 border-t border-neutral-200/80 dark:border-white/10 bg-neutral-50/90 dark:bg-neutral-950/90 flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
              {tab === 'custom_emoji' && hoveredEmoji ? (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    <img src={hoveredEmoji.imageUrl} alt="" className="w-5 h-5 object-contain shrink-0" />
                    <span className="truncate">
                      <strong className="text-neutral-800 dark:text-neutral-200 font-mono">
                        {hoveredEmoji.shortcode}
                      </strong>{' '}
                      · @{hoveredEmoji.uploaderUsername} · {hoveredEmoji.scope}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {(hoveredEmoji.uploaderId === currentUser.uid || currentUser.isPlatformAdmin) && (
                      <button
                        type="button"
                        aria-label={`Delete ${hoveredEmoji.shortcode}`}
                        onClick={() => handleDeleteOwnItem('emoji', hoveredEmoji.id)}
                        className="p-1 text-neutral-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Report ${hoveredEmoji.shortcode}`}
                      onClick={() =>
                        setReportingItem({ type: 'emoji', id: hoveredEmoji.id, label: hoveredEmoji.shortcode })
                      }
                      className="p-1 text-neutral-400 hover:text-amber-500 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              ) : tab === 'stickers' && hoveredSticker ? (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    <img src={hoveredSticker.imageUrl} alt="" className="w-5 h-5 object-contain shrink-0" />
                    <span className="truncate">
                      <strong className="text-neutral-800 dark:text-neutral-200">{hoveredSticker.name}</strong> · @
                      {hoveredSticker.uploaderUsername}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {(hoveredSticker.uploaderId === currentUser.uid || currentUser.isPlatformAdmin) && (
                      <button
                        type="button"
                        aria-label={`Delete sticker ${hoveredSticker.name}`}
                        onClick={() => handleDeleteOwnItem('sticker', hoveredSticker.id)}
                        className="p-1 text-neutral-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Report sticker ${hoveredSticker.name}`}
                      onClick={() =>
                        setReportingItem({ type: 'sticker', id: hoveredSticker.id, label: hoveredSticker.name })
                      }
                      className="p-1 text-neutral-400 hover:text-amber-500 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              ) : tab === 'gifs' ? (
                <span className="inline-flex items-center gap-1.5 truncate">
                  <TrendingUp className="w-3.5 h-3.5 text-[#FCCD31]" />
                  <span>GIF Search · Attribution: {gifSourceLabel}</span>
                </span>
              ) : (
                <span>Global Library synced across all DMs, groups &amp; servers</span>
              )}
            </div>
          )}
        </>
      )}

      {/* Crop Modal for Custom Emoji / Sticker Upload */}
      {cropFile && (
        <ImageCropModal
          file={cropFile}
          aspect="square"
          outputSize={{ width: 256, height: 256 }}
          title={uploadMode === 'emoji' ? 'Crop & Preview Custom Emoji' : 'Crop & Preview Custom Sticker'}
          onCancel={() => setCropFile(null)}
          onConfirm={(res) => {
            setCroppedAsset(res);
            setCropFile(null);
          }}
        />
      )}
    </div>
  );
};
