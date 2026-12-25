import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BadgeCheck,
  Camera,
  Check,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { RoleBadgeIcon, StyledDisplayName, UserAvatar } from './BrandMark';
import { ImageCropModal, type CroppedMediaResult } from './ImageCropModal';
import {
  ProfileGradientPicker,
  type ProfileGradientChangePayload,
} from './ProfileGradientPicker';
import { TagEmojiPickerEditor } from './TagEmojiPickerEditor';
import { uploadMediaDataUrl } from '../lib/api';
import { tryUploadToFirebaseStorage } from '../lib/firebase';
import { cacheUploadedMediaDataUrl, useResilientMediaUrl } from '../lib/mediaVault';
import {
  discardPendingAvatarCustomization,
  flushAvatarCustomizationSave,
  getAvatarSaveSnapshot,
  queueAvatarCustomizationPatch,
  retryFailedAvatarCustomizationSave,
  subscribeAvatarSaveState,
  type AvatarSaveSnapshot,
  type ProfileCustomizationPatch,
} from '../lib/avatarCustomizationSync';
import type { ResolvedRoleBadge } from '../utils/permissions';
import {
  buildSmoothCssGradient,
  resolveProfileGradientContrast,
  resolveUserGradientState,
  type GradientColorStop,
  type GradientDirection,
} from '../utils/profileGradients';
import { RichMessageText } from '../utils/renderRichContent';
import {
  inferMimeFromFileName,
  normalizeUsername,
  validateProfileImageFile,
  validateUsernameFormat,
} from '../utils/validation';
import {
  AVATAR_DECORATION_CATALOG,
  AVATAR_DECORATIONS,
  BANNER_DECORATIONS,
  DISPLAY_FONTS,
  NAME_COLOR_PRESETS,
  NAME_EFFECTS,
  NAME_PLATES,
  normalizeNameColor,
} from '../utils/profileStyles';
import type {
  AvatarDecorationStyle,
  BannerDecorationStyle,
  CustomEmojiItem,
  DisplayFontName,
  NameEffectName,
  NamePlateStyle,
  UserProfileData,
  UserStatus,
  UserTagEmojiItem,
} from '../types/mastodon';

interface ProfileViewProps {
  currentUser: UserProfileData;
  globalEmojis?: CustomEmojiItem[];
  userTagEmojis?: UserTagEmojiItem[];
  onTagEmojisChange?: React.Dispatch<React.SetStateAction<UserTagEmojiItem[]>>;
  onUpdated: (user: UserProfileData) => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const BIO_EMOJIS = ['✨', '💛', '🚀', '🎨', '🎧', '⚡', '🌸', '💎'];

export const ProfileView: React.FC<ProfileViewProps> = ({
  currentUser,
  globalEmojis = [],
  userTagEmojis = [],
  onTagEmojisChange,
  onUpdated,
  onToast,
}) => {
  const [displayName, setDisplayName] = useState(currentUser.displayName);
  const [username, setUsername] = useState(currentUser.username);
  const [bio, setBio] = useState(currentUser.bio);
  const [status, setStatus] = useState<UserStatus>(currentUser.status);
  const [customActivity, setCustomActivity] = useState(currentUser.customActivity || '');
  const [avatarUrl, setAvatarUrl] = useState(currentUser.avatarUrl);
  const [bannerUrl, setBannerUrl] = useState(currentUser.bannerUrl);
  const [displayFont, setDisplayFont] = useState<DisplayFontName>(currentUser.displayFont);
  const [nameEffect, setNameEffect] = useState<NameEffectName>(currentUser.nameEffect);
  const [nameColor, setNameColor] = useState<string>(() => normalizeNameColor(currentUser.nameColor));
  const [nameColorDraft, setNameColorDraft] = useState<string>(() => normalizeNameColor(currentUser.nameColor));
  const [namePlate, setNamePlate] = useState<NamePlateStyle>(currentUser.namePlate);
  const initialGrad = resolveUserGradientState(currentUser);
  const [accentColor, setAccentColor] = useState(currentUser.accentColor || '#FCCD31');
  const [profileGradient, setProfileGradient] = useState(initialGrad.css);
  const [gradientPresetId, setGradientPresetId] = useState<string | null>(initialGrad.presetId);
  const [gradientDirection, setGradientDirection] = useState<GradientDirection>(initialGrad.direction);
  const [gradientIsCustom, setGradientIsCustom] = useState<boolean>(initialGrad.isCustom);
  const [gradientStops, setGradientStops] = useState<GradientColorStop[]>(initialGrad.stops);
  const [profileTheme, setProfileTheme] = useState(currentUser.profileTheme);
  const [avatarDecoration, setAvatarDecoration] = useState<AvatarDecorationStyle>(currentUser.avatarDecoration);
  const [bannerDecoration, setBannerDecoration] = useState<BannerDecorationStyle>(currentUser.bannerDecoration);
  const [communityTagText, setCommunityTagText] = useState(currentUser.communityTagText);
  const [communityTagColor, setCommunityTagColor] = useState(currentUser.communityTagColor || '#FCCD31');
  const [communityTagEmojiId, setCommunityTagEmojiId] = useState(currentUser.communityTagEmojiId || '');
  const [communityTagEmojiUrl, setCommunityTagEmojiUrl] = useState(currentUser.communityTagEmojiUrl || '');
  const [communityTagEmojiName, setCommunityTagEmojiName] = useState(currentUser.communityTagEmojiName || '');
  const [communityTagEmojiAnimated, setCommunityTagEmojiAnimated] = useState(
    Boolean(currentUser.communityTagEmojiAnimated)
  );
  const [saving, setSaving] = useState(false);
  const [saveSnapshot, setSaveSnapshot] = useState<AvatarSaveSnapshot>(() =>
    getAvatarSaveSnapshot(currentUser.uid)
  );
  const [usernameValidationError, setUsernameValidationError] = useState<string | null>(null);
  const [decorationSearch, setDecorationSearch] = useState('');

  // Crop & Upload Progress State
  const [pendingCrop, setPendingCrop] = useState<{ file: File; kind: 'avatar' | 'banner' } | null>(null);
  const [uploadingKind, setUploadingKind] = useState<'avatar' | 'banner' | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const currentUserRef = useRef<UserProfileData>(currentUser);
  currentUserRef.current = currentUser;
  const lastAppliedSyncKeyRef = useRef<string>(
    `${currentUser.uid}:${currentUser.profileRevision || 0}:${currentUser.profileUpdatedAt || ''}`
  );

  const applyProfileToFormState = (source: UserProfileData) => {
    const savedGrad = resolveUserGradientState(source);
    setDisplayName(source.displayName);
    setUsername(source.username);
    setUsernameValidationError(null);
    setBio(source.bio);
    setStatus(source.status);
    setCustomActivity(source.customActivity || '');
    setAvatarUrl(source.avatarUrl);
    setBannerUrl(source.bannerUrl);
    const savedNameColor = normalizeNameColor(source.nameColor);
    setDisplayFont(source.displayFont);
    setNameEffect(source.nameEffect);
    setNameColor(savedNameColor);
    setNameColorDraft(savedNameColor);
    setNamePlate(source.namePlate);
    setAccentColor(source.accentColor || '#FCCD31');
    setProfileGradient(savedGrad.css);
    setGradientPresetId(savedGrad.presetId);
    setGradientDirection(savedGrad.direction);
    setGradientIsCustom(savedGrad.isCustom);
    setGradientStops(savedGrad.stops);
    setProfileTheme(source.profileTheme);
    setAvatarDecoration(source.avatarDecoration);
    setBannerDecoration(source.bannerDecoration);
    setCommunityTagText(source.communityTagText);
    setCommunityTagColor(source.communityTagColor || '#FCCD31');
    setCommunityTagEmojiId(source.communityTagEmojiId || '');
    setCommunityTagEmojiUrl(source.communityTagEmojiUrl || '');
    setCommunityTagEmojiName(source.communityTagEmojiName || '');
    setCommunityTagEmojiAnimated(Boolean(source.communityTagEmojiAnimated));
  };

  const resetToSavedProfile = () => {
    applyProfileToFormState(currentUser);
  };

  // Subscribe to lifecycle-independent save status ('idle' | 'saving' | 'saved' | 'error')
  useEffect(() => {
    return subscribeAvatarSaveState(currentUser.uid, (snap) => {
      setSaveSnapshot(snap);
    });
  }, [currentUser.uid]);

  // Flush (never cancel!) any pending debounced customization save when navigating away from ProfileView
  useEffect(() => {
    const uidOnMount = currentUser.uid;
    return () => {
      void flushAvatarCustomizationSave(uidOnMount);
    };
  }, [currentUser.uid]);

  // Sync editor when user switches accounts OR when a newer confirmed cross-device revision arrives while idle
  useEffect(() => {
    const nextSyncKey = `${currentUser.uid}:${currentUser.profileRevision || 0}:${currentUser.profileUpdatedAt || ''}`;
    const prevUid = lastAppliedSyncKeyRef.current.split(':')[0];
    if (prevUid !== currentUser.uid) {
      lastAppliedSyncKeyRef.current = nextSyncKey;
      applyProfileToFormState(currentUser);
      return;
    }
    if (
      nextSyncKey !== lastAppliedSyncKeyRef.current &&
      !getAvatarSaveSnapshot(currentUser.uid).hasPendingChanges
    ) {
      lastAppliedSyncKeyRef.current = nextSyncKey;
      applyProfileToFormState(currentUser);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.uid, currentUser.profileRevision, currentUser.profileUpdatedAt]);

  const scheduleAutosave = (
    patch: ProfileCustomizationPatch,
    opts?: { immediate?: boolean; debounceMs?: number }
  ) => {
    queueAvatarCustomizationPatch(
      currentUserRef.current.uid,
      currentUserRef.current,
      patch,
      opts
    );
  };

  const handleSelectImage = (file: File, kind: 'avatar' | 'banner') => {
    const mime = inferMimeFromFileName(file.name, file.type);
    const check = validateProfileImageFile(mime, file.size);
    if (!check.valid) {
      onToast(check.error || 'Unsupported image format.', 'error');
      return;
    }
    setPendingCrop({ file, kind });
  };

  const persistMediaFieldImmediately = async (
    kind: 'avatar' | 'banner',
    nextUrl: string
  ): Promise<void> => {
    const patchBody: ProfileCustomizationPatch =
      kind === 'avatar' ? { avatarUrl: nextUrl } : { bannerUrl: nextUrl };
    scheduleAutosave(patchBody, { immediate: true });
    const saved = await flushAvatarCustomizationSave(currentUserRef.current.uid);
    if (saved) {
      onUpdated(saved);
    }
  };

  const decodeDataUrlToFile = (dataUrl: string, fileName: string, fallbackMime: string): File | null => {
    try {
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) return null;
      const header = dataUrl.slice(0, commaIdx);
      const b64 = dataUrl.slice(commaIdx + 1);
      const mimeMatch = header.match(/^data:([^;]+);base64$/i);
      const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
      const binStr = atob(b64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i += 1) {
        bytes[i] = binStr.charCodeAt(i);
      }
      return new File([bytes], fileName, { type: mime });
    } catch {
      return null;
    }
  };

  const handleCroppedUpload = async (cropped: CroppedMediaResult) => {
    if (!pendingCrop) return;
    const kind = pendingCrop.kind;
    setPendingCrop(null);
    setUploadingKind(kind);
    setUploadProgress(15);
    try {
      let resolvedUrl = '';
      const fileCandidate = decodeDataUrlToFile(cropped.dataUrl, cropped.fileName, cropped.mimeType);
      if (fileCandidate) {
        const fbStorageUrl = await tryUploadToFirebaseStorage(
          fileCandidate,
          kind === 'avatar' ? 'avatars' : 'banners'
        );
        if (fbStorageUrl) {
          resolvedUrl = fbStorageUrl;
          setUploadProgress(100);
        }
      }
      if (!resolvedUrl) {
        const res = await uploadMediaDataUrl(
          {
            fileName: cropped.fileName,
            mimeType: cropped.mimeType,
            dataUrl: cropped.dataUrl,
            purpose: 'profile',
          },
          (pct) => setUploadProgress(pct)
        );
        resolvedUrl = res.url;
        await cacheUploadedMediaDataUrl(resolvedUrl, cropped.dataUrl);
      }
      if (kind === 'avatar') setAvatarUrl(resolvedUrl);
      else setBannerUrl(resolvedUrl);
      await persistMediaFieldImmediately(kind, resolvedUrl);
      onToast(
        `${kind === 'avatar' ? 'Profile picture' : 'Profile banner'} uploaded and saved permanently!`,
        'success'
      );
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Image upload failed.', 'error');
    } finally {
      setUploadingKind(null);
      setUploadProgress(0);
    }
  };

  const resilientEditorBanner = useResilientMediaUrl(bannerUrl);

  const handleRemoveMedia = async (kind: 'avatar' | 'banner') => {
    if (kind === 'avatar') setAvatarUrl('');
    else setBannerUrl('');
    try {
      await persistMediaFieldImmediately(kind, '');
      onToast(
        `${kind === 'avatar' ? 'Profile picture' : 'Profile banner'} removed and saved.`,
        'info'
      );
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to remove image.', 'error');
    }
  };

  const handleCancelChanges = () => {
    const reverted = discardPendingAvatarCustomization(currentUser.uid);
    applyProfileToFormState(reverted || currentUser);
    if (reverted) {
      onUpdated(reverted);
    }
    onToast('Discarded unsaved profile changes.', 'info');
  };

  const handleGradientStateChange = (next: ProfileGradientChangePayload) => {
    setProfileGradient(next.profileGradient);
    setGradientPresetId(next.gradientPresetId);
    setGradientDirection(next.gradientDirection);
    setGradientIsCustom(next.gradientIsCustom);
    setGradientStops(next.gradientStops);
    scheduleAutosave({
      profileGradient: next.profileGradient,
      gradientPresetId: next.gradientPresetId || '',
      gradientDirection: next.gradientDirection,
      gradientIsCustom: next.gradientIsCustom,
      gradientStops: next.gradientStops,
    });
  };

  const handleSaveCustomGradientImmediate = async (next: ProfileGradientChangePayload) => {
    setSaving(true);
    try {
      scheduleAutosave(
        {
          profileGradient: next.profileGradient,
          gradientPresetId: next.gradientPresetId || '',
          gradientDirection: next.gradientDirection,
          gradientIsCustom: next.gradientIsCustom,
          gradientStops: next.gradientStops,
        },
        { immediate: true }
      );
      const saved = await flushAvatarCustomizationSave(currentUser.uid);
      if (saved) {
        onUpdated(saved);
        onToast('Custom profile gradient saved permanently!', 'success');
      } else {
        onToast('Save failed — use Retry to complete saving.', 'error');
      }
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to save custom gradient.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const buildCurrentFullPatch = (): ProfileCustomizationPatch => ({
    displayName,
    username: normalizeUsername(username),
    bio,
    status,
    customActivity,
    avatarUrl,
    bannerUrl,
    displayFont,
    nameEffect,
    nameColor,
    namePlate,
    accentColor,
    profileGradient,
    gradientPresetId: gradientPresetId || '',
    gradientDirection,
    gradientIsCustom,
    gradientStops,
    profileTheme,
    avatarDecoration,
    bannerDecoration,
    communityTagText,
    communityTagColor,
    communityTagEmojiId,
    communityTagEmojiUrl,
    communityTagEmojiName,
    communityTagEmojiAnimated,
  });

  const handleRetryFailedSave = async () => {
    setSaving(true);
    try {
      const saved = await retryFailedAvatarCustomizationSave(currentUser.uid, currentUser);
      if (saved) {
        onUpdated(saved);
        onToast('Avatar & profile customizations saved!', 'success');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUname = normalizeUsername(username);
    const unameCheck = validateUsernameFormat(cleanUname);
    if (!unameCheck.valid) {
      setUsernameValidationError(unameCheck.error || 'Invalid username.');
      onToast(unameCheck.error || 'Invalid username.', 'error');
      return;
    }
    setUsernameValidationError(null);
    setSaving(true);
    try {
      scheduleAutosave(buildCurrentFullPatch(), { immediate: true });
      const saved = await flushAvatarCustomizationSave(currentUser.uid);
      const latestSnap = getAvatarSaveSnapshot(currentUser.uid);
      if (saved && latestSnap.status !== 'error') {
        onUpdated(saved);
        onToast('Profile changes saved permanently!', 'success');
      } else if (latestSnap.errorMessage) {
        onToast(latestSnap.errorMessage, 'error');
      }
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const savedGradBaseline = resolveUserGradientState(currentUser);
  const currentStopsSpec = gradientStops
    .map((s) => `${s.color}@${s.position}`)
    .join('|');
  const savedStopsSpec = savedGradBaseline.stops
    .map((s) => `${s.color}@${s.position}`)
    .join('|');
  const hasUnsavedChanges =
    displayName !== currentUser.displayName ||
    username !== currentUser.username ||
    bio !== currentUser.bio ||
    status !== currentUser.status ||
    customActivity !== (currentUser.customActivity || '') ||
    avatarUrl !== currentUser.avatarUrl ||
    bannerUrl !== currentUser.bannerUrl ||
    displayFont !== currentUser.displayFont ||
    nameEffect !== currentUser.nameEffect ||
    nameColor !== normalizeNameColor(currentUser.nameColor) ||
    namePlate !== currentUser.namePlate ||
    accentColor !== (currentUser.accentColor || '#FCCD31') ||
    profileGradient !== savedGradBaseline.css ||
    (gradientPresetId || null) !== (savedGradBaseline.presetId || null) ||
    gradientDirection !== savedGradBaseline.direction ||
    gradientIsCustom !== savedGradBaseline.isCustom ||
    currentStopsSpec !== savedStopsSpec ||
    profileTheme !== currentUser.profileTheme ||
    avatarDecoration !== currentUser.avatarDecoration ||
    bannerDecoration !== currentUser.bannerDecoration ||
    communityTagText !== currentUser.communityTagText ||
    communityTagColor !== (currentUser.communityTagColor || '#FCCD31') ||
    communityTagEmojiId !== (currentUser.communityTagEmojiId || '') ||
    communityTagEmojiUrl !== (currentUser.communityTagEmojiUrl || '');

  const previewUser: UserProfileData = {
    ...currentUser,
    displayName: displayName || currentUser.displayName,
    username: username || currentUser.username,
    bio,
    status,
    customActivity,
    avatarUrl,
    bannerUrl,
    displayFont,
    nameEffect,
    nameColor,
    namePlate,
    accentColor,
    profileGradient,
    gradientPresetId: gradientPresetId || undefined,
    gradientDirection,
    gradientIsCustom,
    gradientStops,
    profileTheme,
    avatarDecoration,
    bannerDecoration,
    communityTagText,
    communityTagColor,
    communityTagEmojiId,
    communityTagEmojiUrl,
    communityTagEmojiName,
    communityTagEmojiAnimated,
  };

  const isAutosaving = saving || saveSnapshot.status === 'saving';

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-100">
              Profile Studio
            </h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Customize your avatar, banner, fonts, iridescent name effects, and community tag — changes autosave permanently.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Explicit Save Status Indicator (Saving / Saved / Save Failed + Retry) */}
            {isAutosaving ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="avatar-save-status"
                className="h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white/80 dark:bg-neutral-900/80 text-xs font-semibold text-neutral-700 dark:text-neutral-300 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8F6300] dark:text-[#FCCD31]" />
                <span>Saving...</span>
              </div>
            ) : saveSnapshot.status === 'error' ? (
              <div
                role="alert"
                data-testid="avatar-save-status"
                title={saveSnapshot.errorMessage || undefined}
                className="h-10 px-3 rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50/90 dark:bg-red-950/35 text-xs font-semibold text-red-700 dark:text-red-300 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Save Failed</span>
                <button
                  type="button"
                  onClick={() => void handleRetryFailedSave()}
                  className="ml-1 h-7 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              </div>
            ) : saveSnapshot.status === 'saved' && !hasUnsavedChanges ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="avatar-save-status"
                className="h-10 px-3 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>Saved</span>
              </div>
            ) : null}

            <button
              type="button"
              onClick={handleCancelChanges}
              disabled={(!hasUnsavedChanges && !saveSnapshot.hasPendingChanges) || isAutosaving}
              className="h-10 px-4 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-neutral-300 text-xs font-semibold text-neutral-700 dark:text-neutral-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isAutosaving || uploadingKind !== null}
              className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Check className="w-4 h-4" />
              <span>{isAutosaving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Customization Controls */}
          <form onSubmit={handleSave} className="lg:col-span-7 space-y-6">
            {/* Identity & Bio */}
            <section className="p-5 rounded-2xl liquid-glass space-y-4">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Identity, Avatar &amp; Banner</h2>

              {/* Profile Picture & Banner Interactive Media Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/webp,image/gif,image/jpeg,image/avif,.avif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleSelectImage(f, 'avatar');
                  }}
                />
                <input
                  ref={bannerInputRef}
                  type="file"
                  accept="image/png,image/webp,image/gif,image/jpeg,image/avif,.avif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleSelectImage(f, 'banner');
                  }}
                />

                {/* Avatar Card */}
                <div className="p-3.5 rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-white/70 dark:bg-neutral-950/50 space-y-2.5">
                  <div className="flex items-center gap-3">
                    <UserAvatar user={previewUser} size="lg" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">Profile Picture</p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        JPG, PNG, WEBP, AVIF, GIF · up to 10 MB
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => avatarInputRef.current?.click()}
                      className="flex-1 h-9 px-3 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{avatarUrl ? 'Replace Avatar' : 'Upload Avatar'}</span>
                    </button>
                    {avatarUrl && (
                      <button
                        type="button"
                        aria-label="Remove profile picture"
                        onClick={() => void handleRemoveMedia('avatar')}
                        className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Banner Card */}
                <div className="p-3.5 rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-white/70 dark:bg-neutral-950/50 space-y-2.5">
                  <div
                    className="h-12 w-full rounded-xl overflow-hidden border border-neutral-200/60 dark:border-white/10"
                    style={{
                      background:
                        resilientEditorBanner.src && !resilientEditorBanner.failed
                          ? undefined
                          : profileGradient || 'linear-gradient(135deg,#FCCD31,#FFE066)',
                    }}
                  >
                    {resilientEditorBanner.src && !resilientEditorBanner.failed && (
                      <img
                        src={resilientEditorBanner.src}
                        alt="Banner preview"
                        referrerPolicy="no-referrer"
                        onError={resilientEditorBanner.onError}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => bannerInputRef.current?.click()}
                      className="flex-1 h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31] text-xs font-semibold text-neutral-800 dark:text-neutral-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                      <span>{bannerUrl ? 'Replace Banner' : 'Upload Banner'}</span>
                    </button>
                    {bannerUrl && (
                      <button
                        type="button"
                        aria-label="Remove profile banner"
                        onClick={() => void handleRemoveMedia('banner')}
                        className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {uploadingKind && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                    <span>Uploading {uploadingKind === 'avatar' ? 'profile picture' : 'profile banner'}...</span>
                    <span className="tabular-nums">{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full bg-[#FCCD31] transition-all"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="prof-dn" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Display Name
                  </label>
                  <input
                    id="prof-dn"
                    type="text"
                    value={displayName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDisplayName(val);
                      if (val.trim().length > 0) {
                        scheduleAutosave({ displayName: val });
                      }
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="prof-un" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Unique Username
                  </label>
                  <input
                    id="prof-un"
                    type="text"
                    value={username}
                    onChange={(e) => {
                      const val = e.target.value;
                      setUsername(val);
                      const clean = normalizeUsername(val);
                      const check = validateUsernameFormat(clean);
                      if (check.valid) {
                        setUsernameValidationError(null);
                        scheduleAutosave({ username: clean }, { debounceMs: 480 });
                      } else {
                        setUsernameValidationError(check.error || 'Invalid username format.');
                      }
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                  {usernameValidationError && (
                    <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                      {usernameValidationError}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="prof-status" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Online Presence
                  </label>
                  <select
                    id="prof-status"
                    value={status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as UserStatus;
                      setStatus(nextStatus);
                      scheduleAutosave({ status: nextStatus }, { debounceMs: 180 });
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="online">Online</option>
                    <option value="idle">Idle</option>
                    <option value="dnd">Do Not Disturb</option>
                    <option value="offline">Invisible / Offline</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="prof-act" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Activity Status
                  </label>
                  <input
                    id="prof-act"
                    type="text"
                    value={customActivity}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomActivity(val);
                      scheduleAutosave({ customActivity: val });
                    }}
                    placeholder="What are you working on?"
                    className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="prof-bio" className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Bio (Supports Standard &amp; :custom: Emojis)
                  </label>
                  <div className="flex items-center gap-1">
                    {BIO_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          const nextBio = `${bio}${em}`;
                          setBio(nextBio);
                          scheduleAutosave({ bio: nextBio });
                        }}
                        aria-label={`Insert ${em}`}
                        className="text-xs px-1 hover:scale-110 transition-transform cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="prof-bio"
                  rows={3}
                  value={bio}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBio(val);
                    scheduleAutosave({ bio: val });
                  }}
                  placeholder="Tell people about yourself... try :ali: or :happy:"
                  className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
            </section>

            {/* 10 Display Name Fonts & 8 Name Effects */}
            <section className="p-5 rounded-2xl liquid-glass space-y-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  Display Name Fonts &amp; Effects (Free)
                </h2>
              </div>

              <div>
                <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-2">
                  Display Name Font Style (10 Styles)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {DISPLAY_FONTS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        setDisplayFont(f);
                        scheduleAutosave({ displayFont: f }, { debounceMs: 180 });
                      }}
                      className={`h-10 px-2 rounded-xl border text-xs transition-colors truncate cursor-pointer ${
                        displayFont === f
                          ? 'border-[#FCCD31] bg-[#FCCD31]/10 text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                          : 'border-neutral-200/80 dark:border-white/10 text-neutral-700 dark:text-neutral-300 hover:border-[#FCCD31]/40'
                      }`}
                    >
                      <StyledDisplayName name={f} font={f} nameColor={nameColor} />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-2">
                  Animated Name Effect (8 Styles)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {NAME_EFFECTS.map((eff) => (
                    <button
                      key={eff}
                      type="button"
                      onClick={() => {
                        setNameEffect(eff);
                        scheduleAutosave({ nameEffect: eff }, { debounceMs: 180 });
                      }}
                      className={`h-10 px-2.5 rounded-xl border text-xs transition-colors cursor-pointer ${
                        nameEffect === eff
                          ? 'border-[#FCCD31] bg-[#FCCD31]/10 font-semibold'
                          : 'border-neutral-200/80 dark:border-white/10 hover:border-[#FCCD31]/40'
                      }`}
                    >
                      <StyledDisplayName name={eff} effect={eff} nameColor={nameColor} />
                    </button>
                  ))}
                </div>
              </div>

              {/* Customizable Name Text Color */}
              <div className="p-3.5 rounded-xl bg-white/60 dark:bg-neutral-950/50 border border-neutral-200/80 dark:border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="prof-name-color"
                      className="block text-xs font-semibold text-neutral-800 dark:text-neutral-200"
                    >
                      Name Text Color
                    </label>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Colors your Solid name or blends into animated Gradient, Neon, Toon, Gummy, Prism, Aurora &amp; Chrome effects.
                    </p>
                  </div>
                  {nameColor && (
                    <button
                      type="button"
                      onClick={() => {
                        setNameColor('');
                        setNameColorDraft('');
                        scheduleAutosave({ nameColor: '' }, { debounceMs: 180 });
                      }}
                      className="h-7 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:border-[#FCCD31]/50 whitespace-nowrap cursor-pointer"
                    >
                      Reset Default
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {NAME_COLOR_PRESETS.map((preset) => {
                    const isSelected = nameColor === preset.value;
                    if (!preset.value) {
                      return (
                        <button
                          key="default"
                          type="button"
                          onClick={() => {
                            setNameColor('');
                            setNameColorDraft('');
                            scheduleAutosave({ nameColor: '' }, { debounceMs: 180 });
                          }}
                          className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-[#FCCD31] bg-[#FCCD31]/10 text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                              : 'border-neutral-200 dark:border-white/15 text-neutral-700 dark:text-neutral-300 hover:border-[#FCCD31]/40'
                          }`}
                        >
                          <span className="w-3.5 h-3.5 rounded-full border border-neutral-300 dark:border-white/25 bg-gradient-to-br from-neutral-900 via-neutral-500 to-white shrink-0" />
                          <span>Default</span>
                        </button>
                      );
                    }
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        title={`${preset.label} (${preset.value})`}
                        aria-label={`Set name color to ${preset.label}`}
                        onClick={() => {
                          setNameColor(preset.value);
                          setNameColorDraft(preset.value);
                          scheduleAutosave({ nameColor: preset.value }, { debounceMs: 180 });
                        }}
                        className={`w-8 h-8 rounded-lg border inline-flex items-center justify-center cursor-pointer transition-transform hover:scale-105 ${
                          isSelected
                            ? 'ring-2 ring-[#FCCD31] ring-offset-2 ring-offset-white dark:ring-offset-neutral-900 border-white/80'
                            : 'border-black/15 dark:border-white/15'
                        }`}
                        style={{ backgroundColor: preset.value }}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
                      </button>
                    );
                  })}

                  <div className="flex items-center gap-1.5 ml-auto">
                    <input
                      id="prof-name-color"
                      type="color"
                      aria-label="Custom name text color picker"
                      value={nameColor || '#FCCD31'}
                      onChange={(e) => {
                        const normalized = normalizeNameColor(e.target.value);
                        setNameColor(normalized);
                        setNameColorDraft(normalized);
                        scheduleAutosave({ nameColor: normalized }, { debounceMs: 180 });
                      }}
                      className="h-8 w-10 rounded-lg border border-neutral-200 dark:border-white/15 cursor-pointer bg-transparent"
                    />
                    <input
                      type="text"
                      data-testid="name-color-input"
                      aria-label="Custom name hex color"
                      maxLength={7}
                      value={nameColorDraft}
                      placeholder="Default"
                      onChange={(e) => {
                        const rawVal = e.target.value;
                        setNameColorDraft(rawVal);
                        if (rawVal.trim() === '') {
                          setNameColor('');
                          scheduleAutosave({ nameColor: '' }, { debounceMs: 220 });
                          return;
                        }
                        const withHash = rawVal.trim().startsWith('#') ? rawVal.trim() : `#${rawVal.trim()}`;
                        const normalized = normalizeNameColor(withHash);
                        if (normalized) {
                          setNameColor(normalized);
                          scheduleAutosave({ nameColor: normalized }, { debounceMs: 220 });
                        }
                      }}
                      onBlur={() => {
                        setNameColorDraft(nameColor);
                      }}
                      className="w-24 h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs font-mono text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                </div>
              </div>

              {/* Name Plate, Decorations, Community Tag & Gradient */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="prof-plate" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Name Plate
                  </label>
                  <select
                    id="prof-plate"
                    value={namePlate}
                    onChange={(e) => {
                      const nextPlate = e.target.value as NamePlateStyle;
                      setNamePlate(nextPlate);
                      scheduleAutosave({ namePlate: nextPlate }, { debounceMs: 180 });
                    }}
                    className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    {NAME_PLATES.map((np) => (
                      <option key={np} value={np}>
                        {np}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="prof-avdec" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Avatar Decoration
                  </label>
                  <select
                    id="prof-avdec"
                    value={avatarDecoration}
                    onChange={(e) => {
                      const nextAd = e.target.value as AvatarDecorationStyle;
                      setAvatarDecoration(nextAd);
                      scheduleAutosave({ avatarDecoration: nextAd }, { debounceMs: 180 });
                    }}
                    className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    {AVATAR_DECORATIONS.map((ad) => (
                      <option key={ad} value={ad}>
                        {ad}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="prof-bandec" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Banner Decoration
                  </label>
                  <select
                    id="prof-bandec"
                    value={bannerDecoration}
                    onChange={(e) => {
                      const nextBd = e.target.value as BannerDecorationStyle;
                      setBannerDecoration(nextBd);
                      scheduleAutosave({ bannerDecoration: nextBd }, { debounceMs: 180 });
                    }}
                    className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    {BANNER_DECORATIONS.map((bd) => (
                      <option key={bd} value={bd}>
                        {bd}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Visual Animated Avatar Decoration Gallery */}
              <div className="p-3.5 rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-white/60 dark:bg-neutral-950/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                      Avatar Decorations ({AVATAR_DECORATION_CATALOG.length - 1} Styles · Animated PNG &amp; Classic Rings)
                    </p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Selected: <span className="font-semibold text-[#8F6300] dark:text-[#FCCD31]">{avatarDecoration || 'None'}</span>
                    </p>
                  </div>
                  <div className="relative w-full sm:w-52">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={decorationSearch}
                      onChange={(e) => setDecorationSearch(e.target.value)}
                      placeholder="Filter decorations..."
                      aria-label="Filter avatar decorations"
                      className="w-full h-8 pl-8 pr-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2 max-h-60 overflow-y-auto p-1">
                  {AVATAR_DECORATION_CATALOG.filter((item) =>
                    !decorationSearch.trim()
                      ? true
                      : item.label.toLowerCase().includes(decorationSearch.trim().toLowerCase())
                  ).map((item) => {
                    const active = avatarDecoration === item.label;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          setAvatarDecoration(item.label);
                          scheduleAutosave({ avatarDecoration: item.label }, { debounceMs: 180 });
                        }}
                        className={`p-2 rounded-xl border flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer ${
                          active
                            ? 'border-[#FCCD31] bg-[#FCCD31]/10 ring-1 ring-[#FCCD31]'
                            : 'border-neutral-200/80 dark:border-white/10 bg-white/70 dark:bg-neutral-900/60 hover:border-[#FCCD31]/45'
                        }`}
                      >
                        <div className="w-11 h-11 flex items-center justify-center">
                          <UserAvatar
                            user={{
                              displayName: displayName || currentUser.displayName,
                              username: username || currentUser.username,
                              avatarUrl,
                              status,
                              accentColor,
                              avatarDecoration: item.label,
                            }}
                            size="sm"
                            showStatus={false}
                          />
                        </div>
                        <span className="text-[10px] font-medium leading-tight text-neutral-700 dark:text-neutral-200 line-clamp-1 w-full">
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="prof-tag-text" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Server Tag Badge Text
                  </label>
                  <input
                    id="prof-tag-text"
                    type="text"
                    maxLength={12}
                    value={communityTagText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCommunityTagText(val);
                      scheduleAutosave({ communityTagText: val });
                    }}
                    placeholder="e.g. VIP or ELITE"
                    className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="prof-tag-color" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Tag &amp; Accent Color
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="prof-tag-color"
                      type="color"
                      value={communityTagColor}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCommunityTagColor(val);
                        setAccentColor(val);
                        scheduleAutosave({ communityTagColor: val, accentColor: val });
                      }}
                      className="w-9 h-9 rounded-lg border border-neutral-200 cursor-pointer"
                    />
                    <span className="text-xs font-mono text-neutral-500">{communityTagColor}</span>
                  </div>
                </div>
                <div>
                  <label htmlFor="prof-theme" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Profile Card Theme
                  </label>
                  <select
                    id="prof-theme"
                    value={profileTheme}
                    onChange={(e) => {
                      const nextTheme = e.target.value as UserProfileData['profileTheme'];
                      setProfileTheme(nextTheme);
                      scheduleAutosave({ profileTheme: nextTheme }, { debounceMs: 180 });
                    }}
                    className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="light">Crisp Light</option>
                    <option value="glass-orange">Happer Yellow Glass</option>
                    <option value="dark">Warm Slate Dark</option>
                    <option value="obsidian">Obsidian Contrast</option>
                  </select>
                </div>
              </div>

              <TagEmojiPickerEditor
                userTagEmojis={userTagEmojis}
                onTagEmojisChange={onTagEmojisChange}
                selectedEmojiId={communityTagEmojiId}
                selectedEmojiUrl={communityTagEmojiUrl}
                selectedEmojiName={communityTagEmojiName}
                tagText={communityTagText}
                tagColor={communityTagColor}
                onSelect={(next) => {
                  const emojiId = next.emojiId || '';
                  const emojiUrl = next.emojiUrl || '';
                  const emojiName = next.emojiName || '';
                  const emojiAnimated = Boolean(next.emojiAnimated);
                  setCommunityTagEmojiId(emojiId);
                  setCommunityTagEmojiUrl(emojiUrl);
                  setCommunityTagEmojiName(emojiName);
                  setCommunityTagEmojiAnimated(emojiAnimated);
                  scheduleAutosave(
                    {
                      communityTagEmojiId: emojiId,
                      communityTagEmojiUrl: emojiUrl,
                      communityTagEmojiName: emojiName,
                      communityTagEmojiAnimated: emojiAnimated,
                    },
                    { immediate: true }
                  );
                }}
                onToast={onToast}
              />

              <ProfileGradientPicker
                profileGradient={profileGradient}
                gradientPresetId={gradientPresetId}
                gradientDirection={gradientDirection}
                gradientIsCustom={gradientIsCustom}
                gradientStops={gradientStops}
                saving={saving}
                onChange={handleGradientStateChange}
                onSaveCustomGradient={(next) => void handleSaveCustomGradientImmediate(next)}
              />
            </section>
          </form>

          {/* Right: Live Profile Card Preview */}
          <aside className="lg:col-span-5 sticky top-6 flex justify-center lg:justify-end">
            <div className="w-full max-w-[360px]">
              <ProfileCardDisplay
                user={previewUser}
                globalEmojis={globalEmojis}
                viewerUid={currentUser.uid}
                showNoteField
                topRightActions={
                  <button
                    type="button"
                    aria-label="Edit profile"
                    title="Edit profile"
                    onClick={() => document.getElementById('prof-dn')?.focus()}
                    className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white backdrop-blur-sm inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                }
              />
            </div>
          </aside>
        </div>
      </div>

      {pendingCrop && (
        <ImageCropModal
          file={pendingCrop.file}
          aspect={pendingCrop.kind === 'avatar' ? 'square' : 'banner'}
          title={pendingCrop.kind === 'avatar' ? 'Crop & Reposition Profile Picture' : 'Crop & Reposition Profile Banner'}
          onCancel={() => setPendingCrop(null)}
          onConfirm={(cropped) => void handleCroppedUpload(cropped)}
        />
      )}
    </div>
  );
};

export interface ProfileCardRoleChip {
  id: string;
  name: string;
  color: string;
  icon?: string;
  iconUrl?: string;
  showIcon?: boolean;
}

export interface ProfileCardServerInfo {
  name: string;
  iconUrl?: string;
  isVerified?: boolean;
  joinedAt?: string;
  tagLabel?: string;
  tagColor?: string;
  tagEmojiUrl?: string;
  tagEmojiName?: string;
}

export const ProfileCardDisplay: React.FC<{
  user: UserProfileData;
  globalEmojis?: CustomEmojiItem[];
  roleBadges?: ResolvedRoleBadge[];
  rolesList?: ProfileCardRoleChip[];
  serverInfo?: ProfileCardServerInfo;
  mutualFriendsCount?: number;
  mutualFriendUsers?: UserProfileData[];
  mutualServersCount?: number;
  viewerUid?: string;
  showNoteField?: boolean;
  topLeftAction?: React.ReactNode;
  topRightActions?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
}> = ({
  user,
  globalEmojis = [],
  roleBadges = [],
  rolesList,
  serverInfo,
  mutualFriendsCount = 0,
  mutualFriendUsers = [],
  mutualServersCount = 0,
  viewerUid,
  showNoteField = true,
  topLeftAction,
  topRightActions,
  actions,
  footer,
}) => {
  const resilientCardBanner = useResilientMediaUrl(user.bannerUrl);
  const showCardBanner = Boolean(resilientCardBanner.src) && !resilientCardBanner.failed;
  const resolvedGrad = resolveUserGradientState(user);
  const activeGradientCss =
    user.profileGradient ||
    resolvedGrad.css ||
    buildSmoothCssGradient(resolvedGrad.direction, resolvedGrad.stops);

  const contrast = resolveProfileGradientContrast(
    resolvedGrad.stops,
    resolvedGrad.direction
  );

  // Adaptive dark-tinted Discord aesthetic for dark/vibrant gradients;
  // crisp frosted light surface when the user picks a very bright custom gradient.
  const isLightTheme = contrast.isLight;
  const outerBackdropCss = isLightTheme
    ? `linear-gradient(180deg, rgba(255,255,255,0.72) 0%, rgba(250,248,242,0.88) 100%), ${activeGradientCss}`
    : `linear-gradient(180deg, rgba(16,16,20,0.78) 0%, rgba(10,10,14,0.92) 100%), ${activeGradientCss}`;
  const avatarCutoutColor = isLightTheme ? '#FAF8F2' : '#121216';
  const innerCardBg = isLightTheme ? 'rgba(255,255,255,0.76)' : 'rgba(11,11,15,0.68)';
  const innerCardBorder = isLightTheme ? 'rgba(20,20,19,0.08)' : 'rgba(255,255,255,0.08)';
  const dividerColor = isLightTheme ? 'rgba(20,20,19,0.10)' : 'rgba(255,255,255,0.10)';
  const primaryText = isLightTheme ? '#141413' : '#F2F3F5';
  const secondaryText = isLightTheme ? '#3F3F46' : '#DBDEE1';
  const mutedText = isLightTheme ? '#6B7280' : '#949BA4';
  const chipBg = isLightTheme ? 'rgba(20,20,19,0.06)' : 'rgba(30,31,36,0.90)';
  const chipBorder = isLightTheme ? 'rgba(20,20,19,0.12)' : 'rgba(255,255,255,0.10)';
  const badgeTrayBg = isLightTheme ? 'rgba(255,255,255,0.78)' : 'rgba(15,15,19,0.72)';

  const noteStorageKey = viewerUid ? `happer_profile_note_${viewerUid}_${user.uid}` : '';
  const [note, setNote] = useState<string>('');
  useEffect(() => {
    if (!noteStorageKey) {
      setNote('');
      return;
    }
    try {
      setNote(localStorage.getItem(noteStorageKey) || '');
    } catch {
      setNote('');
    }
  }, [noteStorageKey]);

  const handleNoteChange = (value: string) => {
    setNote(value);
    if (!noteStorageKey) return;
    try {
      if (value.trim()) localStorage.setItem(noteStorageKey, value);
      else localStorage.removeItem(noteStorageKey);
    } catch {
      // Ignore storage quota errors
    }
  };

  const statusDotColor =
    user.status === 'online'
      ? '#23A55A'
      : user.status === 'idle'
      ? '#F0B232'
      : user.status === 'dnd'
      ? '#F23F43'
      : '#80848E';

  const statusLabel =
    user.status === 'dnd'
      ? 'Do Not Disturb'
      : user.status.charAt(0).toUpperCase() + user.status.slice(1);

  const memberSinceFormatted = (() => {
    const d = new Date(user.createdAt);
    if (Number.isNaN(d.getTime())) return 'Happer Member';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  })();

  const serverJoinedFormatted = (() => {
    if (!serverInfo?.joinedAt) return '';
    const d = new Date(serverInfo.joinedAt);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  })();

  const displayRoles: ProfileCardRoleChip[] =
    rolesList && rolesList.length > 0
      ? rolesList
      : roleBadges.map((rb) => ({
          id: rb.roleId,
          name: rb.roleName,
          color: rb.color || '#FCCD31',
          icon: rb.icon,
          iconUrl: rb.iconUrl,
          showIcon: Boolean(rb.iconUrl || rb.icon),
        }));

  const hasDecorations =
    (user.avatarDecoration && user.avatarDecoration !== 'None') ||
    (user.bannerDecoration && user.bannerDecoration !== 'None');

  const showMutuals = mutualFriendsCount > 0 || mutualServersCount > 0;

  return (
    <div
      data-testid="profile-card-display"
      data-contrast-mode={contrast.isLight ? 'dark-ink' : 'light-ink'}
      className="rounded-[18px] p-[4px] shadow-2xl transition-all"
      style={{
        background: activeGradientCss,
      }}
    >
      <div
        className="rounded-[14px] overflow-hidden"
        style={{
          background: outerBackdropCss,
          color: primaryText,
        }}
      >
        {/* Top Banner Zone with Floating Circular Buttons */}
        <div className="h-[118px] w-full relative overflow-hidden">
          {showCardBanner ? (
            <>
              <img
                src={resilientCardBanner.src}
                alt={`${user.displayName} banner`}
                referrerPolicy="no-referrer"
                onError={resilientCardBanner.onError}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-black/20 pointer-events-none" />
            </>
          ) : (
            <div
              className="absolute inset-0"
              style={{ background: activeGradientCss }}
            />
          )}

          {topLeftAction && (
            <div className="absolute top-3 left-3 z-20 flex items-center gap-2">
              {topLeftAction}
            </div>
          )}

          {(topRightActions || (user.bannerDecoration && user.bannerDecoration !== 'None')) && (
            <div className="absolute top-3 right-3 z-20 flex items-center gap-2">
              {topRightActions}
            </div>
          )}
        </div>

        {/* Avatar Overlap + Compact Badge Tray */}
        <div className="px-4 flex items-end justify-between gap-2 relative z-10">
          <div
            className="-mt-[46px] relative p-[5px] rounded-full shrink-0"
            style={{ backgroundColor: avatarCutoutColor }}
          >
            <div className="w-[82px] h-[82px] rounded-full overflow-hidden flex items-center justify-center">
              <UserAvatar user={user} size="xl" showStatus={false} />
            </div>

            {/* Single crisp Discord-style presence glyph */}
            <span
              title={statusLabel}
              aria-label={statusLabel}
              className="absolute bottom-[4px] right-[4px] w-[22px] h-[22px] rounded-full border-[4px] flex items-center justify-center"
              style={{
                backgroundColor: statusDotColor,
                borderColor: avatarCutoutColor,
              }}
            >
              {user.status === 'dnd' && (
                <span className="w-[8px] h-[2.5px] rounded-full" style={{ backgroundColor: avatarCutoutColor }} />
              )}
              {user.status === 'idle' && (
                <span
                  className="w-[8px] h-[8px] rounded-full -translate-x-[2px] -translate-y-[2px]"
                  style={{ backgroundColor: avatarCutoutColor }}
                />
              )}
              {user.status === 'offline' && (
                <span className="w-[7px] h-[7px] rounded-full" style={{ backgroundColor: avatarCutoutColor }} />
              )}
            </span>
          </div>

          {/* Right Badge Tray (real user badges only) */}
          <div
            className="mb-1.5 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg backdrop-blur-sm border shrink-0 max-w-[190px] overflow-x-auto no-scrollbar"
            style={{
              backgroundColor: badgeTrayBg,
              borderColor: innerCardBorder,
            }}
          >
            <img
              src="/assets/aistudio/IMG_6302_60b138a2.png"
              alt="Happer Member"
              title="Happer Member"
              className="w-4 h-4 rounded-sm object-contain shrink-0"
            />
            {user.isPlatformAdmin && (
              <span title="Platform Admin" className="text-[#FCCD31] shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </span>
            )}
            {user.emailVerified && (
              <span title="Verified Account" className="text-sky-400 shrink-0">
                <BadgeCheck className="w-4 h-4" />
              </span>
            )}
            {hasDecorations && (
              <span title="Customized Profile" className="text-violet-400 shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
              </span>
            )}
            {user.communityTagEmojiUrl && (
              <img
                src={user.communityTagEmojiUrl}
                alt={user.communityTagEmojiName || 'Tag'}
                title={user.communityTagText || user.communityTagEmojiName || 'Community Tag'}
                referrerPolicy="no-referrer"
                className="w-4 h-4 object-contain shrink-0"
              />
            )}
            {roleBadges.slice(0, 2).map((rb) => (
              <span key={rb.roleId} title={rb.roleName} className="shrink-0">
                <RoleBadgeIcon badge={rb} size="xs" />
              </span>
            ))}
          </div>
        </div>

        {/* Inset Rounded Inner Card Panel */}
        <div
          className="mx-3.5 mt-2.5 mb-3.5 rounded-xl p-3.5 backdrop-blur-md space-y-3"
          style={{
            backgroundColor: innerCardBg,
            border: `1px solid ${innerCardBorder}`,
          }}
        >
          {/* Identity Block */}
          <div className="space-y-0.5">
            <div className="flex items-start justify-between gap-2">
              <div className="text-[20px] font-bold leading-tight min-w-0">
                <StyledDisplayName
                  name={user.displayName}
                  font={user.displayFont}
                  effect={user.nameEffect}
                  nameColor={user.nameColor}
                  namePlate={user.namePlate}
                  tagText={user.communityTagText}
                  tagColor={user.communityTagColor}
                  tagEmojiUrl={user.communityTagEmojiUrl}
                  tagEmojiName={user.communityTagEmojiName}
                  roleBadge={roleBadges[0]}
                  highContrastSurface={isLightTheme}
                />
              </div>
              {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
            </div>
            <div
              className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium"
              style={{ color: secondaryText }}
            >
              <span>{user.username}</span>
              {serverInfo?.tagLabel && (
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap"
                  style={{
                    color: serverInfo.tagColor || '#FCCD31',
                    borderColor: `${serverInfo.tagColor || '#FCCD31'}55`,
                    backgroundColor: `${serverInfo.tagColor || '#FCCD31'}18`,
                  }}
                >
                  {serverInfo.tagEmojiUrl && (
                    <img
                      src={serverInfo.tagEmojiUrl}
                      alt={serverInfo.tagEmojiName || 'Tag'}
                      referrerPolicy="no-referrer"
                      className="w-3 h-3 object-contain shrink-0"
                    />
                  )}
                  <span>{serverInfo.tagLabel}</span>
                </span>
              )}
            </div>
          </div>

          {/* Mutual Friends & Servers Row (when inspecting another user) */}
          {showMutuals && (
            <div className="flex items-center gap-2 text-[12px]" style={{ color: mutedText }}>
              {mutualFriendUsers.length > 0 && (
                <div className="flex items-center -space-x-1.5 shrink-0">
                  {mutualFriendUsers.slice(0, 3).map((mf) => (
                    <div
                      key={mf.uid}
                      className="w-5 h-5 rounded-full overflow-hidden ring-2"
                      style={{ ['--tw-ring-color' as string]: innerCardBg }}
                    >
                      <UserAvatar user={mf} size="xs" showStatus={false} />
                    </div>
                  ))}
                </div>
              )}
              <span className="truncate">
                {mutualFriendsCount > 0
                  ? `${mutualFriendsCount} Mutual Friend${mutualFriendsCount === 1 ? '' : 's'}`
                  : ''}
                {mutualFriendsCount > 0 && mutualServersCount > 0 ? ' • ' : ''}
                {mutualServersCount > 0
                  ? `${mutualServersCount} Mutual Server${mutualServersCount === 1 ? '' : 's'}`
                  : ''}
              </span>
            </div>
          )}

          {/* Hairline Divider */}
          <div className="border-t" style={{ borderColor: dividerColor }} />

          {/* ABOUT ME */}
          <div className="space-y-1">
            <h3
              className="text-[11px] font-bold uppercase tracking-wider"
              style={{ color: primaryText }}
            >
              About Me
            </h3>
            <p
              className="text-[13px] leading-relaxed whitespace-pre-wrap break-words"
              style={{ color: user.bio ? secondaryText : mutedText }}
            >
              {user.bio ? (
                <RichMessageText content={user.bio} globalEmojis={globalEmojis} />
              ) : (
                'No bio added yet.'
              )}
            </p>
          </div>

          {/* MEMBER SINCE */}
          <div className="space-y-1.5">
            <h3
              className="text-[11px] font-bold uppercase tracking-wider"
              style={{ color: primaryText }}
            >
              Member Since
            </h3>
            <div
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] tabular-nums"
              style={{ color: secondaryText }}
            >
              <span className="inline-flex items-center gap-1.5">
                <img
                  src="/assets/aistudio/IMG_6302_60b138a2.png"
                  alt="Happer"
                  className="w-3.5 h-3.5 rounded-sm object-contain shrink-0"
                />
                <span>{memberSinceFormatted}</span>
              </span>
              {serverInfo && serverJoinedFormatted && (
                <>
                  <span aria-hidden="true" style={{ color: mutedText }}>•</span>
                  <span className="inline-flex items-center gap-1.5">
                    {serverInfo.iconUrl ? (
                      <img
                        src={serverInfo.iconUrl}
                        alt={serverInfo.name}
                        referrerPolicy="no-referrer"
                        className="w-3.5 h-3.5 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <span
                        className="w-3.5 h-3.5 rounded-full inline-flex items-center justify-center text-[8px] font-bold bg-[#FCCD31] text-[#141413] shrink-0"
                      >
                        {serverInfo.name.charAt(0).toUpperCase()}
                      </span>
                    )}
                    <span>{serverJoinedFormatted}</span>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* ACTIVITY (real user custom activity only) */}
          {user.customActivity && (
            <div className="space-y-1.5">
              <h3
                className="text-[11px] font-bold uppercase tracking-wider"
                style={{ color: primaryText }}
              >
                Activity
              </h3>
              <div
                className="flex items-center gap-2.5 p-2.5 rounded-lg border"
                style={{ backgroundColor: chipBg, borderColor: chipBorder }}
              >
                <span className="w-8 h-8 rounded-md bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] inline-flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[12px] font-semibold truncate" style={{ color: primaryText }}>
                    {statusLabel}
                  </p>
                  <p className="text-[12px] truncate" style={{ color: secondaryText }}>
                    {user.customActivity}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ROLES */}
          {displayRoles.length > 0 && (
            <div className="space-y-1.5">
              <h3
                className="text-[11px] font-bold uppercase tracking-wider"
                style={{ color: primaryText }}
              >
                {serverInfo ? `Roles · ${serverInfo.name}` : 'Roles'}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {displayRoles.map((role) => (
                  <span
                    key={role.id}
                    className="inline-flex items-center gap-1.5 px-2 py-[3px] rounded-[5px] text-[11px] font-medium border"
                    style={{
                      backgroundColor: chipBg,
                      borderColor: chipBorder,
                      color: secondaryText,
                    }}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: role.color || '#FCCD31' }}
                    />
                    {role.showIcon && (role.iconUrl || role.icon) && (
                      <RoleBadgeIcon
                        badge={{
                          roleName: role.name,
                          color: role.color,
                          icon: role.icon || 'shield',
                          iconUrl: role.iconUrl,
                        }}
                        size="xs"
                      />
                    )}
                    <span className="truncate max-w-[140px]">{role.name}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* NOTE */}
          {showNoteField && (
            <div className="space-y-1">
              <label
                htmlFor={`profile-note-${user.uid}`}
                className="block text-[11px] font-bold uppercase tracking-wider"
                style={{ color: primaryText }}
              >
                Note
              </label>
              <textarea
                id={`profile-note-${user.uid}`}
                rows={1}
                value={note}
                onChange={(e) => handleNoteChange(e.target.value)}
                placeholder="Click to add a note"
                className="w-full resize-none bg-transparent text-[12px] leading-snug rounded-md px-1.5 py-1 -mx-1.5 outline-none transition-colors focus:ring-1 focus:ring-[#FCCD31]/60"
                style={{
                  color: secondaryText,
                  backgroundColor: note ? chipBg : 'transparent',
                }}
              />
            </div>
          )}

          {/* Footer Slot (e.g. quick Message @username input) */}
          {footer && <div className="pt-1">{footer}</div>}
        </div>
      </div>
    </div>
  );
};

